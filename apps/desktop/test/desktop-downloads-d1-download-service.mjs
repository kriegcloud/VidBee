import { strict as assert } from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const harness = fileURLToPath(
  new URL('./desktop-downloads-d1-download-service-harness.mjs', import.meta.url)
)

test('real download-service registration and 440 method-specific timing scenarios match live base', () => {
  const result = spawnSync(
    process.execPath,
    ['--experimental-test-module-mocks', '--import', 'tsx', harness],
    { encoding: 'utf8' }
  )
  assert.equal(result.status, 0, result.stderr || result.stdout)
})
