import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
export function assertFixtureAdmission(bytes, baseline) {
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    baseline.fixtureSha256,
    'Immutable source fixture changed'
  )
  assert.deepEqual(
    Object.keys(JSON.parse(bytes)),
    baseline.caseInventory,
    'Admitted fixture inventory changed'
  )
  assert.equal(
    createHash('sha256').update(JSON.stringify(baseline.caseInventory)).digest('hex'),
    baseline.caseInventorySha256,
    'Admitted observer inventory digest changed'
  )
}
export function assertSelection({ registered, admitted, recording }) {
  assert(registered.length > 0, 'Empty or unknown characterization selection')
  if (recording) {
    for (const name of admitted) {
      assert(registered.includes(name), `Admitted observer missing: ${name}`)
    }
  } else {
    assert.deepEqual(
      [...registered].sort(),
      [...admitted].sort(),
      'Exact selected observer membership'
    )
  }
}
