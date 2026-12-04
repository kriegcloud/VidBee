import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { containedLaunch } from '../../../../../scripts/desktop-foundation/containment.mjs'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
assert.equal(process.version, 'v22.23.4', 'Use pinned Node')
if (process.argv.includes('--record')) {
  assert(
    !(process.argv.includes('--mutations') || process.argv.includes('--audit-mutations')),
    'Recording a mutation is forbidden'
  )
  const baseline = JSON.parse(
    fs.readFileSync(new URL('./provenance.json', import.meta.url), 'utf8')
  )
  for (const [file, digest] of Object.entries(baseline.sourceDigests)) {
    assert.equal(
      createHash('sha256')
        .update(fs.readFileSync(path.join(root, file)))
        .digest('hex'),
      digest,
      `Recording requires unchanged baseline source: ${file}`
    )
  }
}
const scratch = path.join(root, '.cache/subscriptions')
fs.mkdirSync(scratch, { recursive: true })
const work = fs.mkdtempSync(path.join(scratch, 'foundation-subscriptions-'))
fs.mkdirSync(path.join(work, 'home'))
fs.mkdirSync(path.join(work, 'tmp'))
const command = [
  process.execPath,
  '--import',
  'tsx',
  path.join(root, 'apps/desktop/scripts/port/subscriptions/worker.mjs'),
  ...process.argv.slice(2)
]
try {
  const result = spawnSync('bwrap', containedLaunch(work, command), {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      HOME: path.join(work, 'home'),
      TMPDIR: path.join(work, 'tmp'),
      BUN_TMPDIR: path.join(work, 'tmp'),
      TZ: 'UTC'
    }
  })
  if (result.stderr) {
    process.stderr.write(result.stderr)
  }
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    process.stderr.write(result.stdout)
    throw new Error(`Contained characterization exited ${result.status}, signal ${result.signal}`)
  }
  process.stdout.write(result.stdout)
} finally {
  const cleanup = spawnSync(
    'bwrap',
    containedLaunch(work, ['/usr/bin/find', work, '-mindepth', '1', '-delete']),
    { encoding: 'utf8' }
  )
  assert.equal(cleanup.status, 0, `Contained cleanup failed: ${cleanup.stderr}`)
  fs.rmdirSync(work)
}
