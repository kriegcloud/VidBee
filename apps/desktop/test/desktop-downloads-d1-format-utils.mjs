import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('format-utils.ts matches f28d553c (strict companion deferred)', () => {
  const path = fileURLToPath(
    new URL('../src/main/download-engine/format-utils.ts', import.meta.url)
  )
  const onDisk = readFileSync(path, 'utf8')
  const base = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/download-engine/format-utils.ts'],
    {
      encoding: 'utf8'
    }
  )
  assert.equal(onDisk, base)
})
