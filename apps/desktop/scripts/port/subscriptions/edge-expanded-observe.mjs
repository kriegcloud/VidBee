import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
export async function observe(mutation) {
  const rows = []
  for (const mode of ['liveness', 'rejection', 'entropy-date', 'feed-boundaries']) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'apps/desktop/scripts/port/subscriptions/edge-expanded-worker.mjs', mode],
      {
        encoding: 'utf8',
        timeout: 30_000,
        env: {
          ...process.env,
          ...(mutation ? { SUBSCRIPTION_EDGE_MUTATION: JSON.stringify(mutation) } : {})
        },
        maxBuffer: 8 * 1024 * 1024
      }
    )
    assert.equal(result.status, 0, `Edge child setup/exit: ${result.stderr}`)
    const output = JSON.parse(result.stdout.trim())
    if (output.mutationApplied) {
      mutation.applied = true
    }
    rows.push({
      mode,
      trace: output.trace,
      stderr: result.stderr.replace(/\(node:\d+\)/g, '(node:<fixture-process>)')
    })
  }
  return rows
}
