import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from '@effect/vitest'
import { readCandidateArtifact } from './candidate-artifact.mjs'

it('both candidate replays reject a manifest for a different commit before launching', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'vidbee-candidate-manifest-'))
  try {
    const manifest = path.join(scratch, 'manifest.json')
    await writeFile(manifest, JSON.stringify({ version: 1, revision: 'a'.repeat(40) }))
    const unusedPath = path.join(scratch, 'must-not-open')
    for (const runner of ['packaged.mjs', 'native.mjs']) {
      const script = fileURLToPath(new URL(runner, import.meta.url))
      const result = spawnSync(
        'node',
        [script, unusedPath, unusedPath, '--candidate', 'b'.repeat(40), manifest],
        {
          encoding: 'utf8'
        }
      )
      expect(result.status, result.error?.message).toBe(1)
      expect(result.stderr).toContain('Manifest revision differs from expected candidate commit')
      expect(result.stderr).not.toContain('must-not-open')
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

it('rejects a renderer closure report that differs from the one recorded by the candidate build', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'vidbee-renderer-report-'))
  try {
    const manifest = path.join(scratch, 'manifest.json')
    const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: fileURLToPath(new URL('../../../../../', import.meta.url)),
      encoding: 'utf8'
    }).trim()
    await writeFile(
      manifest,
      JSON.stringify({ version: 1, revision, rendererSha256: '0'.repeat(64) })
    )
    await writeFile(`${manifest}.renderer.json`, JSON.stringify({ roots: [] }))
    await expect(readCandidateArtifact(manifest, revision)).rejects.toThrow(
      'Renderer closure differs from candidate manifest'
    )
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})
