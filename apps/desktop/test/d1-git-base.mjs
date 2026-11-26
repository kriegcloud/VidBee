import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transform } from 'esbuild'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')

/** Load committed code without swapping production source during concurrent node:test files. */
export const importAtCommit = async (repoRelative, commit = 'f28d553c') => {
  const source = execFileSync('git', ['show', `${commit}:${repoRelative}`], {
    cwd: repoRoot,
    encoding: 'utf8'
  })
  const { code } = await transform(source, { loader: 'ts', format: 'esm' })
  const parent = dirname(join(repoRoot, repoRelative))
  // Preserve the original import locations; the loaded helpers' local value
  // dependencies are unchanged since base. Type-only imports have been erased.
  const located = code.replace(
    /(from\s*|import\s*)(["'])(\.[^"']+)\2/g,
    (_text, prefix, quote, id) =>
      `${prefix}${quote}${pathToFileURL(resolve(parent, id)).href}${quote}`
  )
  const cache = join(repoRoot, '.cache')
  mkdirSync(cache, { recursive: true })
  const target = join(mkdtempSync(join(cache, 'd1-base-')), 'base.mjs')
  writeFileSync(target, located)
  return import(pathToFileURL(target).href)
}
