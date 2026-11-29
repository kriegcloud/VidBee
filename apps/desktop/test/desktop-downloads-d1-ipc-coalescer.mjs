import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('ipc-coalescer.ts preserves every base byte plus the exact authorized activation guard', () => {
  const path = fileURLToPath(new URL('../src/main/lib/ipc-coalescer.ts', import.meta.url))
  const onDisk = readFileSync(path, 'utf8')
  const base = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/lib/ipc-coalescer.ts'],
    {
      encoding: 'utf8'
    }
  )
  const pending = '  const pending = new Map<string, T>()'
  assert.equal(base.split(pending).length, 2, 'one baseline insertion anchor')
  const guard = [
    '  if (ipcCoalescerFactory !== undefined) {',
    '    return ipcCoalescerFactory(options)',
    '  }'
  ].join('\n')
  const expected =
    "import { ipcCoalescerFactory } from './legacy/IpcCoalescerActivationRegistry'\n\n" +
    base.replace(pending, `${guard}\n${pending}`)
  assert.equal(onDisk, expected)
})
