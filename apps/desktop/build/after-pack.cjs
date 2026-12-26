const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { createRequire, isBuiltin } = require('node:module')
const path = require('node:path')
const { extractFile, getRawHeader } = require('@electron/asar')
const {
  pruneSherpaNatives,
  resolveUnpackedNodeModules,
  sherpaNativePackageName,
  toArchName
} = require('../scripts/sherpa-natives.cjs')

const LIPO_ARCH_BY_ELECTRON_ARCH = {
  arm64: 'arm64',
  x64: 'x86_64'
}

const SIGN_ALWAYS = [
  'yt-dlp_macos',
  'gallery-dl_macos',
  path.join('ffmpeg', 'ffmpeg'),
  path.join('ffmpeg', 'ffprobe')
]

const BINARIES = [...SIGN_ALWAYS, path.join('node', 'node')]

// Official Node ships DWARF; strip -x is safe after re-sign. Never strip yt-dlp
// (PyInstaller payload) or ffmpeg/ffprobe (already stripped, zero savings).
const STRIP_BINARIES = [path.join('node', 'node')]

/** Fail packaging when source files or duplicated runtime tools enter app.asar. */
const assertPackagedAppFiles = (archivePath) => {
  const { header } = getRawHeader(archivePath)
  const allowed = new Set(['out', 'node_modules', 'package.json'])
  const unexpected = Object.keys(header.files).filter((name) => !allowed.has(name))
  if (unexpected.length > 0) {
    throw new Error(
      `Unexpected app.asar payload: ${unexpected.join(', ')}. Ship runtime tools through extraResources.`
    )
  }
}

// Packages that are loaded by name or by path, so no import in out/ shows them.
const RUNTIME_ROOTS = [
  'jiti',
  '@earendil-works/pi-ai',
  '@earendil-works/pi-tui',
  'pi-web-access',
  '@gotgenes/pi-permission-system',
  '@mzwing/pi-permission-auto-review',
  'sherpa-onnx-node',
  'better-sqlite3',
  'better-auth',
  'tree-sitter-bash',
  'web-tree-sitter',
  'playwright-core'
]

/**
 * Lists the packages, with their subpaths, that a compiled script loads by a literal name.
 * @param {(name: string, source: string, options: object) => { errors: Error[], program: object }} parse
 * @param {string} name
 * @param {string} source
 * @returns {Set<string>}
 */
const listPackageImports = (parse, name, source) => {
  const { errors, program } = parse(name, source, { sourceType: 'unambiguous' })
  if (errors.length > 0) {
    throw new Error(`afterPack: could not read the imports of ${name}: ${errors[0].message}`)
  }
  const imports = new Set()
  const visit = (node) => {
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (!node || typeof node !== 'object') {
      return
    }
    let target = node.source
    if (node.type === 'CallExpression') {
      // require("a"), require.resolve("a") and createRequire(here)("a")
      const loader = node.callee.object ?? node.callee
      const loads =
        loader.type === 'CallExpression'
          ? loader.callee.name === 'createRequire'
          : /^(__)?require\d*(\$\d+)?$/.test(loader.name ?? '')
      target = loads ? node.arguments[0] : undefined
    }
    const value =
      target?.type === 'TemplateLiteral' && target.expressions.length === 0
        ? target.quasis[0].value.cooked
        : target?.value
    // Not a package: a path, Electron itself, a Node built-in or a name with a scheme.
    if (
      typeof value === 'string' &&
      !/^[./#]|^electron(\/|$)|^\w+:/.test(value) &&
      !isBuiltin(value)
    ) {
      imports.add(value)
    }
    Object.values(node).forEach(visit)
  }
  visit(program)
  return imports
}

/** @param {string} specifier */
const packageNameOf = (specifier) =>
  specifier.split('/', specifier.startsWith('@') ? 2 : 1).join('/')

/**
 * Fail packaging when a package that the compiled app loads is missing from app.asar.
 * @param {string} archivePath
 * @param {string} sherpaPackage
 */
const assertPackagedModules = async (archivePath, sherpaPackage) => {
  const { parseSync } = await import('vite')
  const { header } = getRawHeader(archivePath)
  const entryAt = (file) => file.split('/').reduce((entry, name) => entry?.files?.[name], header)
  const read = (file) => extractFile(archivePath, path.normalize(file)).toString('utf8')
  const missing = new Set()
  const checked = new Set()

  // Node looks in node_modules beside the importing package first, then in each parent.
  const resolvePackage = (from, name) => {
    for (let directory = from; ; directory = directory.slice(0, directory.lastIndexOf('/'))) {
      const candidate = `${directory}/node_modules/${name}`.slice(1)
      if (entryAt(`${candidate}/package.json`)) {
        return candidate
      }
      if (!directory) {
        return null
      }
    }
  }
  const requirePackage = (from, name, user) => {
    const location = resolvePackage(from, name)
    if (!location) {
      missing.add(`${name} (${user})`)
      return
    }
    if (checked.has(location)) {
      return
    }
    checked.add(location)
    const { dependencies = {} } = JSON.parse(read(`${location}/package.json`))
    for (const dependency of Object.keys(dependencies)) {
      requirePackage(`/${location}`, dependency, location)
    }
  }
  const checkFolder = (folder) => {
    for (const [name, entry] of Object.entries(entryAt(folder)?.files ?? {})) {
      const file = `${folder}/${name}`
      if (entry.files) {
        checkFolder(file)
      } else if (/\.[cm]?js$/.test(name)) {
        for (const imported of listPackageImports(parseSync, file, read(file))) {
          requirePackage('', packageNameOf(imported), file)
        }
      }
    }
  }

  checkFolder('out/main')
  checkFolder('out/preload')
  for (const name of [...RUNTIME_ROOTS, sherpaPackage]) {
    requirePackage('', name, 'loaded at run time')
  }
  if (missing.size > 0) {
    throw new Error(
      `Packages missing from app.asar: ${[...missing].join(', ')}. List them in dependencies of package.json, or remove their exclusion from electron-builder.yml. If the app works without one, skip its name in listPackageImports.`
    )
  }
}

/**
 * Electron keeps the index of app.asar in memory in the main process and in every window, about
 * 1 KB for each file. Raise this only when the app really loads the added files.
 */
const MAX_ARCHIVE_FILES = 13_000

/**
 * Lists every file of an archive, unpacked ones included, with forward slashes.
 * @param {string} archivePath
 * @returns {string[]}
 */
const listArchiveFiles = (archivePath) => {
  const files = []
  const visit = (entries, parent) => {
    for (const [name, entry] of Object.entries(entries)) {
      if (entry.files) {
        visit(entry.files, `${parent}${name}/`)
      } else {
        files.push(`${parent}${name}`)
      }
    }
  }
  visit(getRawHeader(archivePath).header.files, '')
  return files
}

/**
 * Fail packaging when app.asar lists more files than the app needs.
 * @param {string[]} files
 * @param {number} [limit]
 */
const assertArchiveFileCount = (files, limit = MAX_ARCHIVE_FILES) => {
  if (files.length > limit) {
    throw new Error(
      `app.asar lists ${files.length} files, more than ${limit}. Move packages that the build bundles to devDependencies, or exclude unused files in electron-builder.yml.`
    )
  }
}

/**
 * Fail packaging when app.asar misses a file that the app loads at run time: every package in
 * `dependencies`, the file behind every package import that is left in the compiled main and preload
 * scripts, and the es-abstract editions that other packages name.
 * @param {string} archivePath
 * @param {string[]} files
 * @param {string} projectDir
 */
const assertPackagedEntries = async (archivePath, files, projectDir) => {
  const { parseSync } = await import('vite')
  const listed = new Set(files)
  // The archive library looks paths up with the separator of the platform.
  const read = (file) => extractFile(archivePath, path.normalize(file)).toString('utf8')
  const missing = new Set()

  const { dependencies = {} } = JSON.parse(read('package.json'))
  for (const name of Object.keys(dependencies)) {
    if (!listed.has(`node_modules/${name}/package.json`)) {
      missing.add(name)
    }
  }

  const { resolve } = createRequire(path.join(projectDir, 'package.json'))
  for (const file of files) {
    if (!/^out\/(?:main|preload)\/.*\.[cm]?js$/.test(file)) {
      continue
    }
    for (const specifier of listPackageImports(parseSync, file, read(file))) {
      const directory = `node_modules/${packageNameOf(specifier)}/`
      let target = `${directory}package.json`
      try {
        const resolved = resolve(specifier).replaceAll('\\', '/')
        const start = resolved.lastIndexOf(directory)
        target = start < 0 ? target : resolved.slice(start)
      } catch {
        // A package with only an `import` entry cannot be resolved from here; its presence can.
      }
      if (!listed.has(target)) {
        missing.add(`${specifier} (${file})`)
      }
    }
  }

  for (const file of files) {
    const directory = /^(node_modules\/.*?)package\.json$/.exec(file)?.[1]
    if (!directory || !JSON.parse(read(file)).dependencies?.['es-abstract']) {
      continue
    }
    for (const script of files) {
      if (!script.startsWith(directory) || !/\.[cm]?js$/.test(script)) {
        continue
      }
      for (const [, name] of read(script).matchAll(/require\(['"](es-abstract\/[^'"]+)['"]\)/g)) {
        if (!listed.has(`node_modules/${name.replace(/\.js$/, '')}.js`)) {
          missing.add(`${name} (${script})`)
        }
      }
    }
  }

  if (missing.size > 0) {
    throw new Error(
      `app.asar misses modules that the app loads: ${[...missing].join(', ')}. List the package in dependencies, or correct the file rules in electron-builder.yml.`
    )
  }
}

/**
 * Finds the .app bundle inside electron-builder's output directory.
 * @param {string} appOutDir
 * @returns {string | null}
 */
const findAppBundle = (appOutDir) => {
  const entries = fs.readdirSync(appOutDir)
  const app = entries.find((entry) => entry.endsWith('.app'))
  return app ? path.join(appOutDir, app) : null
}

/**
 * Resolves the codesign identity, defaulting to ad-hoc when unset.
 * @returns {string}
 */
const resolveSigningIdentity = () =>
  process.env.CSC_NAME || process.env.APPLE_SIGNING_IDENTITY || '-'

/**
 * Signs a bundled Mach-O with the desktop entitlements.
 * @param {string} targetPath
 * @param {string} entitlementsPath
 */
const signBinary = (targetPath, entitlementsPath) => {
  const identity = resolveSigningIdentity()
  const args = ['--force', '--sign', identity, '--entitlements', entitlementsPath]

  if (identity !== '-') {
    args.push('--options', 'runtime', '--timestamp')
  }

  args.push(targetPath)
  execFileSync('codesign', args, { stdio: 'inherit' })
}

/**
 * Maps an electron-builder arch to the lipo slice name.
 * @param {string | number} arch
 * @returns {string | null}
 */
const lipoArchForElectronArch = (arch) => LIPO_ARCH_BY_ELECTRON_ARCH[toArchName(arch)] ?? null

/**
 * Lists Mach-O architectures in a binary, or null when it is not a fat/thin Mach-O.
 * @param {string} filePath
 * @returns {string[] | null}
 */
const listMachOArchitectures = (filePath) => {
  try {
    const output = execFileSync('lipo', ['-archs', filePath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const architectures = output
      .trim()
      .split(/\s+/)
      .filter((value) => value.length > 0)
    return architectures.length > 0 ? architectures : null
  } catch {
    return null
  }
}

/**
 * True when a Mach-O still contains slices besides the pack target.
 * @param {string[]} architectures
 * @param {string} keepArch
 * @returns {boolean}
 */
const needsThinning = (architectures, keepArch) =>
  architectures.includes(keepArch) && architectures.length > 1

/**
 * Drops non-target slices from a universal binary so arch-specific DMGs
 * do not ship the other architecture. Returns whether the file was rewritten.
 * @param {string} filePath
 * @param {string | number} arch
 * @returns {boolean}
 */
const thinMachOToArch = (filePath, arch) => {
  // PyInstaller's shared PKG archive lives in the final universal2 slice.
  // Thinning yt-dlp to x86_64 removes that archive and breaks both kernel paths.
  if (path.basename(filePath) === 'yt-dlp_macos') {
    return false
  }

  const keepArch = lipoArchForElectronArch(arch)
  if (!keepArch) {
    return false
  }

  const architectures = listMachOArchitectures(filePath)
  if (!architectures) {
    return false
  }

  if (!architectures.includes(keepArch)) {
    throw new Error(
      `afterPack: ${filePath} is missing required arch ${keepArch} (found ${architectures.join(', ')})`
    )
  }

  if (!needsThinning(architectures, keepArch)) {
    return false
  }

  const tempPath = `${filePath}.thin`
  try {
    execFileSync('lipo', [filePath, '-thin', keepArch, '-output', tempPath])
    fs.renameSync(tempPath, filePath)
  } finally {
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath)
    }
  }
  return true
}

/**
 * Strips local symbols from a Mach-O/ELF binary. Returns whether the file shrank.
 * Invalidates codesign; callers must re-sign on macOS.
 * @param {string} filePath
 * @returns {boolean}
 */
const stripLocalSymbols = (filePath) => {
  const before = fs.statSync(filePath).size
  try {
    execFileSync('strip', ['-x', filePath], { stdio: ['ignore', 'ignore', 'pipe'] })
  } catch {
    return false
  }
  return fs.statSync(filePath).size < before
}

/**
 * Resolves the packaged runtime binary directory for the app bundle.
 * @param {string} appBundle
 * @returns {string}
 */
const resolveBinaryResourcesPath = (appBundle) => {
  const contentsResourcesPath = path.join(appBundle, 'Contents', 'Resources')
  const candidates = [
    path.join(contentsResourcesPath, 'resources'),
    path.join(contentsResourcesPath, 'app.asar.unpacked', 'resources')
  ]

  return (
    candidates.find((candidate) =>
      BINARIES.some((binary) => fs.existsSync(path.join(candidate, binary)))
    ) || candidates[0]
  )
}

exports.default = async function afterPack(context) {
  const { log } = await import('@vidbee/logger/script')

  const keepSherpa = sherpaNativePackageName(context.electronPlatformName, context.arch)
  const unpackedNodeModules = resolveUnpackedNodeModules(context)
  if (!unpackedNodeModules) {
    throw new Error(
      `afterPack: could not locate unpacked node_modules in ${context.appOutDir}`
    )
  }
  const archivePath = path.join(path.dirname(path.dirname(unpackedNodeModules)), 'app.asar')
  assertPackagedAppFiles(archivePath)
  const archiveFiles = listArchiveFiles(archivePath)
  assertArchiveFileCount(archiveFiles)
  await assertPackagedModules(archivePath, keepSherpa)
  await assertPackagedEntries(archivePath, archiveFiles, path.resolve(__dirname, '..'))
  pruneSherpaNatives(unpackedNodeModules, keepSherpa, log)

  if (context.electronPlatformName !== 'darwin') {
    return
  }

  const appBundle = findAppBundle(context.appOutDir)
  if (!appBundle) {
    log.warn('afterPack: No .app bundle found, skipping tool signing.')
    return
  }

  const resourcesPath = resolveBinaryResourcesPath(appBundle)
  const entitlementsPath = path.resolve(__dirname, 'entitlements.mac.plist')

  for (const binary of BINARIES) {
    const targetPath = path.join(resourcesPath, binary)
    if (!fs.existsSync(targetPath)) {
      log.warn(`afterPack: Missing ${binary}, skipping.`)
      continue
    }

    const thinned = thinMachOToArch(targetPath, context.arch)
    if (thinned) {
      log.info(`afterPack: Thinned ${binary} to ${lipoArchForElectronArch(context.arch)}.`)
    }

    let stripped = false
    if (STRIP_BINARIES.includes(binary)) {
      stripped = stripLocalSymbols(targetPath)
      if (stripped) {
        log.info(`afterPack: Stripped local symbols from ${binary}.`)
      }
    }

    const shouldSign = thinned || stripped || SIGN_ALWAYS.includes(binary)
    if (!shouldSign) {
      continue
    }
    log.info(`afterPack: Signing ${binary} with entitlements.`)
    signBinary(targetPath, entitlementsPath)
  }
}

exports.BINARIES = BINARIES
exports.MAX_ARCHIVE_FILES = MAX_ARCHIVE_FILES
exports.assertArchiveFileCount = assertArchiveFileCount
exports.assertPackagedAppFiles = assertPackagedAppFiles
exports.assertPackagedEntries = assertPackagedEntries
exports.assertPackagedModules = assertPackagedModules
exports.listArchiveFiles = listArchiveFiles
exports.STRIP_BINARIES = STRIP_BINARIES
exports.lipoArchForElectronArch = lipoArchForElectronArch
exports.listMachOArchitectures = listMachOArchitectures
exports.needsThinning = needsThinning
exports.resolveBinaryResourcesPath = resolveBinaryResourcesPath
exports.stripLocalSymbols = stripLocalSymbols
exports.thinMachOToArch = thinMachOToArch
