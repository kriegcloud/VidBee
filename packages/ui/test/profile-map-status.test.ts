import assert from 'node:assert/strict'
import test from 'node:test'
import { profileMapStatus } from '../src/lib/profile-map-status'

const base = {
  categoryScoped: true,
  listedCount: 0,
  mapping: false,
  state: 'complete' as const,
  tab: 'videos' as const
}

test('a map for another category reads as not mapped only when the tab lists nothing', () => {
  assert.equal(profileMapStatus({ ...base, mapCategory: 'photos' }), 'idle')
  assert.equal(profileMapStatus({ ...base, mapCategory: 'photos', listedCount: 4 }), 'complete')
})

test('a map covering the tab keeps its real state', () => {
  assert.equal(profileMapStatus({ ...base, mapCategory: 'videos' }), 'complete')
  assert.equal(profileMapStatus({ ...base, mapCategory: 'media' }), 'complete')
  assert.equal(profileMapStatus({ ...base, mapCategory: null }), 'complete')
})

test('mapping and unscoped maps always show their state', () => {
  assert.equal(profileMapStatus({ ...base, mapCategory: 'photos', mapping: true }), 'complete')
  assert.equal(
    profileMapStatus({ ...base, mapCategory: 'photos', categoryScoped: false }),
    'complete'
  )
})
