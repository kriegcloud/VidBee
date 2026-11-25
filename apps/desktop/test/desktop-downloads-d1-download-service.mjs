import { strict as assert } from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const needles = [
  'return downloadEngine.getQueueStatus()',
  'return downloadEngine.pauseDownload(id)',
  'return downloadEngine.resumeDownload(id)'
]

test('download-service.ts preserves fix1-mutation needle strings (needs oracle)', () => {
  const path = fileURLToPath(
    new URL('../src/main/ipc/services/download-service.ts', import.meta.url)
  )
  const onDisk = readFileSync(path, 'utf8')
  for (const needle of needles) {
    assert.match(onDisk, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
})
