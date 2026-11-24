import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'
import * as esbuild from 'esbuild'

export const BASE = 'f28d553c'
const root = process.cwd()
const req = createRequire(import.meta.url)

export const gitText = (relativePath: string): string =>
  execFileSync('git', ['show', `${BASE}:${relativePath}`], { cwd: root, encoding: 'utf8' })

const existsAtBase = (relativePath: string): boolean =>
  spawnSync('git', ['cat-file', '-e', `${BASE}:${relativePath}`], { cwd: root }).status === 0

const GIT_EXT = ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx', '/index.js'] as const

export const lookupGitPath = (fromRelDir: string, request: string): string | null => {
  const baseDir = path.join(root, fromRelDir)
  const raw = request.startsWith('.')
    ? path.normalize(path.join(baseDir, request))
    : path.join(root, request)
  const relRoot = path.relative(root, raw)
  if (relRoot.startsWith('..')) {
    throw new Error(`base resolve escaped repo: ${request} from ${fromRelDir}`)
  }
  for (const ext of GIT_EXT) {
    const candidate = `${relRoot.replace(/\\/g, '/')}${ext}`
    if (existsAtBase(candidate)) {
      return candidate
    }
  }
  if (!request.startsWith('.')) {
    const alias = `apps/desktop/src/renderer/src/${request.replace(/^@renderer\//, '').replace(/\.js$/, '')}`
    for (const ext of GIT_EXT) {
      const candidate = `${alias}${ext}`
      if (existsAtBase(candidate)) {
        return candidate
      }
    }
    const shared = `apps/desktop/src/${request.replace(/^@shared\//, 'shared/').replace(/\.js$/, '')}`
    for (const ext of GIT_EXT) {
      const candidate = `${shared}${ext}`
      if (existsAtBase(candidate)) {
        return candidate
      }
    }
    const compat = `apps/desktop/src/compatibility/${request.replace(/^@\/compatibility\//, '').replace(/^\.\.\/\.\.\/\.\.\/compatibility\//, '')}`
    for (const ext of GIT_EXT) {
      const candidate = `${compat}${ext}`
      if (existsAtBase(candidate)) {
        return candidate
      }
    }
  }
  return null
}

export const resolveGitPath = (fromRelDir: string, request: string): string => {
  const resolved = lookupGitPath(fromRelDir, request)
  if (resolved === null) {
    throw bundleError(`missing at ${BASE}: ${request} (from ${fromRelDir})`)
  }
  return resolved
}

const stubModules: Record<string, string> = {
  ipc: `const { createIpcProxy } = require("electron-ipc-decorator/client");
exports.ipcServices = createIpcProxy({
  invoke: async () => undefined,
  on: () => () => undefined,
  removeListener: () => undefined,
});`
}

const EXTERNALS = new Set([
  'jotai',
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'effect',
  'effect/Effect',
  'effect/Function',
  'effect/Array',
  'effect/Option',
  'effect/Schema',
  'effect/HashMap',
  'effect/HashSet',
  'electron-ipc-decorator/client'
])

const bundleError = (text: string): Error => new Error(text)

export const bundleBase = async (entry: string): Promise<string> => {
  const built = await esbuild
    .build({
      absWorkingDir: root,
      stdin: {
        contents: gitText(entry),
        resolveDir: path.join(root, path.dirname(entry)),
        sourcefile: entry,
        loader: 'ts'
      },
      bundle: true,
      format: 'cjs',
      platform: 'node',
      write: false,
      logLevel: 'silent',
      external: [...EXTERNALS],
      plugins: [
        {
          name: 'transcript-base',
          setup: (build) => {
            build.onResolve({ filter: /^react$/ }, () => ({ path: 'react', external: true }))
            build.onResolve({ filter: /^react\// }, () => ({ path: 'react', external: true }))
            build.onResolve({ filter: /^jotai$/ }, () => ({ path: 'jotai', external: true }))
            build.onResolve({ filter: /^effect/ }, (args) => ({ path: args.path, external: true }))
            build.onResolve({ filter: /^electron-ipc-decorator\/client$/ }, () => ({
              path: 'electron-ipc-decorator/client',
              external: true
            }))
            build.onResolve({ filter: /.*/ }, (args) => {
              if (args.kind === 'entry-point') {
                return null
              }
              if (args.path in stubModules) {
                return { path: args.path, namespace: 'stub' }
              }
              if (EXTERNALS.has(args.path)) {
                return { path: args.path, external: true }
              }
              if (args.path === '@renderer/lib/ipc' || args.path.endsWith('/lib/ipc')) {
                return { path: 'ipc', namespace: 'stub' }
              }
              if (!args.path.startsWith('.')) {
                if (args.path.startsWith('@renderer/')) {
                  const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, '/')
                  const rel = resolveGitPath(fromRel, args.path)
                  return { path: rel, namespace: 'git' }
                }
                const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, '/')
                const relOptional = lookupGitPath(fromRel, args.path)
                if (relOptional !== null) {
                  return { path: relOptional, namespace: 'git' }
                }
                return { path: args.path, external: true }
              }
              const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, '/')
              const rel = resolveGitPath(fromRel, args.path)
              return { path: rel, namespace: 'git' }
            })
            build.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => {
              const contents = stubModules[args.path]
              if (contents === undefined) {
                throw bundleError(`unstubbed: ${args.path}`)
              }
              return { contents, loader: 'js' }
            })
            build.onLoad({ filter: /.*/, namespace: 'git' }, (args) => ({
              contents: gitText(args.path),
              loader: 'ts',
              resolveDir: path.join(root, path.dirname(args.path))
            }))
          }
        }
      ]
    })
    .then(
      (value) => value,
      (error: Error) => {
        throw bundleError(`bundle ${entry}: ${error.message}`)
      }
    )
  const output = built.outputFiles[0]?.text
  if (output === undefined) {
    throw bundleError(`no bundle for ${entry}`)
  }
  return output
}

const nodeRequire = (id: string): unknown => {
  if (id in stubModules) {
    return loadCjs(stubModules[id])
  }
  if (id === 'ipc') {
    return loadCjs(stubModules.ipc)
  }
  if (id === 'localStorage') {
    return { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
  }
  return req(id)
}

export const loadCjs = (code: string, extra?: Record<string, unknown>): Record<string, unknown> => {
  const module = { exports: {} as Record<string, unknown> }
  const sandbox: Record<string, unknown> = {
    module,
    exports: module.exports,
    require: nodeRequire,
    console,
    Math,
    Date,
    JSON,
    Number,
    parseFloat,
    parseInt,
    isFinite,
    isNaN,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    window: {
      electron: {
        ipcRenderer: {
          invoke: async () => undefined,
          on: () => () => undefined,
          removeListener: () => undefined
        }
      },
      setTimeout,
      clearTimeout,
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    },
    globalThis: {},
    process,
    Buffer,
    ...extra
  }
  ;(sandbox.globalThis as { window: unknown }).window = sandbox.window
  vm.runInNewContext(code, sandbox, { filename: 'transcript-base.cjs' })
  return module.exports
}

export const loadBaseEntry = async (entry: string): Promise<Record<string, unknown>> =>
  loadCjs(await bundleBase(entry))

export const bundleLegacyComponent = async (entry: string): Promise<string> => {
  const built = await esbuild
    .build({
      absWorkingDir: root,
      stdin: {
        contents: gitText(entry),
        resolveDir: path.join(root, path.dirname(entry)),
        sourcefile: entry,
        loader: 'tsx'
      },
      bundle: true,
      format: 'cjs',
      platform: 'node',
      write: false,
      logLevel: 'silent',
      external: [...EXTERNALS, 'react', 'react-dom', 'react-dom/client'],
      plugins: [
        {
          name: 'legacy-component',
          setup: (build) => {
            build.onResolve({ filter: /^react/ }, (args) => ({ path: args.path, external: true }))
            build.onResolve({ filter: /^jotai/ }, (args) => ({ path: args.path, external: true }))
            build.onResolve({ filter: /^effect/ }, (args) => ({ path: args.path, external: true }))
            build.onResolve({ filter: /^@renderer\// }, (args) => {
              const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, '/')
              const rel = resolveGitPath(fromRel, args.path)
              return { path: rel, namespace: 'git' }
            })
            build.onResolve({ filter: /^\./ }, (args) => {
              const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, '/')
              const rel = resolveGitPath(fromRel, args.path)
              return { path: rel, namespace: 'git' }
            })
            build.onLoad({ filter: /.*/, namespace: 'git' }, (args) => ({
              contents: gitText(args.path),
              loader: args.path.endsWith('.tsx') ? 'tsx' : 'ts',
              resolveDir: path.join(root, path.dirname(args.path))
            }))
          }
        }
      ]
    })
    .then(
      (value) => value,
      (error: Error) => {
        throw bundleError(`legacy component ${entry}: ${error.message}`)
      }
    )
  const output = built.outputFiles[0]?.text
  if (output === undefined) {
    throw bundleError(`no legacy component bundle for ${entry}`)
  }
  return output
}

export const evaluateShareCaptureMainEntry = async (bindTrace: string[]): Promise<void> => {
  const entry = 'apps/desktop/src/renderer/src/main.tsx'
  const built = await esbuild
    .build({
      absWorkingDir: root,
      entryPoints: [path.join(root, entry)],
      bundle: true,
      format: 'cjs',
      platform: 'node',
      write: false,
      logLevel: 'silent',
      external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
      define: {
        'import.meta.env.DEV': 'false',
        'import.meta.hot': 'undefined'
      },
      plugins: [
        {
          name: 'share-main',
          setup: (build) => {
            build.onResolve({ filter: /transcript-media-player-clients$/ }, () => ({
              path: 'media-bind-trace',
              namespace: 'stub'
            }))
            build.onResolve({ filter: /transcript-playback-position\.clients$/ }, () => ({
              path: 'position-bind-trace',
              namespace: 'stub'
            }))
            build.onResolve({ filter: /transcript-playback-cues\.clients$/ }, () => ({
              path: 'cue-bind-trace',
              namespace: 'stub'
            }))
            build.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => {
              const label =
                args.path === 'media-bind-trace'
                  ? 'media'
                  : args.path === 'position-bind-trace'
                    ? 'position'
                    : 'cue'
              return {
                contents: `
                exports.bindTranscriptMediaPlayerClientsFromIpc = () => globalThis.__bindTrace.push("${label}");
                exports.bindTranscriptPlaybackPositionClients = () => globalThis.__bindTrace.push("${label}");
                exports.bindPlaybackCueSyncClients = () => globalThis.__bindTrace.push("${label}");
                exports.useTranscriptMediaPlayer = () => ({ error: null, playablePath: null, retry: () => undefined });
                exports.useTranscriptPlaybackPosition = () => ({ persistTime: () => undefined, getStartAt: () => 0, restartPlayback: () => undefined, startAt: 0 });
                exports.useTranscriptPlaybackCues = () => [];
                exports.releaseTranscriptMediaPlayerClients = () => undefined;
              `,
                loader: 'js'
              }
            })
          }
        }
      ]
    })
    .then(
      (value) => value,
      (error: Error) => {
        throw bundleError(`share main: ${error.message}`)
      }
    )
  const output = built.outputFiles[0]?.text
  if (output === undefined) {
    throw bundleError('share main bundle missing')
  }
  loadCjs(output, {
    __bindTrace: bindTrace,
    location: { hash: '#/share-capture', href: 'https://app.local/#/share-capture' },
    document: {
      getElementById: () => ({ id: 'root' }),
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    },
    navigator: { userAgent: 'vitest', platform: 'linux' }
  })
}
