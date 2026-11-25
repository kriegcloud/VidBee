import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const bundleBase = () => {
  const source = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/lib/download-queue-events.ts'],
    {
      encoding: 'utf8'
    }
  )
  const dir = mkdtempSync(join(tmpdir(), 'd1-queue-events-'))
  const target = join(dir, 'download-queue-events.ts')
  writeFileSync(target, source)
  return pathToFileURL(target).href
}

const statuses = [null, 'failed', 'cancelled', 'paused', 'running', 'queued']

test('download-queue-events matches f28d553c base', async () => {
  const base = await import(bundleBase())
  const current = await import(
    new URL('../src/main/lib/download-queue-events.ts', import.meta.url).href
  )
  for (const status of statuses) {
    assert.equal(
      current.shouldSurfaceQueuedDownload(status),
      base.shouldSurfaceQueuedDownload(status),
      String(status)
    )
  }
})
