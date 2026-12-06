import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'
import {
  browserAutoDownloadIds,
  instagramAutoDownload,
  socialAutoDownloadIds
} from '../src/lib/map-auto-download'

const inspection = (state: string, downloaded: boolean[]) =>
  ({
    inspectionId: 'ig-fixture',
    categories: [
      {
        category: 'posts',
        state,
        items: downloaded.map((value, index) => ({ id: `p${index}`, downloaded: value }))
      }
    ]
  }) as unknown as InstagramProfileInspection

test('a finished Instagram category with unsaved posts is downloaded', () => {
  assert.deepEqual(instagramAutoDownload(inspection('ready', [true, false]), 'posts'), {
    inspectionId: 'ig-fixture',
    categories: ['posts']
  })
})

test('a stopped, unmapped or fully saved Instagram category queues nothing', () => {
  assert.equal(instagramAutoDownload(inspection('cancelled', [false]), 'posts'), null)
  assert.equal(instagramAutoDownload(inspection('ready', [true]), 'posts'), null)
  assert.equal(instagramAutoDownload(inspection('ready', [false]), 'reels'), null)
})

const social = (state: string) =>
  ({
    categories: { media: { state, items: [{ id: 'a' }, { id: 'b' }] } }
  }) as unknown as SocialMappedProfile

test('only a complete social category hands its posts to the queue', () => {
  assert.deepEqual(socialAutoDownloadIds(social('complete'), 'media'), ['a', 'b'])
  for (const state of ['partial', 'mapping', 'auth-required', 'error', 'unscanned']) {
    assert.deepEqual(socialAutoDownloadIds(social(state), 'media'), [])
  }
  assert.deepEqual(socialAutoDownloadIds(social('complete'), 'photos'), [])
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
