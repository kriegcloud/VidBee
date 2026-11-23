import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
export const packagedInputs = [
  'packaged.expected.json',
  'packaged-expanded.expected.json',
  'build.expected.json',
  'provenance.json'
]
const fields = {
  'packaged.expected.json': 'packagedObservationSha256',
  'packaged-expanded.expected.json': 'packagedExpandedObservationSha256',
  'build.expected.json': 'buildManifestSha256'
}
export function verifyPackagedInputs(directory, read = fs.readFileSync) {
  const provenance = JSON.parse(read(path.join(directory, 'provenance.json'), 'utf8'))
  const values = {}
  for (const [name, field] of Object.entries(fields)) {
    const bytes = read(path.join(directory, name))
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      provenance[field],
      `Immutable packaged input digest differs: ${name}`
    )
    values[name] = JSON.parse(bytes)
  }
  return values
}
export function comparePackaged(directory, name, actual, read = fs.readFileSync) {
  const expected = verifyPackagedInputs(directory, read)[name]
  assert(expected !== undefined, 'Unknown packaged expectation')
  assert.deepEqual(actual, expected, 'Frozen packaged observation differs')
}
export function packagedArguments(args) {
  // Retained recordings are immutable. There is deliberately no environment or
  // implicit recording mode; explicit historical recording flags fail closed.
  assert(
    args.length === 0 ||
      (args.length === 2 && args[0] === '--build' && args[1] && !args[1].startsWith('--')),
    'Only an explicit --build path is accepted; packaged recording is frozen'
  )
  return args.length ? args[1] : undefined
}
export function comparisonEnvironment(environment) {
  return { ...environment, VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED: '' }
}

export function assertPackagedInputsReadOnly(
  directory,
  mountInfo = fs.readFileSync('/proc/self/mountinfo', 'utf8')
) {
  const mounts = mountInfo
    .trim()
    .split('\n')
    .map((line) => line.split(' '))
  for (const name of packagedInputs) {
    const target = path.join(directory, name)
    assert(
      mounts.some((fields) => fields[4] === target && fields[5].split(',').includes('ro')),
      `Packaged input lacks a read-only file bind: ${name}`
    )
  }
}

export function assertPackagedExit(result) {
  assert.equal(result.status, 0, 'Contained stock subscriptions packaged comparison failed')
}
