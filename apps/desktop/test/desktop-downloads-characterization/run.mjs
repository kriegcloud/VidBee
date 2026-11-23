import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { containedLaunch } from '../../../../scripts/desktop-foundation/containment.mjs'
import { scratchIO } from '../../../../scripts/desktop-foundation/scratch-io.mjs'
import { assertFixtureAdmission, assertSelection } from './fix1-admission.mjs'

const directory = 'apps/desktop/test/desktop-downloads-characterization'
const args = process.argv.slice(2)
const namespaceKinds = ['net', 'mnt', 'pid', 'ipc', 'uts']
const namespaces = () =>
  Object.fromEntries(namespaceKinds.map((kind) => [kind, fs.readlinkSync(`/proc/self/ns/${kind}`)]))
const baseline = JSON.parse(fs.readFileSync(`${directory}/provenance.json`, 'utf8'))
assertFixtureAdmission(fs.readFileSync(`${directory}/expected.json`), baseline)
assert.equal(
  createHash('sha256')
    .update(fs.readFileSync(`${directory}/baseline-architecture.json`))
    .digest('hex'),
  baseline.baselineArchitectureSha256,
  'Baseline-only architecture provenance changed'
)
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
  const { kCases } = await import('./continuation-k.mjs')
  const { baCases } = await import('./continuation-ba.mjs')
  Object.assign(
    cases,
    (await import('./continuation-cookie-turns.mjs')).cookieTurnCases,
    (await import('./continuation-profiles.mjs')).profileCases,
    (await import('./continuation-capture.mjs')).captureCases,
    (await import('./continuation-r.mjs')).rCases,
    kCases,
    baCases,
    (await import('./continuation-p.mjs')).pCases,
    (await import('./continuation-f.mjs')).fCases,
    (await import('./continuation-c.mjs')).cCases,
    (await import('./continuation-h.mjs')).hCases,
    (await import('./continuation-d.mjs')).dCases
  )
  const { baselineOnly, validateMounts } = await import('./fix1-mounts.mjs')
  const { fixCases, installFixRegistry } = await import('./fix1.mjs')
  const { fix2Cases, installFix2Registry } = await import('./fix2.mjs')
  Object.assign(cases, fixCases, fix2Cases)
  installFix2Registry(cases)
  assert.deepEqual(
    baselineOnly,
    baseline.baselineOnlyCases,
    'Admitted baseline-only classification changed'
  )
  for (const name of baselineOnly) {
    delete cases[name]
  }
  installFixRegistry(cases)
  if (args.includes('--candidate-mounts')) {
    validateMounts((await import('./continuation-harness.mjs')).loader({}), true)
  }
  const expectedInventory = JSON.parse(fs.readFileSync(`${directory}/expected.json`, 'utf8'))
  assert.deepEqual(
    Object.keys(expectedInventory),
    baseline.caseInventory,
    'Admitted fixture inventory changed'
  )
  assert.equal(
    createHash('sha256').update(JSON.stringify(baseline.caseInventory)).digest('hex'),
    baseline.caseInventorySha256,
    'Admitted observer inventory digest changed'
  )
  for (const name of Object.keys(expectedInventory)) {
    assert(
      baselineOnly.includes(name) || Object.hasOwn(cases, name),
      `Admitted observer missing: ${name}`
    )
  }
  const selected = args.includes('--group') ? `${args[args.indexOf('--group') + 1]}/` : ''
  const registered = Object.keys(cases).filter((name) => !selected || name.startsWith(selected))
  const admitted = Object.keys(expectedInventory).filter(
    (name) => !baselineOnly.includes(name) && (!selected || name.startsWith(selected))
  )
  assertSelection({ registered, admitted, recording: args.includes('--record') })
  const actual = {}
  for (const name of args.includes('--reverse')
    ? [...Object.keys(cases)].reverse()
    : Object.keys(cases)) {
    if (selected && !name.startsWith(selected)) {
      continue
    }
    actual[name] = await runCase(name)
  }
  if (args.includes('--record')) {
    const prior = JSON.parse(fs.readFileSync(`${directory}/expected.json`, 'utf8'))
    for (const name of Object.keys(actual)) {
      if (Object.hasOwn(prior, name)) {
        assert.deepEqual(actual[name], prior[name], `Immutable prior case ${name}`)
      }
    }
    Object.assign(prior, actual)
    fs.writeFileSync(
      path.join(process.env.TMPDIR, 'observations.json.gz'),
      gzipSync(`${JSON.stringify(prior, null, 2)}\n`)
    )
  } else {
    const expected = JSON.parse(fs.readFileSync(`${directory}/expected.json`, 'utf8'))
    for (const name of Object.keys(actual)) {
      assert.deepEqual(actual[name], expected[name], name)
    }
  }
  console.log(`PASS ${Object.keys(actual).length} current-source characterization cases`)
  if (args.includes('--mutations')) {
    const { mutations: originalMutations } = await import('./mutations.mjs')
    const { kMutations } = await import('./continuation-k.mjs')
    const mutations = [
      ...(await import('./continuation-cookie-turns.mjs')).cookieTurnMutations,
      ...(await import('./continuation-profiles.mjs')).profileMutations,
      ...(await import('./continuation-capture.mjs')).captureMutations,
      ...(await import('./continuation-r.mjs')).rMutations,
      ...(await import('./fix1-mutations.mjs')).fixMutations,
      ...(await import('./fix2-mutations.mjs')).fix2Mutations,
      ...originalMutations,
      ...kMutations,
      ...(await import('./continuation-ba.mjs')).baMutations,
      ...(await import('./continuation-p.mjs')).pMutations,
      ...(await import('./continuation-f.mjs')).fMutations,
      ...(await import('./continuation-c.mjs')).cMutations,
      ...(await import('./continuation-h.mjs')).hMutations,
      ...(await import('./continuation-d.mjs')).dMutations
    ]
      .map((row) =>
        row.name === 'B/current-mounted-capability-evidence'
          ? { ...row, name: 'FIX1/candidate-mount-compatibility' }
          : row
      )
      .filter(
        (row) =>
          (!selected || row.name.startsWith(selected)) &&
          (!args.includes('--audit-only') || row.auditRound)
      )
    if (!selected) {
      const names = mutations.filter((row) => row.auditRound).map((row) => row.auditName)
      assert.equal(names.length, 34, 'All 34 audit mutations must be present')
      assert.equal(new Set(names).size, 34, 'Audit round/number names must be unique')
    }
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
        auditId: mutation.auditId,
        auditRound: mutation.auditRound,
        auditName: mutation.auditName,
        regression: mutation.regression,
        file: mutation.file,
        rejected: true,
        failure,
        trace
      })
      console.log(
        `REJECTED ${mutation.auditName ?? 'own'} ${mutation.name} — ${mutation.regression}`
      )
    }
    fs.writeFileSync(
      path.join(process.env.TMPDIR, 'mutations.json.gz'),
      gzipSync(`${JSON.stringify(receipts, null, 2)}\n`)
    )
  }
} else {
  assert.equal(process.version, 'v22.23.4')
  if (args.includes('--record')) {
    const provenance = JSON.parse(fs.readFileSync(`${directory}/provenance.json`, 'utf8'))
    for (const [file, hash] of Object.entries({
      ...provenance.files,
      ...provenance.observerInputs
    })) {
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
    assertFixtureAdmission(fs.readFileSync(`${directory}/expected.json`), baseline)
    fs.writeFileSync(
      `${directory}/expected.json`,
      gunzipSync(await scratchIO(work).readFile(path.join(work, 'tmp/observations.json.gz')))
    )
    const fixture = fs.readFileSync(`${directory}/expected.json`)
    baseline.fixtureSha256 = createHash('sha256').update(fixture).digest('hex')
    baseline.caseInventory = Object.keys(JSON.parse(fixture))
    baseline.caseInventorySha256 = createHash('sha256')
      .update(JSON.stringify(baseline.caseInventory))
      .digest('hex')
    fs.writeFileSync(`${directory}/provenance.json`, `${JSON.stringify(baseline, null, 2)}\n`)
  }
  if (result.status === 0 && args.includes('--mutations')) {
    const destination = args[args.indexOf('--mutations') + 1]
    assert(destination, '--mutations requires a receipt destination')
    fs.writeFileSync(
      destination,
      gunzipSync(await scratchIO(work).readFile(path.join(work, 'tmp/mutations.json.gz')))
    )
  }
  process.exitCode = result.status ?? 1
}
