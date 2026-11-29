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

export function readExpected(includeSupplement = true) {
  const baseline = readRecording('expected.json', 'provenance.json')
  if (!includeSupplement) {
    return baseline.traces
  }
  const supplement = readRecording('supplement.expected.json', 'supplement.provenance.json')
  assert.equal(supplement.provenance.baselineSha256, baseline.provenance.expectedSha256)
  assert.equal(supplement.provenance.revision, baseline.provenance.revision)
  assert.equal(supplement.provenance.node, baseline.provenance.node)
  for (const name of Object.keys(supplement.traces)) {
    assert(!Object.hasOwn(baseline.traces, name), `Supplement replaces the original ${name}`)
  }
  return { ...baseline.traces, ...supplement.traces }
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
