import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('command-utils.ts matches f28d553c (oracle mocks module id)', () => {
  const path = fileURLToPath(new URL('../src/main/lib/command-utils.ts', import.meta.url))
  const onDisk = readFileSync(path, 'utf8')
  const base = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/lib/command-utils.ts'],
    {
      encoding: 'utf8'
    }
  )
  assert.equal(onDisk, base)
})
