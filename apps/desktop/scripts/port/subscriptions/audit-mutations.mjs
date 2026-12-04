import assert from 'node:assert/strict'
import { mutations } from './mutations.mjs'

const roundOne = [
  'audit-extra-owner-getter',
  'audit-extra-queue-getter',
  'audit-extra-title-read',
  'audit-duplicate-native-subclass',
  'audit-native-typeerror',
  'audit-duplicate-removal-callback',
  'audit-reverse-linked-cancellations',
  'audit-wrong-removal-event',
  'audit-wrong-refresh-method',
  'audit-renamed-mkdir-log',
  'audit-duplicated-mkdir-log',
  'audit-renamed-forwarded-log',
  'audit-dropped-forwarded-log',
  'audit-profile-added-promise-turn',
  'audit-invoke-added-promise-turn',
  'audit-empty-before-valid-task',
  'audit-empty-before-valid-cover',
  'audit-equal-key-feed-order',
  'audit-thumbnail-null-for-omission',
  'audit-default-directory-path',
  'audit-renamed-events-span',
  'audit-removed-events-span'
]
const integrity = [
  'audit-packaged-env-bypass',
  'audit-packaged-digest-bypass',
  'audit-packaged-inherited-mode',
  'audit-packaged-argument-bypass',
  'audit-packaged-readonly-bind',
  'audit-packaged-failed-exit'
]
const alias = (id, auditId) => {
  const original = mutations.find((m) => m.id === id)
  assert(original, `Missing round-one defect: ${id}`)
  return { ...original, id: `audit-r1-${auditId}`, auditRound: 1, auditId, originalId: id }
}
export const auditMutations = [
  ...roundOne.map((id, index) => alias(id, `A${String(index + 1).padStart(2, '0')}`)),
  ...integrity.map((id, index) => alias(id, `P${String(index + 1).padStart(2, '0')}`)),
  ...mutations.filter((m) => m.auditRound === 2)
]
assert.equal(
  auditMutations.length,
  44,
  'Audit replay must include all 28 round-one and 16 round-two defects'
)
assert.equal(new Set(auditMutations.map((m) => m.id)).size, 44, 'Duplicate audit defect')

assert.deepEqual(
  auditMutations.filter((m) => m.auditRound === 2).map((m) => m.auditId),
  Array.from({ length: 16 }, (_, index) => `N${String(index + 1).padStart(2, '0')}`),
  'Round-two replay must contain exactly N01 through N16 in audit order'
)
