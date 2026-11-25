import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')

/**
 * Load a committed revision of a repo file with full workspace module resolution (swap/restore).
 *
 * @param {string} repoRelative path from repository root (e.g. apps/desktop/src/...)
 * @param {string} commit git commit-ish
 */
export const importAtCommit = async (repoRelative, commit = 'f28d553c') => {
  const abs = join(repoRoot, repoRelative)
  const backup = readFileSync(abs, 'utf8')
  const source = execFileSync('git', ['show', `${commit}:${repoRelative}`], {
    cwd: repoRoot,
    encoding: 'utf8'
  })
  writeFileSync(abs, source)
  try {
    const stamp = `${commit}-${Date.now()}`
    return await import(`${pathToFileURL(abs).href}?d1base=${stamp}`)
  } finally {
    writeFileSync(abs, backup)
  }
}
