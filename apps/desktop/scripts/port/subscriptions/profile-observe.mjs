import { profileFile, retained, rule, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const trace = []
  let uuid = 0
  const load = sourceLoader({
    $transform: transformer(mutation),
    'node:crypto': {
      randomUUID: () => {
        trace.push(['uuid'])
        return `uuid-${++uuid}`
      }
    },
    '@vidbee/downloader-core/gallery-dl-executor': {
      resolveDownloadTaskKind: () => 'social-media'
    },
    '@vidbee/downloader-core/instagram-profile': { instagramInspectionId: (x) => `inspect:${x}` },
    '@vidbee/downloader-core/instagram-url': {
      normalizeInstagramProfileUrl: () => ({ username: 'owner' })
    },
    '@vidbee/downloader-core/mapped-profile-source': {
      isMappedProfilePostUrl: (_p, url) => url !== 'invalid'
    },
    '@vidbee/downloader-core-legacy/instagram-profile': {
      enqueueInstagramProfileDownload: async (input) => {
        trace.push(['instagram-enqueue', input])
        return { tasks: [{ downloadId: 'instagram-task' }] }
      }
    },
    '@vidbee/downloader-core-legacy/social-media-service': {
      downloadSocialMedia: async (_queue, input, batch) => {
        trace.push(['social-enqueue', input, batch])
        return { ids: ['social-task'] }
      }
    }
  })
  const m = load(profileFile),
    rows = []
  for (const value of [undefined, 'RateLimited soon', 'prefix AuthRequired suffix', 'other']) {
    rows.push(['classify', value, m.classifyMapError(value)])
  }
  for (const platform of ['x', 'instagram', 'tiktok', 'threads', 'snapchat']) {
    const q = {
      setMaxPerGroup: async (...args) => trace.push(['cap', ...args]),
      add: async (input) => {
        trace.push(['add', input])
        return { id: input.id }
      }
    }
    const instagram = {
      inspect: async (...args) => {
        trace.push(['inspect', ...args])
        return {
          profile: { username: 'owner', displayName: 'Display', avatarUrl: '' },
          categories: [
            {
              category: 'stories',
              errorCode: 'rate-limited',
              retryAfter: 123,
              items: [{ id: 'ref', url: 'url', title: '  ' }]
            },
            { category: 'highlights', items: [{ url: 'highlight', assetCount: 3 }] },
            { category: 'posts', errorCode: 'auth-required', retryAfter: 321 }
          ]
        }
      },
      get: (id) => {
        trace.push(['inspection-get', id])
        return {
          inspection: { categories: [{ category: 'stories', items: [{ id: 'ref', url: 'url' }] }] }
        }
      }
    }
    const deps = {
      queue: () => q,
      settings: () => ({ language: 'en' }),
      defaultDownloadDir: () => '/fixture/default',
      instagram: () => instagram,
      now: () => 1000,
      socialProfiles: () => ({
        mapAndWait: async (...args) => {
          trace.push([
            'map',
            args[0],
            args[1],
            args[2],
            { incremental: args[3].incremental, aborted: args[3].signal.aborted }
          ])
          return {
            categories: {
              [args[1]]: {
                state: 'partial',
                error: 'RateLimited wait',
                items: [{ id: 'post', url: 'url', title: '', publishedAt: 0 }]
              }
            }
          }
        }
      })
    }
    const sub = rule({
      platform,
      profileOwner: 'owner',
      categories:
        platform === 'instagram'
          ? ['stories', 'highlights', 'posts']
          : ['posts-with-media', 'missing'],
      downloadDirectory: '  /fixture/custom  ',
      tags: [platform, 'tag', 'tag']
    })
    const controller = new AbortController()
    const result = await m.createDesktopProfileFetcher(deps).fetch(sub, controller.signal)
    const aborted = new AbortController()
    aborted.abort('removed')
    const afterAbort = await m.createDesktopProfileFetcher(deps).fetch(sub, aborted.signal)
    for (const url of ['url', 'invalid']) {
      const id = await m.enqueueProfileSubscriptionItem(deps, {
        subscription: sub,
        item: {
          id: platform === 'instagram' ? 'stories:url' : 'posts-with-media:post',
          url,
          title: 'Title',
          thumbnail: 'thumb'
        },
        trigger: 'auto',
        batch: { id: 'batch', title: 'Batch' },
        creation: { origin: 'agent' }
      })
      rows.push({ platform, url, id })
    }
    rows.push({ platform, result, afterAbort })
  }
  return retained({ rows, trace })
}
