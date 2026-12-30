import { describe, expect, it } from '@effect/vitest'
import { resolveMappedProfileSource } from '@vidbee/downloader-core/mapped-profile-source'
import { downloadSocialMediaWithQueue } from '@vidbee/downloader-core-legacy/social-media-service'
import * as Effect from 'effect/Effect'
import {
  downloadSavedProfileTasks,
  downloadSavedProfileTasksRaw
} from '../../src/main/lib/DownloadsControl.driver'

const destination = '/tmp/vidbee-saved-queue'
const settings = { downloadPath: '/tmp/vidbee-default' }
const batchId = 'social_profile_uuid-1'

function savedProfile(url, listing, posts) {
  const { platform, owner, profileUrl } = resolveMappedProfileSource(url)
  return {
    platform,
    owner,
    profileUrl,
    updatedAt: 1,
    categories: {
      [listing]: {
        state: 'complete',
        items: posts.map(([id, link]) => ({ id, url: link, author: owner, images: 0, videos: 1 }))
      }
    }
  }
}

const bunnyProfile = savedProfile(
  'https://pimpbunny.com/onlyfans-creators/quartz-demo/',
  'videos',
  [
    ['first-video', 'https://pimpbunny.com/videos/first-video/'],
    ['second-video', 'https://pimpbunny.com/videos/second-video/']
  ]
)

/** One recording of the ordinary host queue and the social queue, joined by the real admission service. */
const recorder = (profile) => {
  const calls = { ordinary: [], social: [], caps: [], restore: 0, start: 0, acquireSocial: 0 }
  let ids = 0
  const host = {
    getProfile: () => profile,
    uuid: () => {
      ids += 1
      return `uuid-${ids}`
    },
    restore: () => {
      calls.restore += 1
    },
    start: () => {
      calls.start += 1
      return Promise.resolve()
    },
    acquireAdd: () => (request) => {
      calls.ordinary.push(request)
      return Promise.resolve({ id: request.id })
    },
    buildInput: (_id, options) => ({
      kind: 'video',
      url: options.url,
      title: options.title,
      options
    }),
    runtimeSettings: () => settings,
    priority: 10
  }
  const queue = {
    identity: {},
    add: (request) =>
      Effect.sync(() => {
        calls.social.push(request)
        return { id: `social-task-${calls.social.length}` }
      }),
    get: () => Effect.undefined,
    list: () => Effect.succeed({ tasks: [], nextCursor: null }),
    retryManual: () => Effect.void,
    setMaxPerGroup: (group, maximum) =>
      Effect.sync(() => {
        // Record how many tasks were already queued: the cap has to come first.
        calls.caps.push({ group, maximum, queued: calls.social.length })
      })
  }
  const acquireSocial = () => {
    calls.acquireSocial += 1
    return (request, batch) => downloadSocialMediaWithQueue(queue, request, batch)
  }
  return { acquireSocial, calls, host }
}

const modes = [
  { mode: 'native', download: downloadSavedProfileTasks },
  { mode: 'raw', download: downloadSavedProfileTasksRaw }
]
const submissions = [
  ['abc123', 'https://www.reddit.com/comments/abc123'],
  ['abc124', 'https://www.reddit.com/comments/abc124']
]
const listings = [
  {
    url: 'https://www.reddit.com/r/quartz_demo/',
    listing: 'posts',
    batchCategory: 'post',
    posts: submissions
  },
  {
    url: 'https://www.reddit.com/user/quartz_demo/submitted/',
    listing: 'submitted',
    batchCategory: 'post',
    posts: submissions
  },
  {
    url: 'https://www.reddit.com/user/quartz_demo/comments/',
    listing: 'comments',
    batchCategory: 'comment',
    posts: [
      ['def456', 'https://www.reddit.com/comments/abc123/comment/def456'],
      ['def457', 'https://www.reddit.com/comments/abc123/comment/def457']
    ]
  }
]

describe.each(modes)('saved profile downloads, $mode adoption', ({ download }) => {
  it.effect.each(listings)(
    'queues saved Reddit $listing as social-media tasks one at a time',
    ({ url, listing, batchCategory, posts }) =>
      Effect.gen(function* () {
        const redditProfile = savedProfile(url, listing, [
          posts[0],
          ['skip99', 'https://www.reddit.com/comments/skip99'],
          posts[1]
        ])
        const { acquireSocial, calls, host } = recorder(redditProfile)
        const result = yield* download(
          {
            url: redditProfile.profileUrl,
            category: listing,
            // Selection order does not matter; the saved listing order does.
            ids: posts.map(([id]) => id).reverse(),
            destination
          },
          host,
          acquireSocial
        )

        expect(result).toEqual({ count: 2 })
        expect(calls.ordinary).toEqual([])
        expect(calls.acquireSocial).toBe(2)
        expect(calls.caps).toEqual([
          { group: 'social:reddit', maximum: 1, queued: 0 },
          { group: 'social:reddit', maximum: 1, queued: 1 }
        ])
        expect(calls.social).toHaveLength(2)
        for (const [index, [id, url]] of posts.entries()) {
          expect(calls.social[index]).toMatchObject({
            groupKey: 'social:reddit',
            input: {
              kind: 'social-media',
              url,
              options: {
                settings,
                customDownloadPath: destination,
                downloadPath: destination,
                batchId,
                batchKind: 'social-media',
                batchTitle: `@${redditProfile.owner}`,
                batchCategory,
                batchOrder: index
              }
            }
          })
          expect(calls.social[index].input.options.sourceContext).toEqual({
            version: 1,
            site: 'reddit',
            account: redditProfile.profileUrl,
            listing,
            post: id
          })
        }
      })
  )

  it.effect('keeps PimpBunny videos on the ordinary queue', () =>
    Effect.gen(function* () {
      const { acquireSocial, calls, host } = recorder(bunnyProfile)
      const result = yield* download(
        {
          url: bunnyProfile.profileUrl,
          category: 'videos',
          ids: ['first-video', 'second-video'],
          destination
        },
        host,
        acquireSocial
      )

      expect(result).toEqual({ count: 2 })
      expect(calls).toMatchObject({ social: [], caps: [], acquireSocial: 0, restore: 1, start: 1 })
      expect(calls.ordinary).toHaveLength(2)
      for (const [index, item] of bunnyProfile.categories.videos.items.entries()) {
        const request = calls.ordinary[index]
        expect(request).toMatchObject({
          id: `uuid-${index + 2}`,
          priority: 10,
          input: {
            url: item.url,
            options: {
              type: 'video',
              customDownloadPath: destination,
              batchId,
              batchTitle: '@quartz-demo',
              batchOrder: index,
              sourceContext: {
                version: 1,
                site: 'pimpbunny',
                account: bunnyProfile.profileUrl,
                listing: 'videos',
                post: item.id
              }
            }
          }
        })
        expect(request).not.toHaveProperty('groupKey')
      }
    })
  )
})
