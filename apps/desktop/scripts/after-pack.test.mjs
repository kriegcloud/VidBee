import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import { createPackageFromFiles } from '@electron/asar'

const { assertPackagedModules } = createRequire(import.meta.url)('../build/after-pack.cjs')

const SHERPA = 'sherpa-onnx-linux-x64'
const ROOTS = [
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
  'playwright-core',
  SHERPA
]

let work

beforeEach(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'after-pack-'))
})

afterEach(() => rm(work, { recursive: true, force: true }))

/** Packs a small app with every run-time root and checks it. */
const checkApp = async ({ files = {}, packages = {}, without = [] }) => {
  const all = {
    ...Object.fromEntries(ROOTS.map((name) => [`node_modules/${name}`, []])),
    ...packages
  }
  const content = {
    'out/main/index.js': '',
    'out/preload/index.js': '',
    ...files,
    ...Object.fromEntries(
      Object.entries(all)
        .filter(([name]) => !without.includes(name))
        .map(([name, needs]) => [
          `${name}/package.json`,
          JSON.stringify({ dependencies: Object.fromEntries(needs.map((need) => [need, '1'])) })
        ])
    )
  }
  for (const [file, text] of Object.entries(content)) {
    const target = path.join(work, 'app', file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, text)
  }
  const app = path.join(work, 'app')
  const archive = path.join(work, 'app.asar')
  const names = (await readdir(app, { recursive: true })).sort().map((name) => path.join(app, name))
  await createPackageFromFiles(app, archive, names)
  await assertPackagedModules(archive, SHERPA)
}

it('accepts an app that carries everything it loads', async () => {
  await checkApp({
    files: {
      'out/main/index.js':
        'import "electron"; import fs from "fs"; import "node:path"; import "./chunks/a.js"; import { a } from "yaml/deep"; const text = `require("not-a-load")`',
      'out/main/chunks/a.js': 'export * from "@scope/name"; void import("lazy")'
    },
    packages: {
      'node_modules/yaml': [],
      'node_modules/@scope/name': ['inner'],
      'node_modules/@scope/name/node_modules/inner': ['outer'],
      'node_modules/outer': [],
      'node_modules/lazy': []
    }
  })
})

it.each([
  ['a static import', 'out/main/index.js', 'import "googleapis"'],
  ['a re-export', 'out/main/index.js', 'export * from "googleapis"'],
  ['a dynamic import', 'out/main/chunks/a.js', 'void import("googleapis/build")'],
  ['a dynamic import in backticks', 'out/main/chunks/a.js', 'void import(`googleapis`)'],
  ['a require', 'out/main/index.js', 'const a = __require("googleapis")'],
  ['a require.resolve', 'out/main/index.js', 'const a = require$1.resolve("googleapis")'],
  ['a created require', 'out/main/index.js', 'const a = createRequire(__filename)("googleapis")'],
  ['the preload', 'out/preload/index.js', 'const a = require("googleapis")']
])('refuses a missing package named by %s', async (_, file, source) => {
  await expect(checkApp({ files: { [file]: source } })).rejects.toThrow(`googleapis (${file})`)
})

it('refuses a missing dependency of a packaged one', async () => {
  await expect(
    checkApp({
      packages: {
        'node_modules/better-auth': ['zod'],
        // Another package's own copy does not help better-auth.
        'node_modules/jiti/node_modules/zod': []
      }
    })
  ).rejects.toThrow('zod (node_modules/better-auth)')
})

it.each(ROOTS)('refuses an app without %s, which no import shows', async (name) => {
  await expect(checkApp({ without: [`node_modules/${name}`] })).rejects.toThrow(
    `${name} (loaded at run time)`
  )
})
