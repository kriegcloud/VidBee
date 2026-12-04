import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { retained } from './harness.mjs'
// Existing pinned-Node edge corpus executes real timers/dispatch/feed providers,
// not a second simulation of their decisions. Exact immutable fixtures remain
// owned by the package; this observer records their independent process exits.
export async function observe() {
  const cases = [
    ['node-api-ledger'],
    ['node-liveness'],
    ['node-heartbeat'],
    ['node-network-cancel'],
    ['node-parse-abort'],
    ['node-finally-precedence']
  ]
  const rows = []
  for (const [name] of cases) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'packages/subscriptions-core-legacy/test/fixtures/node-scenarios.ts',
        name.replace('node-', '')
      ],
      { encoding: 'utf8', timeout: 30_000 }
    )
    assert.equal(result.status, 0, `Edge process ${name}: ${result.stderr}`)
    rows.push({
      name,
      status: result.status,
      signal: result.signal,
      stdout: result.stdout,
      stderr: result.stderr.replace(/\(node:\d+\)/g, '(node:<fixture-process>)'),
      error: result.error?.message
    })
  }
  return retained(rows)
}
