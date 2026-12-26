import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { type Plugin, parseSync } from 'vite'

const licenseFile = /^(?:licen[sc]e|notice|copying|third.party)/i

/** Folders of the packages that these modules come from. */
const packageFolders = (moduleIds: Iterable<string>): Set<string> => {
  const folders = new Set<string>()
  for (const id of moduleIds) {
    const folder = id
      .replaceAll('\\', '/')
      .match(/^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/@.][^/]*)\//)
    if (folder) {
      folders.add(folder[1])
    }
  }
  return folders
}

const licenseTexts = (folder: string): string[] =>
  readdirSync(folder)
    .filter((name) => licenseFile.test(name))
    .sort()
    .flatMap((name) => {
      const path = join(folder, name)
      return statSync(path).isDirectory()
        ? readdirSync(path)
            .sort()
            .map((file) => join(path, file))
        : [path]
    })
    .map((path) => readFileSync(path, 'utf8').trim())

/** What a package without a licence file says about itself. */
const statedLicense = (name: string, manifest: Record<string, unknown>): string => {
  if (!manifest.license) {
    throw new Error(`${name} is bundled, but it has no licence file and names no licence`)
  }
  const text = (value: unknown): string =>
    typeof value === 'string' ? value : Object.values(value ?? {}).join(' ')
  return ['license', 'author', 'repository']
    .filter((key) => manifest[key])
    .map((key) => `${key}: ${text(manifest[key])}`)
    .join('\n')
}

/**
 * The licences of all packages that these modules come from. Packages with the same text share it.
 */
export const packageLicenses = (moduleIds: Iterable<string>): string[] => {
  const owners = new Map<string, string[]>()
  for (const folder of [...packageFolders(moduleIds)].sort()) {
    const path = join(folder, 'package.json')
    const manifest = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
    const name = folder.slice(folder.lastIndexOf('/node_modules/') + '/node_modules/'.length)
    const texts = licenseTexts(folder)
    for (const text of texts.length ? texts : [statedLicense(name, manifest)]) {
      const names = owners.get(text) ?? []
      names.push(`${name} ${manifest.version}`)
      owners.set(text, names)
    }
  }
  return [...owners].map(([text, names]) => `${[...new Set(names)].join('\n')}\n\n${text}`)
}

/** Tells a copyright line from code in a comment, such as `(c) => c`. */
export const isLicenseComment = (comment: string): boolean =>
  /copyright|licen[sc]e|@preserve/i.test(comment) || /\([cC]\)\s*(?:\d{4}|[A-Z])/.test(comment)

/**
 * Writes the licences of the bundled packages beside the scripts. Some code is copied into
 * packages of another owner, so the licence comments in the code are kept as well.
 */
export const thirdPartyLicenses = (otherModules: readonly string[] = []): Plugin => ({
  name: 'third-party-licenses',
  apply: 'build',
  generateBundle: {
    order: 'post',
    handler(_options, output) {
      const modules = new Set(otherModules)
      const comments = new Set<string>()
      for (const item of Object.values(output)) {
        if (item.type !== 'chunk') {
          continue
        }
        for (const id of item.moduleIds) {
          modules.add(id)
        }
        for (const { type, value } of parseSync(item.fileName, item.code).comments) {
          if (isLicenseComment(value)) {
            comments.add(type === 'Block' ? `/*${value}*/` : `//${value}`)
          }
        }
      }
      this.emitFile({
        type: 'asset',
        fileName: 'third-party-licenses.txt',
        source: `${[...packageLicenses(modules), ...comments].join(`\n\n${'-'.repeat(80)}\n\n`)}\n`
      })
    }
  }
})
