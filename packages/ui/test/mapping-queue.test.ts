import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import { jobsByCategory, mappingQueueRows } from '../src/lib/mapping-queue'

const job = (
  id: string,
  overrides: Partial<MappingJob> & Pick<MappingJob, 'state' | 'enqueuedAt'>
): MappingJob => ({
  id,
  mapper: 'social',
  platform: 'facebook',
  owner: 'fixture',
  profileUrl: 'https://www.facebook.com/fixture',
  category: 'photos',
  ...overrides
})

test('running jobs lead and queued jobs count places within their own line', () => {
  const rows = mappingQueueRows([
    job('ig-2', {
      mapper: 'instagram',
      platform: 'instagram',
      owner: 'b',
      state: 'queued',
      enqueuedAt: 4
    }),
    job('fb-albums', { category: 'albums', state: 'queued', enqueuedAt: 2 }),
    job('ig-1', {
      mapper: 'instagram',
      platform: 'instagram',
      owner: 'a',
      state: 'running',
      enqueuedAt: 1
    }),
    job('fb-photos', { state: 'running', enqueuedAt: 0 }),
    job('fb-reels', { category: 'reels', state: 'queued', enqueuedAt: 3 }),
    job('other', {
      owner: 'second',
      profileUrl: 'https://www.facebook.com/second',
      state: 'queued',
      enqueuedAt: 5
    })
  ])
  assert.deepEqual(
    rows.map((row) => [row.job.id, row.position]),
    [
      ['fb-photos', undefined],
      ['ig-1', undefined],
      ['fb-albums', 1],
      ['fb-reels', 2],
      // Instagram shares one line across accounts.
      ['ig-2', 1],
      // A different saved profile has its own line.
      ['other', 1]
    ]
  )
})

test('jobsByCategory keeps one row per category for the matching profile', () => {
  const jobs = [
    job('fb-photos', { state: 'running', enqueuedAt: 0 }),
    job('fb-albums', { category: 'albums', state: 'queued', enqueuedAt: 1 }),
    job('other', { owner: 'second', state: 'queued', enqueuedAt: 2 })
  ]
  const rows = jobsByCategory(jobs, (entry) => entry.owner === 'fixture')
  assert.deepEqual([...rows.keys()], ['photos', 'albums'])
  assert.equal(rows.get('photos')?.position, undefined)
  assert.equal(rows.get('albums')?.position, 1)
})

test('a saved profile keeps one line whatever the casing of its owner', () => {
  const rows = mappingQueueRows([
    job('photos', { owner: 'Foo', profileUrl: 'https://www.facebook.com/Foo', state: 'running', enqueuedAt: 0 }),
    job('albums', {
      owner: 'Foo',
      profileUrl: 'https://www.facebook.com/Foo',
      category: 'albums',
      state: 'queued',
      enqueuedAt: 1
    }),
    job('reels', {
      owner: 'foo',
      profileUrl: 'https://www.facebook.com/foo',
      category: 'reels',
      state: 'queued',
      enqueuedAt: 2
    })
  ])
  assert.deepEqual(
    rows.map((row) => [row.job.id, row.position]),
    [
      ['photos', undefined],
      ['albums', 1],
      ['reels', 2]
    ]
  )
})
