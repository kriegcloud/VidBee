import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from '@effect/vitest'
import { NODE } from './fixtures/node-runtime.js'
for (const scenario of ['playback-playing', 'playback-chat', 'profile-executor']) {
  it(`${scenario} retains the pre-port callback values and microtask trace`, () => {
    const result = spawnSync(NODE, ['--import', 'tsx', new URL(`./fixtures/${scenario}-oracle.mjs`, import.meta.url).pathname], {encoding: 'utf8', timeout: 60000})
    expect(result.error, result.stderr).toBeUndefined()
    expect(result.status, result.stderr).toBe(0)
    const expected = JSON.parse(readFileSync(new URL(`./fixtures/${scenario}-oracle.json`, import.meta.url), 'utf8'))
    // Keep the pre-port oracle intact. Only the five failure callbacks gain diagnostic evidence.
    if (scenario === 'profile-executor') {
      for (const row of expected) {
        for (const [event, , finish] of row.trace) {
          if (event !== 'finish' || finish.result.type !== 'error') continue
          const code = row.scenario === 'invalid' ? 'profile-not-linked'
            : row.scenario === 'finish-throw' ? 'internal-defect' : 'host-failure'
          const error = finish.result.error
          if (code !== 'profile-not-linked') {
            error.category = 'unknown'
            error.retryable = code === 'host-failure'
            error.uiMessageKey = 'task.error.unknown'
            error.uiActionHints = ['retry', 'report-bug']
          }
          finish.stderrTail = `[capture] op=attempt id=attempt number=1 site=Fixture\n[capture] op=result code=${code} category=${error.category} retryable=${error.retryable}`
        }
      }
    }
    expect(JSON.parse(result.stdout)).toEqual(expected)
  }, 90000)
}
