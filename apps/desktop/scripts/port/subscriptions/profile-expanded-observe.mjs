import { profileFile, retained, rule, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const variant of [
    'complete',
    'missing',
    'auth-required',
    'rate',
    'error',
    'empty-error',
    'abort-between',
    'throw',
    'instagram-variants',
    'instagram-empty'
  ]) {
    const trace = [],
      controller = new AbortController()
    let serial = 0
    const load = sourceLoader({
      $transform: transformer(mutation),
      'node:crypto': {
        randomUUID: () => {
          trace.push(['uuid'])
          return `uuid-${++serial}`
        }
      },
      '@vidbee/downloader-core/gallery-dl-executor': {
        resolveDownloadTaskKind: () => 'social-media'
      },
      '@vidbee/downloader-core/instagram-profile': { instagramInspectionId: (x) => `inspect:${x}` },
      '@vidbee/downloader-core/instagram-url': {
        normalizeInstagramProfileUrl: (url) => (url === 'bad' ? null : { username: 'owner' })
      },
      '@vidbee/downloader-core/mapped-profile-source': {
        isMappedProfilePostUrl: (_p, url) => url !== 'bad'
      },
      '@vidbee/downloader-core-legacy/instagram-profile': {
        enqueueInstagramProfileDownload: async (input) => {
          trace.push(['instagram-enqueue', input])
          return { tasks: variant === 'instagram-empty' ? [] : [{ downloadId: 'task' }] }
        }
      },
      '@vidbee/downloader-core-legacy/social-media-service': {
        downloadSocialMedia: async (...args) => {
          trace.push(['social-enqueue', args.slice(1)])
          return { ids: variant === 'empty-error' ? [] : ['task'] }
        }
      }
    })
    const m = load(profileFile)
    const instagram = {
      inspect: async (...args) => {
        trace.push(['inspect', ...args])
        return {
          profile: { username: 'owner' },
          categories: [
            { category: 'unselected', errorCode: 'rate-limited', items: [{ url: 'ignore' }] },
            {
              category: 'highlights',
              items: [
                { url: 'highlight', sourceVersion: 'v', assetCount: 0, title: ' Nice ' },
                { url: 'empty', sourceVersion: '', assetCount: 0 },
                { url: 'undefined' }
              ]
            },
            {
              category: 'posts',
              errorCode: 'other',
              retryAfter: 0,
              items: [{ id: 'ref', url: 'post' }]
            }
          ]
        }
      },
      get: () => ({
        inspection: { categories: [{ category: 'posts', items: [{ id: 'ref', url: 'post' }] }] }
      })
    }
    const deps = {
      now: () => {
        trace.push(['now'])
        return 1000
      },
      settings: () => {
        trace.push(['settings'])
        return { language: 'en' }
      },
      defaultDownloadDir: () => {
        trace.push(['default-dir'])
        return '/default'
      },
      queue: () => ({
        setMaxPerGroup: async (...args) => trace.push(['cap', ...args]),
        add: async (input) => {
          trace.push(['add', input])
          return { id: input.id }
        }
      }),
      instagram: () => instagram,
      socialProfiles: () => ({
        mapAndWait: async (...args) => {
          trace.push(['map', args.slice(0, 3)])
          if (variant === 'throw') {
            throw new Error('mapper')
          }
          if (variant === 'abort-between') {
            controller.abort('between')
          }
          const key = args[1]
          return {
            categories:
              variant === 'missing'
                ? {}
                : {
                    [key]: {
                      state:
                        variant === 'complete'
                          ? 'complete'
                          : variant === 'auth-required'
                            ? 'auth-required'
                            : 'partial',
                      error:
                        variant === 'rate'
                          ? 'RateLimited wait'
                          : variant === 'error'
                            ? 'something'
                            : undefined,
                      items: [
                        { id: '1', url: 'post', title: '   ', publishedAt: undefined },
                        { id: '2', url: 'post2', title: ' Nice ', publishedAt: -0 }
                      ]
                    }
                  }
          }
        }
      })
    }
    const sub = rule({
      sourceKind: 'profile',
      platform: variant.startsWith('instagram') ? 'instagram' : 'x',
      profileOwner: undefined,
      title: 'fallback',
      categories: variant.startsWith('instagram')
        ? ['highlights', 'posts']
        : ['posts-with-media', 'other'],
      downloadDirectory: '  ',
      tags: ['x', 't', 't']
    })
    let result
    try {
      result = await m.createDesktopProfileFetcher(deps).fetch(sub, controller.signal)
    } catch (error) {
      result = error
    }
    rows.push({ variant, result: retained(result), trace: retained(trace) })
    for (const platform of ['instagram', 'x', 'threads']) {
      for (const url of ['post', 'bad']) {
        for (const id of ['posts:post', 'malformed']) {
          trace.length = 0
          let result
          try {
            result = await m.enqueueProfileSubscriptionItem(deps, {
              subscription: { ...sub, platform, sourceUrl: url },
              item: { id, url, title: 'Title', thumbnail: '' },
              trigger: 'manual'
            })
          } catch (error) {
            result = error
          }
          rows.push({
            variant,
            platform,
            url,
            id,
            result: retained(result),
            trace: retained(trace)
          })
        }
      }
    }
  }
  return retained(rows)
}
