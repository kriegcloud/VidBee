import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'
import {
  afterBrowserRelease,
  BROWSER_DOWNLOAD_BATCH,
  browserAutoDownloadIds,
  downloadBatches,
  instagramAutoDownload,
  knownDownloadUrls,
  socialAutoDownloadIds
} from '../src/lib/map-auto-download'

const inspection = (state: string, downloaded: boolean[], mappedAt = 200) =>
  ({
    inspectionId: 'ig-fixture',
    categories: [
      {
        category: 'posts',
        state,
        mappedAt,
        items: downloaded.map((value, index) => ({ id: `p${index}`, downloaded: value }))
      }
    ]
  }) as unknown as InstagramProfileInspection

test('a finished Instagram category with unsaved posts is downloaded', () => {
  assert.deepEqual(instagramAutoDownload(inspection('ready', [true, false]), 'posts', 100), {
    inspectionId: 'ig-fixture',
    categories: ['posts']
  })
})

test('a stopped, unmapped or fully saved Instagram category queues nothing', () => {
  assert.equal(instagramAutoDownload(inspection('cancelled', [false]), 'posts', 100), null)
  assert.equal(instagramAutoDownload(inspection('ready', [true]), 'posts', 100), null)
  assert.equal(instagramAutoDownload(inspection('ready', [false]), 'reels', 100), null)
})

test('a request cancelled before it ran does not download the map saved earlier', () => {
  assert.equal(instagramAutoDownload(inspection('ready', [false], 50), 'posts', 100), null)
  const undated = inspection('ready', [false])
  for (const entry of undated.categories) {
    entry.mappedAt = undefined
  }
  assert.equal(instagramAutoDownload(undated, 'posts', 100), null)
})

const social = (state: string) =>
  ({
    categories: {
      media: {
        state,
        items: [
          { id: 'a', url: 'https://example.test/a' },
          { id: 'b', url: 'https://example.test/b' }
        ]
      }
    }
  }) as unknown as SocialMappedProfile
const none = new Set<string>()

test('only a complete social category hands its posts to the queue', () => {
  assert.deepEqual(socialAutoDownloadIds(social('complete'), 'media', none), ['a', 'b'])
  for (const state of ['partial', 'mapping', 'auth-required', 'error', 'unscanned']) {
    assert.deepEqual(socialAutoDownloadIds(social(state), 'media', none), [])
  }
  assert.deepEqual(socialAutoDownloadIds(social('complete'), 'photos', none), [])
})

test('a social post that is already saved or downloading is not queued again', () => {
  const known = new Set(['https://example.test/a'])
  assert.deepEqual(socialAutoDownloadIds(social('complete'), 'media', known), ['b'])
  const marked = social('complete')
  const second = marked.categories.media?.items[1]
  if (second) {
    second.downloaded = true
  }
  assert.deepEqual(socialAutoDownloadIds(marked, 'media', known), [])
})

test('a large browser profile is sent in requests the procedure accepts', () => {
  const ids = Array.from({ length: BROWSER_DOWNLOAD_BATCH + 1 }, (_, index) => `m${index}`)
  assert.deepEqual(
    downloadBatches(ids).map((batch) => batch.length),
    [BROWSER_DOWNLOAD_BATCH, 1]
  )
  assert.deepEqual(downloadBatches([]), [])
})

const browser = (state: string) =>
  ({
    state,
    items: [
      { id: 'new', state: 'available', downloaded: false },
      { id: 'saved', state: 'available', downloaded: true },
      { id: 'locked', state: 'locked', downloaded: false },
      { id: 'drm', state: 'drm', downloaded: false }
    ]
  }) as unknown as OnlyFansProfile

test('a finished browser map downloads unlocked media that is not saved', () => {
  assert.deepEqual(browserAutoDownloadIds(browser('complete')), ['new'])
  assert.deepEqual(browserAutoDownloadIds(browser('partial')), [])
  assert.deepEqual(browserAutoDownloadIds(browser('mapping')), [])
})

test('a post counts as known while it is saved, waiting or running, not after a failure', () => {
  const known = knownDownloadUrls(
    [
      { url: 'https://example.test/saved', status: 'completed' },
      { url: 'https://example.test/broken', status: 'error' }
    ],
    [
      { url: 'https://example.test/waiting', status: 'pending' },
      { url: 'https://example.test/running', status: 'downloading' },
      { url: 'https://example.test/failed', status: 'error' },
      { url: 'https://example.test/stopped', status: 'cancelled' }
    ]
  )
  const has = (name: string) => known.has(`https://example.test/${name}`)
  assert.deepEqual(['saved', 'waiting', 'running'].map(has), [true, true, true])
  assert.deepEqual(['broken', 'failed', 'stopped', 'other'].map(has), [false, false, false, false])
})

test('a saved post counts as known whatever form its link has', () => {
  const known = knownDownloadUrls(
    [
      { url: 'https://x.com/quartz_demo/status/17?s=20', status: 'completed' },
      { url: 'https://twitter.com/quartz_demo/status/18/photo/2', status: 'completed' },
      { url: 'https://www.reddit.com/r/quartz/comments/1abc/a_title/', status: 'completed' },
      { url: 'https://www.tiktok.com/@quartz/video/19?lang=en', status: 'completed' },
      { url: 'https://x.com/quartz_demo/media', status: 'completed' }
    ],
    [{ url: 'https://x.com/quartz_demo/status/20', status: 'downloading' }]
  )
  for (const url of [
    'https://x.com/i/web/status/17',
    'https://x.com/i/web/status/18',
    'https://x.com/i/web/status/20',
    'https://www.reddit.com/comments/1abc',
    'https://www.tiktok.com/@quartz/photo/19',
    'https://x.com/quartz_demo/media'
  ]) {
    assert.equal(known.has(url), true, url)
  }
  for (const url of [
    'https://x.com/i/web/status/1',
    'https://x.com/i/web/status/19',
    'https://www.reddit.com/comments/1abcd',
    'https://www.tiktok.com/@quartz/video/17',
    'https://x.com/quartz_demo'
  ]) {
    assert.equal(known.has(url), false, url)
  }
})

const STILL_MAPPING = 'Finish or stop OnlyFans mapping before downloading.'
const STILL_BUSY = 'Another Fansly operation is running. Stop it or wait for it to finish.'

test('a browser step waits until the last map has let go of the profile', async () => {
  for (const [step, message] of [
    ['download', STILL_MAPPING],
    ['map', STILL_BUSY]
  ] as const) {
    let runs = 0
    let waits = 0
    const result = await afterBrowserRelease(
      step,
      async () => {
        runs += 1
        if (runs < 3) {
          throw new Error(message)
        }
        return 'done'
      },
      async () => {
        waits += 1
      }
    )
    assert.deepEqual([result, runs, waits], ['done', 3, 2])
  }
})

test('a browser step stops at another error, after twenty tries and when it is stopped', async () => {
  const attempts = async (message: string, signal?: AbortSignal) => {
    let runs = 0
    const failure = await afterBrowserRelease(
      'download',
      async () => {
        runs += 1
        throw new Error(message)
      },
      async () => undefined,
      signal
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    return { failure, runs }
  }
  assert.equal((await attempts('Sign in first.')).runs, 1)
  const busy = await attempts(STILL_MAPPING)
  assert.equal(busy.runs, 20)
  assert.match(String(busy.failure), /mapping before downloading/)
  assert.equal((await attempts(STILL_MAPPING, AbortSignal.abort())).runs, 0)
})
