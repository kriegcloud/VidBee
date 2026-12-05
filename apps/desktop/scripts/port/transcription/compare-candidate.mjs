import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function verifyInventory(cases, expected) {
  assert.deepEqual(Object.keys(cases).sort(), Object.keys(expected).sort(), 'Recording inventory')
}

export function compareCase(name, actual, expected) {
  // Observers encode ordered keys, presence and non-JSON numbers before this boundary.
  assert.deepEqual(actual, expected, name)
}

export async function compareCandidateFamilies(families, requireComplete = false) {
  const expected = readExpected()
  const selected = new Set()
  const failures = []
  for (const [family, cases] of Object.entries(families)) {
    const entries = Object.entries(cases)
    assert(entries.length > 0, `Empty candidate family ${family}`)
    for (const [name, run] of entries) {
      assert(Object.hasOwn(expected, name), `No frozen trace for ${name}`)
      assert(!selected.has(name), `Candidate trace selected twice: ${name}`)
      assert.equal(typeof run, 'function', `Missing candidate runner for ${name}`)
      selected.add(name)
    }
  }
  for (const [family, cases] of Object.entries(families)) {
    let passed = 0
    for (const [name, run] of Object.entries(cases)) {
      try {
        compareCase(name, await run(), expected[name])
        passed++
      } catch (cause) {
        failures.push(new Error(`Candidate ${family} trace failed: ${name}`, { cause }))
      }
    }
    const total = Object.keys(cases).length
    console.log(
      `${passed === total ? 'PASS' : 'FAIL'} ${family}: ${passed}/${total} traces matched`
    )
  }
  if (requireComplete) {
    verifyInventory(Object.fromEntries([...selected].map((name) => [name, true])), expected)
  }
  const residual = Object.keys(expected).filter((name) => !selected.has(name))
  console.log(`Compared ${selected.size}/${Object.keys(expected).length} immutable traces`)
  if (residual.length > 0) {
    console.log(`Outside this candidate run:\n${residual.join('\n')}`)
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, `${failures.length} candidate traces failed`)
  }
}

export function readExpected(through = 'review4') {
  const baseline = readRecording('expected.json', 'provenance.json')
  const traces = { ...baseline.traces }
  let previous = baseline
  for (const stage of ['supplement', 'review', 'review2', 'review3', 'review4']) {
    if (through === 'baseline') {
      break
    }
    const recording = readRecording(`${stage}.expected.json`, `${stage}.provenance.json`)
    assert.equal(recording.provenance.baselineSha256, baseline.provenance.expectedSha256)
    assert.equal(recording.provenance.revision, baseline.provenance.revision)
    assert.equal(recording.provenance.node, baseline.provenance.node)
    if (stage === 'review') {
      assert.equal(recording.provenance.supplementSha256, previous.provenance.expectedSha256)
    }
    if (stage === 'review2') {
      assert.equal(recording.provenance.reviewSha256, previous.provenance.expectedSha256)
    }
    if (stage === 'review3') {
      assert.equal(recording.provenance.review2Sha256, previous.provenance.expectedSha256)
    }
    if (stage === 'review4') {
      assert.equal(recording.provenance.review3Sha256, previous.provenance.expectedSha256)
    }
    for (const [name, trace] of Object.entries(recording.traces)) {
      assert(!Object.hasOwn(traces, name), `Recording replaces the earlier ${name}`)
      traces[name] = trace
    }
    if (through === stage) {
      break
    }
    previous = recording
  }
  return traces
}

function readRecording(filename, receipt) {
  const bytes = readFileSync(new URL(filename, import.meta.url))
  const provenance = JSON.parse(readFileSync(new URL(receipt, import.meta.url), 'utf8'))
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    provenance.expectedSha256,
    `Recording bytes changed in ${filename}`
  )
  return { provenance, traces: JSON.parse(bytes) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , observations] = process.argv
  assert(
    process.argv.length === 3 && observations,
    'Usage: node compare-candidate.mjs <candidate observations JSON>'
  )
  const expected = readExpected()
  const actual = JSON.parse(readFileSync(observations, 'utf8'))
  verifyInventory(actual, expected)
  for (const [name, result] of Object.entries(actual)) {
    compareCase(name, result, expected[name])
  }
  console.log(`PASS ${Object.keys(actual).length} independently observed candidate traces`)
}
