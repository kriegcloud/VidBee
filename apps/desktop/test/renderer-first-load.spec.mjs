import { fileURLToPath } from 'node:url'
import { expect, it } from '@effect/vitest'
import { build } from 'esbuild'

const desktop = fileURLToPath(new URL('../', import.meta.url))

/** Lists the files that a renderer entry loads before its first line runs. */
const staticFiles = async (entry) => {
  const result = await build({
    absWorkingDir: desktop,
    entryPoints: [entry],
    alias: { '@renderer': './src/renderer/src', '@shared': './src/shared' },
    bundle: true,
    conditions: ['import', 'module', 'browser'],
    format: 'esm',
    jsx: 'automatic',
    logLevel: 'silent',
    metafile: true,
    outdir: 'unused',
    platform: 'browser',
    plugins: [
      {
        name: 'static-imports-only',
        setup: ({ onResolve }) => {
          onResolve({ filter: /.*/ }, ({ kind, path }) =>
            kind === 'dynamic-import' ||
            /^~icons\/|^@vitejs\/|\.(css|svg|png|webp|mp3|wav|woff2)(\?.*)?$|\?/.test(path)
              ? { external: true, path }
              : undefined
          )
        }
      }
    ],
    write: false
  })
  return Object.keys(result.metafile.inputs)
}

it('loads neither the capture page nor a second language with the main window', async () => {
  const files = await staticFiles('src/renderer/src/main.tsx')
  expect(files).toContain('src/renderer/src/App.tsx')
  expect(files.filter((file) => file.includes('/src/locales/'))).toEqual([
    '../../packages/i18n/src/locales/en.json'
  ])
  expect(files.filter((file) => /pages\/ShareCapture|\/katex\/|\/parse5\//.test(file))).toEqual([])
})
