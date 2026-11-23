import { profileFile, rule, sourceLoader, transformer } from './harness.mjs'
// Accessors are foreign inputs, not replacements for the helper's decisions.
export function profileFixture(
  mutation,
  { platform = 'threads', first = '', failure, reenter = false } = {}
) {
  const trace = []
  let serial = 0,
    entered = false,
    module
  const watch = (label, value) =>
    new Proxy(value, {
      get(target, key, receiver) {
        trace.push(['read', label, String(key)])
        if (failure === `${label}.${String(key)}`) {
          throw sentinel
        }
        return Reflect.get(target, key, receiver)
      }
    })
  const sentinel = new RangeError('accessor failure', { cause: 'fixture' })
  const queue = watch('queue', {
    setMaxPerGroup: async (...args) => {
      trace.push(['cap', ...args])
    },
    add: async (input) => {
      trace.push(['add', input])
      return watch('admission', { id: 'queued' })
    }
  })
  const inspector = watch('inspector', {
    get: () =>
      watch('inspection-result', {
        inspection: { categories: [{ category: 'posts', items: [{ id: 'ref', url: 'post' }] }] }
      }),
    inspect: async () => {
      trace.push(['inspect'])
      return { profile: { username: 'owner' }, categories: [] }
    }
  })
  const deps = watch('deps', {
    queue: () => {
      trace.push(['queue'])
      if (reenter && !entered) {
        entered = true
        trace.push(['reenter'])
        module.enqueueProfileSubscriptionItem(deps, context).then(
          (value) => trace.push(['nested-fulfilled', value]),
          (error) => trace.push(['nested-rejected', error])
        )
      }
      return queue
    },
    settings: () => {
      trace.push(['settings'])
      return { language: 'en' }
    },
    defaultDownloadDir: () => {
      trace.push(['directory'])
      return '/default'
    },
    instagram: () => {
      trace.push(['instagram'])
      return inspector
    },
    now: () => 1000,
    socialProfiles: () => {
      trace.push(['socialProfiles'])
      return watch('manager', {
        mapAndWait: async () => {
          trace.push(['map'])
          return { categories: { posts: { state: 'complete', items: [] } } }
        }
      })
    }
  })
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
    '@vidbee/downloader-core/instagram-profile': { instagramInspectionId: () => 'inspection' },
    '@vidbee/downloader-core/instagram-url': {
      normalizeInstagramProfileUrl: () => ({ username: 'owner' })
    },
    '@vidbee/downloader-core/mapped-profile-source': { isMappedProfilePostUrl: () => true },
    '@vidbee/downloader-core-legacy/instagram-profile': {
      enqueueInstagramProfileDownload: async () => {
        trace.push(['instagram-enqueue'])
        return watch('provider', {
          tasks: watch('tasks', [
            first === undefined || first === null
              ? first
              : watch('first-task', { downloadId: first }),
            { downloadId: 'valid' }
          ])
        })
      }
    },
    '@vidbee/downloader-core-legacy/social-media-service': {
      downloadSocialMedia: async () => {
        trace.push(['social-enqueue'])
        return watch('provider', { ids: watch('ids', [first, 'valid']) })
      }
    }
  })
  module = load(profileFile)
  const subscription = watch(
    'subscription',
    rule({ platform, categories: ['posts'], downloadDirectory: ' ', profileOwner: 'owner' })
  )
  const item = watch('item', { id: 'posts:post', url: 'post', title: 'Title', thumbnail: '' })
  const context = watch('context', { subscription, item, trigger: 'manual' })
  return { module, deps, subscription, context, trace, sentinel }
}
