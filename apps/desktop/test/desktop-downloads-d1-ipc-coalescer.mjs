import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('ipc-coalescer.ts matches f28d553c (oracle needle; shared synchronous delivery capability)', () => {
  const path = fileURLToPath(new URL('../src/main/lib/ipc-coalescer.ts', import.meta.url))
  const onDisk = readFileSync(path, 'utf8')
  const base = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/lib/ipc-coalescer.ts'],
    {
      encoding: 'utf8'
    }
  )
  assert.equal(onDisk, base)
})
