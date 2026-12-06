import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'
import {
  BROWSER_DOWNLOAD_BATCH,
  browserAutoDownloadIds,
  downloadBatches,
  instagramAutoDownload,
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
