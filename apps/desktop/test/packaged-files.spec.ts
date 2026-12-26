import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, expect, it } from '@effect/vitest'

const require = createRequire(import.meta.url)
const { createPackageFromFiles } = require('@electron/asar') as typeof import('@electron/asar')
const { assertArchiveFileCount, assertPackagedEntries, listArchiveFiles } =
  require('../build/after-pack.cjs') as {
    readonly assertArchiveFileCount: (files: readonly string[], limit?: number) => void
    readonly assertPackagedEntries: (
      archivePath: string,
      files: readonly string[],
      projectDir: string
    ) => Promise<void>
    readonly listArchiveFiles: (archivePath: string) => readonly string[]
  }

const desktop = resolve(import.meta.dirname, '..')
const root = mkdtempSync(join(tmpdir(), 'vidbee-packaged-files-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Pack the given files, on top of an app that is complete, and run the module check. */
const check = async (name: string, files: Record<string, string>) => {
  const app = join(root, name)
  const complete = {
    'package.json': '{"dependencies":{"yaml":"*"}}',
    'node_modules/yaml/package.json': '{}',
    'node_modules/yaml/dist/index.js': '',
    'out/main/index.js':
      'const a = require("electron"), b = require("node:fs"), c = require("yaml")'
  }
  const contents = Object.entries({ ...complete, ...files })
  for (const [file, text] of contents) {
    mkdirSync(dirname(join(app, file)), { recursive: true })
    writeFileSync(join(app, file), text)
  }
  const archive = join(root, `${name}.asar`)
  await createPackageFromFiles(
    app,
    archive,
    contents.map(([file]) => join(app, file))
  )
  const listed = listArchiveFiles(archive)
  await assertPackagedEntries(archive, listed, desktop)
  return listed
}

it('accepts an archive that holds every module the app loads', async () => {
  expect(await check('complete', {})).toContain('node_modules/yaml/dist/index.js')
})

it('stops for a dependency that was not packed', async () => {
  await expect(
    check('dependency', { 'package.json': '{"dependencies":{"yaml":"*","rss-parser":"*"}}' })
  ).rejects.toThrow('rss-parser')
})

it('stops for an import that the build left outside, but not for text that looks like one', async () => {
  await expect(
    check('import', {
      'out/main/chunk.js':
        'const text = `require("in-a-string")`; require("electron/main"); import("bun:ffi"); import(`marked`)'
    })
  ).rejects.toThrow(/loads: marked \(out\/main\/chunk\.js\)\./)
})

it('stops when a file rule removed the entry of a package', async () => {
  await expect(
    check('entry', {
      'out/preload/index.js': 'require("adm-zip")',
      'node_modules/adm-zip/package.json': '{}'
    })
  ).rejects.toThrow('adm-zip (out/preload/index.js)')
})

it('stops when a package names an es-abstract edition that was left out', async () => {
  await expect(
    check('edition', {
      'node_modules/shim/package.json': '{"dependencies":{"es-abstract":"*"}}',
      'node_modules/shim/index.js': "require('es-abstract/2023/Call')"
    })
  ).rejects.toThrow('es-abstract/2023/Call')
})

it('limits the number of listed files', () => {
  expect(() => assertArchiveFileCount(['a', 'b'], 2)).not.toThrow()
  expect(() => assertArchiveFileCount(['a', 'b', 'c'], 2)).toThrow('lists 3 files, more than 2')
})
