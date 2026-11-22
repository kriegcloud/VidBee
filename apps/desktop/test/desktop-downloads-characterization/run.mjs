import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { containedLaunch } from '../../../../scripts/desktop-foundation/containment.mjs'
import { scratchIO } from '../../../../scripts/desktop-foundation/scratch-io.mjs'

const directory = 'apps/desktop/test/desktop-downloads-characterization'
const args = process.argv.slice(2)
const namespaceKinds = ['net', 'mnt', 'pid', 'ipc', 'uts']
const namespaces = () =>
  Object.fromEntries(namespaceKinds.map((kind) => [kind, fs.readlinkSync(`/proc/self/ns/${kind}`)]))
const baseline = JSON.parse(fs.readFileSync(`${directory}/provenance.json`, 'utf8'))
if (!args.includes('--record')) {
  assert.equal(
    createHash('sha256')
      .update(fs.readFileSync(`${directory}/expected.json`))
      .digest('hex'),
    baseline.fixtureSha256,
    'Immutable source fixture changed'
  )
}
if (args.includes('--worker')) {
  const work = args[args.indexOf('--owned-work') + 1]
  assert(
    args.includes('--owned-work') && path.isAbsolute(work),
    'Worker requires parent-owned containment identity'
  )
  const identity = JSON.parse(fs.readFileSync(path.join(work, 'identity.json'), 'utf8'))
  assert.equal(identity.work, work)
  assert.equal(process.env.TMPDIR, path.join(work, 'tmp'))
  assert.equal(process.env.HOME, path.join(work, 'home'))
  const current = namespaces()
  for (const kind of namespaceKinds) {
    assert.notEqual(current[kind], identity.host[kind], `Worker refused host ${kind} namespace`)
  }
  const interfaces = fs
    .readFileSync('/proc/net/dev', 'utf8')
    .trim()
    .split('\n')
    .slice(2)
    .map((line) => line.split(':')[0].trim())
  assert.deepEqual(interfaces, ['lo'], 'Worker network must be loopback-only')
  const { runCase, cases } = await import('./observe.mjs')
  const actual = {}
  for (const name of Object.keys(cases)) {
    actual[name] = await runCase(name)
  }
  if (args.includes('--record')) {
    fs.writeFileSync(
      path.join(process.env.TMPDIR, 'observations.json'),
      `${JSON.stringify(actual, null, 2)}\n`
    )
  } else {
    const expected = JSON.parse(fs.readFileSync(`${directory}/expected.json`, 'utf8'))
    for (const name of Object.keys(cases)) {
      assert.deepEqual(actual[name], expected[name], name)
    }
  }
  console.log(`PASS ${Object.keys(cases).length} current-source characterization cases`)
  if (args.includes('--mutations')) {
    const { mutations } = await import('./mutations.mjs')
    const receipts = []
    for (const mutation of mutations) {
      let trace, failure
      try {
        trace = await runCase(mutation.name, mutation)
        assert.deepEqual(trace, actual[mutation.name], mutation.name)
      } catch (error) {
        failure = { name: error.name, message: error.message }
      }
      assert(failure, `Mutation survived: ${mutation.regression}`)
      assert.equal(
        failure.name,
        'AssertionError',
        `Mutation must fail a behavioral assertion: ${mutation.regression} ${failure.message}`
      )
      receipts.push({
        name: mutation.name,
        regression: mutation.regression,
        file: mutation.file,
        rejected: true,
        failure,
        trace
      })
      console.log(`REJECTED ${mutation.name} — ${mutation.regression}`)
    }
    fs.writeFileSync(
      path.join(process.env.TMPDIR, 'mutations.json'),
      `${JSON.stringify(receipts, null, 2)}\n`
    )
  }
} else {
  assert.equal(process.version, 'v22.23.4')
  if (args.includes('--record')) {
    const provenance = JSON.parse(fs.readFileSync(`${directory}/provenance.json`, 'utf8'))
    for (const [file, hash] of Object.entries(provenance.files)) {
      assert.equal(
        createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
        hash,
        `Recording denied: baseline source changed ${file}`
      )
    }
  }
  const parent = process.env.TMPDIR
  assert(parent && !parent.startsWith('/tmp'), 'Set disk-backed TMPDIR inside the lane or checkout')
  const work = fs.mkdtempSync(path.join(parent, 'foundation-downloads-'))
  fs.mkdirSync(path.join(work, 'tmp'))
  fs.mkdirSync(path.join(work, 'home'))
  fs.writeFileSync(path.join(work, 'identity.json'), JSON.stringify({ work, host: namespaces() }), {
    flag: 'wx'
  })
  const probe = spawnSync('bwrap', containedLaunch(work, ['/usr/bin/true']), { encoding: 'utf8' })
  assert.equal(probe.status, 0, `Containment unavailable: ${probe.stderr}`)
  const result = spawnSync(
    'bwrap',
    containedLaunch(work, [
      process.execPath,
      '--import',
      'tsx',
      `${directory}/run.mjs`,
      '--worker',
      '--owned-work',
      work,
      ...args
    ]),
    {
      stdio: 'inherit',
      env: { ...process.env, HOME: path.join(work, 'home'), TMPDIR: path.join(work, 'tmp') }
    }
  )
  if (result.status === 0 && args.includes('--record')) {
    fs.writeFileSync(
      `${directory}/expected.json`,
      await scratchIO(work).readFile(path.join(work, 'tmp/observations.json'))
    )
  }
  if (result.status === 0 && args.includes('--mutations')) {
    const destination = args[args.indexOf('--mutations') + 1]
    assert(destination, '--mutations requires a receipt destination')
    fs.writeFileSync(
      destination,
      await scratchIO(work).readFile(path.join(work, 'tmp/mutations.json'))
    )
  }
  process.exitCode = result.status ?? 1
}
