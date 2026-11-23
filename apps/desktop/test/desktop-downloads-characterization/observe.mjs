import assert from 'node:assert/strict'
import { root, sourceLoader } from '../../../../scripts/desktop-foundation/source-harness.mjs'
import { boundaryCases } from './boundaries.mjs'
import {
  recordConsumerError,
  recordLoggerOverrides,
  recordRejectionError,
  rememberOriginalError
} from './fix1-errors.mjs'
import { lifetimeCases } from './lifetimes.mjs'
import { resourceCases } from './resources.mjs'
import { viewCases } from './views.mjs'

const repositoryRoot = root.replace(/\/$/, '')
const main = 'apps/desktop/src/main/'
const lib = `${main}lib/`
const quiet = { info() {}, warn() {}, error() {}, debug() {} }
export const deferred = () => {
  let resolve, reject
  const promise = new Promise((a, b) => {
    resolve = a
    reject = b
  })
  return { promise, resolve, reject }
}
const turns = async (n = 24) => {
  for (let i = 0; i < n; i++) {
    await Promise.resolve()
  }
}
// A tagged tree keeps presence, key order and non-JSON numbers independently of JSON.stringify.
export function observed(value) {
  if (value === undefined) {
    return ['undefined']
  }
  if (typeof value === 'bigint') {
    return ['bigint', value.toString()]
  }
  if (value === null) {
    return ['null']
  }
  if (typeof value === 'number') {
    return ['number', Object.is(value, -0) ? '-0' : String(value)]
  }
  if (value instanceof Error) {
    return ['error', value.name, value.message, observed(value.code)]
  }
  if (Array.isArray(value)) {
    return ['array', ...value.map(observed)]
  }
  if (typeof value === 'object') {
    return ['object', ...Object.keys(value).map((k) => [k, observed(value[k])])]
  }
  return [
    typeof value,
    typeof value === 'string' ? value.split(repositoryRoot).join('<repo>') : value
  ]
}
function loader(overrides, mutation) {
  return sourceLoader({
    ...recordLoggerOverrides(overrides),
    $transform: (text, file) => (mutation?.file === file ? mutation.apply(text) : text)
  })
}
export function facade(mutation, config = {}) {
  const trace = [],
    listeners = {},
    tasks = config.tasks ?? [],
    startup = deferred(),
    expansion = deferred(),
    hydration = deferred(),
    admission = deferred()
  let uuid = 0
  const settings = {
    downloadPath: '/fixture/downloads',
    browserForCookies: 'none',
    cookiesPath: 'old',
    proxy: 'old',
    sequentialFilenames: false,
    ...config.settings
  }
  const queue = config.queue ?? {
    on: (name, fn) => {
      listeners[name] ??= []
      listeners[name].push(fn)
    },
    get: (id) => tasks.find((t) => t.id === id),
    rename: (...args) => {
      trace.push(['rename', ...args])
      return Promise.resolve()
    },
    findDuplicateDownload: () => undefined,
    list: () => ({ tasks, nextCursor: null }),
    stats: () => ({ running: 2, queued: 3 }),
    add: (input) => {
      trace.push(['add', input])
      if (config.failAdd && trace.filter((row) => row[0] === 'add').length === 2) {
        return Promise.reject(rememberOriginalError(new Error('second admission failed')))
      }
      if (config.admissions) {
        return config.admissions[trace.filter((row) => row[0] === 'add').length - 1].promise
      }
      return config.immediateAdd ? Promise.resolve({ id: input.id ?? 'new' }) : admission.promise
    },
    cancel: (...args) => {
      trace.push(['cancel', ...args])
      return Promise.resolve()
    },
    pause: (...args) => {
      trace.push(['pause', ...args])
      return config.control ?? Promise.resolve()
    },
    resume: (...args) => {
      trace.push(['resume', ...args])
      return config.control ?? Promise.resolve()
    },
    retryManual: (...args) => {
      trace.push(['retry', ...args])
      return Promise.resolve()
    },
    getTaskLog: () => Promise.resolve('')
  }
  const profile = config.profileApi ?? {
    get: (...args) => {
      trace.push(['profile.get', ...args])
      return config.profile ?? 'profile'
    },
    list: () => [],
    command: (input) => input,
    enqueue: () => Promise.resolve('enqueued'),
    cancel: () => true,
    inspect: () => Promise.resolve('inspection')
  }
  const log = Object.fromEntries(
    Object.keys(quiet).map((k) => [k, (...args) => trace.push(['log', k, ...args])])
  )
  const host = {
    getDesktopTaskQueue: () => queue,
    startDesktopTaskQueue: () => {
      trace.push(['startup'])
      return config.ready ? Promise.resolve() : startup.promise
    },
    applyDesktopQueueConcurrency: () => trace.push(['caps']),
    getDesktopFanslyProfiles: () => profile,
    getDesktopOnlyFansProfiles: () => profile,
    getDesktopInstagramProfileInspector: () => profile,
    resolveDesktopDownloadDir: () => '/fixture/downloads',
    sourceAdmission: {}
  }
  const load = loader(
    {
      $Date: config.Date ?? Date,
      'node:crypto': { randomUUID: () => String(++uuid) },
      'node:fs': {
        mkdirSync: (...a) => trace.push(['mkdir', ...a]),
        readdirSync: () => ['2.old', '10.old']
      },
      '../settings.compatibility': { settingsManager: { getAll: () => ({ ...settings }) } },
      '../utils/logger': { scopedLoggers: { download: log } },
      './task-queue-host': host,
      './download-metadata': {
        hydrateDownloadMetadata: (input) => {
          trace.push(['hydrate', input])
          return config.ready ? Promise.resolve(input) : hydration.promise
        }
      },
      './path-resolver': {
        applyAutoVideoDownloadPath: (input) => {
          trace.push(['path', input])
          return input
        }
      },
      './command-utils': { toSharedSettings: (x) => x },
      './projection': config.projection ?? {
        projectTaskForRenderer: (t) => ({ id: t.id, createdAt: t.createdAt }),
        projectProgressForRenderer: () => null
      },
      './cancelled-download-parts': {},
      './gallery-dl-manager': {},
      './social-session-manager': {
        socialSessionManager: { open: () => Promise.resolve('login'), assertAvailable: () => {} }
      },
      './social-profile-manager': { getSocialProfileManager: () => profile },
      './yt-dlp-info': {
        fetchVideoInfo: () => Promise.resolve('video'),
        fetchVideoInfoWithCommand: () => Promise.resolve('command'),
        fetchPlaylistInfo: () =>
          Promise.resolve(config.playlist ?? { id: 'p', title: 'P', entryCount: 0, entries: [] })
      },
      '@vidbee/downloader-core-legacy': {
        expandTikTokShortLink: (url) => {
          trace.push(['expand', url])
          return config.ready ? Promise.resolve(url) : expansion.promise
        },
        enqueueInstagramProfileDownload: () => Promise.resolve('instagram')
      },
      '@vidbee/task-queue-legacy': {
        downloadIdentity: (i) => i.url,
        isLibraryTaskKind: (k) => ['video', 'audio', 'social-media'].includes(k),
        PRIORITY_USER: 1
      },
      '@vidbee/downloader-core': {
        resolveDownloadTaskKind: (_url, type) => type,
        shouldUseGalleryDl: () => false,
        planPlaylistDownloadOrder: (x) => x,
        playlistEntryGroupKey: (_e, g) => g
      },
      '@vidbee/downloader-core/social-media': {
        resolveSocialSource: (url) => (url.includes('social') ? { platform: 'x' } : null)
      },
      '@vidbee/downloader-core/mapped-profile-source': { isMappedProfilePostUrl: () => true },
      '@vidbee/downloader-core-legacy/fansly-profile': {
        FanslyCommandSchema: config.fanslySchema ?? { parse: (x) => x }
      },
      '@vidbee/downloader-core-legacy/social-media': {
        SocialMediaOptionsSchema: config.socialSchema ?? { parse: (x) => x }
      },
      '@vidbee/downloader-core-legacy/social-media-service': {
        downloadSocialMedia: async (_queue, request, batch) => {
          trace.push(['social', request, batch])
          return { ids: ['one', 'two'] }
        },
        previewSocialMedia: async () => ({ source: 'fixture' })
      },
      '../../compatibility/shared/utils/pending-download': {
        buildPendingDownloadItem: (id, options) => ({ id, ...options })
      },
      '../../compatibility/shared/live-log': { appendCappedLog: (a, b) => a + b }
    },
    mutation
  )
  const engine = load(`${lib}download-facade.ts`).downloadEngine
  for (const name of ['queued', 'cancelled', 'removed', 'error']) {
    engine.on(`download-${name}`, (...args) => trace.push(['event', name, ...args]))
  }
  return { engine, trace, queue, tasks, startup, expansion, hydration, admission, load, listeners }
}
const options = { url: 'https://fixture.invalid/video', type: 'video', title: 'Fixture' }
export const cases = {
  async 'C-start-races/identity-cleanup'(mutation) {
    const admissions = [deferred(), deferred(), deferred()],
      h = facade(mutation, { ready: true, admissions })
    h.engine.startDownload('a', options)
    await turns()
    await h.engine.cancelDownload('a')
    h.engine.startDownload('a', options)
    await turns()
    admissions[0].resolve({ id: 'a' })
    await turns()
    h.trace.push(['third-start', h.engine.startDownload('a', options)])
    admissions[1].resolve({ id: 'a' })
    admissions[2].resolve({ id: 'a' })
    await turns()
    return h.trace
  },
  async 'C-profiles/selection-and-partial-enqueue'(mutation) {
    const out = []
    for (const platform of ['x', 'instagram']) {
      for (const ids of [['b', 'a', 'b'], ['missing']]) {
        const profile = {
          platform,
          owner: 'fixture',
          categories: {
            posts: {
              items: [
                { id: 'a', url: 'https://fixture.invalid/a', title: 'A', videos: 1 },
                { id: 'b', url: 'https://fixture.invalid/b', title: 'B', videos: 1 }
              ]
            }
          }
        }
        const h = facade(mutation, { profile, ready: true, immediateAdd: true, failAdd: true })
        try {
          out.push({
            platform,
            ids,
            result: await h.engine.downloadSocialProfileItems(
              'profile',
              'posts',
              ids,
              '/fixture/output'
            ),
            trace: h.trace
          })
        } catch (error) {
          recordConsumerError(error)
          out.push({ platform, ids, error, trace: h.trace })
        }
      }
    }
    return out
  },
  async 'C-start-races/startup-cancel'(mutation) {
    const h = facade(mutation)
    const result = h.engine.startDownload('a', options)
    h.trace.push(['returned', result])
    const cancel = h.engine.cancelDownload('a')
    h.trace.push(['cancel-returned'])
    h.startup.resolve()
    await cancel
    await turns()
    return h.trace
  },
  async 'C-start-races/expansion-cancel'(mutation) {
    const h = facade(mutation)
    h.engine.startDownload('a', options)
    h.startup.resolve()
    await turns()
    await h.engine.cancelDownload('a')
    h.expansion.resolve(options.url)
    await turns()
    return h.trace
  },
  async 'C-start-races/hydration-cancel'(mutation) {
    const h = facade(mutation)
    h.engine.startDownload('a', options)
    h.startup.resolve()
    await turns()
    h.expansion.resolve(options.url)
    await turns()
    await h.engine.cancelDownload('a')
    h.hydration.resolve(options)
    await turns()
    return h.trace
  },
  async 'C-start-races/alternate-id'(mutation) {
    const h = facade(mutation, { ready: true })
    h.engine.startDownload('a', options)
    await turns()
    await h.engine.cancelDownload('a')
    h.admission.resolve({ id: 'other' })
    await turns()
    return h.trace
  },
  async 'C-start-races/same-id'(mutation) {
    const h = facade(mutation, { ready: true })
    h.engine.startDownload('a', options)
    await turns()
    await h.engine.cancelDownload('a')
    h.admission.resolve({ id: 'a' })
    await turns()
    return h.trace
  },
  async 'C-start-races/queued-reentry'(mutation) {
    const h = facade(mutation)
    let entered = false
    h.engine.on('download-queued', () => {
      if (!entered) {
        entered = true
        h.trace.push(['reentry', h.engine.startDownload('a', options)])
      }
    })
    h.trace.push(['outer', h.engine.startDownload('a', options)])
    await h.engine.cancelDownload('a')
    h.startup.resolve()
    await turns()
    h.expansion.resolve(options.url)
    h.hydration.resolve(options)
    h.admission.resolve({ id: 'a' })
    await turns()
    return h.trace
  },
  async 'C-facade-turns/control-acknowledgements'(mutation) {
    const control = deferred(),
      h = facade(mutation, { tasks: [{ id: 'a' }], control: control.promise })
    h.trace.push(
      ['pause-result', h.engine.pauseDownload('a')],
      ['resume-result', h.engine.resumeDownload('a')],
      ['missing', h.engine.pauseDownload('missing')]
    )
    control.reject(rememberOriginalError(new Error('control failure')))
    await turns()
    return h.trace
  },
  async 'C-controls/retry-branches'(mutation) {
    const h = facade(mutation, {
      ready: true,
      immediateAdd: true,
      tasks: [
        {
          id: 'social',
          kind: 'social-media',
          status: 'completed',
          input: { url: 'social', options: { format: 'old', settings: { embed: true } } },
          groupKey: 'group'
        },
        {
          id: 'failed',
          kind: 'video',
          status: 'failed',
          input: { options: { format: 'old', settings: { embed: true, proxy: 'stale' } } }
        }
      ]
    })
    return {
      social: await h.engine.retryDownload('social'),
      failed: await h.engine.retryDownload('failed'),
      missing: await h.engine.retryDownload('missing'),
      trace: h.trace
    }
  },
  async 'C-controls/no-op-and-caps'(mutation) {
    const h = facade(mutation)
    for (const value of [undefined, 0, -1, Number.NaN, 1, 1.5]) {
      h.engine.updateMaxConcurrent(value)
    }
    return {
      empty: h.engine.updateDownloadInfo('a', {}),
      nonempty: h.engine.updateDownloadInfo('a', { title: 'new' }),
      status: h.engine.getQueueStatus(),
      trace: h.trace
    }
  },
  async 'C-metadata/payloads'(mutation) {
    const out = []
    for (const stdout of [
      'null',
      'false',
      '0',
      '"text"',
      '{"formats":[]}',
      'warning\n{"id":"v","duration":1e308,"formats":[{"tbr":1e308,"vcodec":null,"http_headers":{"X":"v"}}]}',
      'warning\n{bad\n{"id":"valid"}',
      'warning only'
    ]) {
      const trace = []
      const load = loader(
        {
          '@vidbee/downloader-core': { mapPlaylistInfo: (x, url) => ({ parsed: x, url }) },
          '@vidbee/downloader-core-legacy': { retryTransientYtDlpNetworkError: (fn) => fn() },
          '../settings.compatibility': {
            settingsManager: { getAll: () => ({ browserForCookies: 'none' }) }
          },
          '../utils/logger': { scopedLoggers: { download: quiet } },
          './browser-cookie-access': { probeConfiguredBrowserCookieAccess: () => null },
          './extension-cookies': { applyExtensionCookieSettings: async () => undefined },
          './command-utils': {
            buildVideoInfoArgs: () => ['video'],
            buildPlaylistInfoArgs: () => ['playlist'],
            formatYtDlpCommand: () => 'yt-dlp video'
          },
          './yt-dlp-metadata-command': {
            runYtDlpMetadataCommand: async (_bin, args) => {
              trace.push(args)
              return stdout
            }
          },
          './ytdlp-manager': { ytdlpManager: { getPath: () => '/fixture/yt-dlp' } }
        },
        mutation
      )
      const api = load(`${lib}yt-dlp-info.ts`),
        row = { stdout }
      for (const method of ['fetchVideoInfo', 'fetchVideoInfoWithCommand', 'fetchPlaylistInfo']) {
        try {
          row[method] = { value: await api[method](options.url) }
        } catch (error) {
          recordConsumerError(error)
          row[method] = { error }
        }
      }
      out.push({ ...row, trace })
    }
    return out
  },
  async 'C-metadata/pre-try-identity'(mutation) {
    const original = Object.assign(rememberOriginalError(new Error('settings failure')), {
      code: 'ESETTINGS'
    })
    const load = loader(
      {
        '@vidbee/downloader-core': {},
        '@vidbee/downloader-core-legacy': {},
        '../settings.compatibility': {
          settingsManager: {
            getAll: () => {
              throw original
            }
          }
        },
        '../utils/logger': { scopedLoggers: { download: quiet } },
        './browser-cookie-access': {},
        './extension-cookies': {},
        './command-utils': {},
        './yt-dlp-metadata-command': {},
        './ytdlp-manager': {}
      },
      mutation
    )
    try {
      await load(`${lib}yt-dlp-info.ts`).fetchVideoInfoWithCommand('u')
      return 'unexpected success'
    } catch (error) {
      recordConsumerError(error)
      assert.equal(error, original)
      return { error, identity: true }
    }
  },
  async 'C-history/partial-removal'(mutation) {
    const trace = [],
      original = Object.assign(rememberOriginalError(new Error('remove failed')), {
        code: 'EQUEUE'
      }),
      tasks = [
        { id: 'a', status: 'completed' },
        { id: 'b', status: 'failed' }
      ]
    const load = loader(
      {
        '@vidbee/task-queue-legacy': {},
        '../utils/logger': { scopedLoggers: { engine: quiet } },
        './projection': {},
        './database': {
          getDatabaseConnection: () => {
            trace.push(['legacy'])
            throw rememberOriginalError(new Error('legacy absent'))
          }
        },
        './task-queue-host': {
          getDesktopTaskQueue: () => ({
            get: (id) => {
              trace.push(['get', id])
              return tasks.find((t) => t.id === id)
            },
            removeFromHistory: async (id) => {
              trace.push(['remove', id])
              if (id === 'b') {
                throw original
              }
              tasks.splice(0, 1)
            }
          })
        },
        './transcript-host': {
          deleteTranscriptsForDownload: (id) => trace.push(['transcript', id])
        }
      },
      mutation
    )
    try {
      await load(`${lib}history-manager.ts`).historyManager.removeHistoryItems([
        ' a ',
        'a',
        '',
        'b'
      ])
      return 'unexpected success'
    } catch (error) {
      recordConsumerError(error)
      assert.equal(error, original)
      return { trace, remaining: tasks, error, identity: true }
    }
  },
  async 'C-history/detail-and-count'(mutation) {
    const trace = [],
      tasks = [
        { id: 'a', kind: 'video', status: 'completed', input: { url: 'u' }, createdAt: 1 },
        { id: 'b', kind: 'other', status: 'completed', input: { url: 'u' }, createdAt: 2 },
        { id: 'c', kind: 'audio', status: 'failed', input: { url: 'v' }, createdAt: 3 }
      ]
    const load = loader(
      {
        '@vidbee/task-queue-legacy': {
          isLibraryTaskKind: (k) => ['video', 'audio'].includes(k),
          isMediaTaskKind: (k) => k === 'video'
        },
        '../utils/logger': { scopedLoggers: { engine: quiet } },
        './projection': {
          projectTaskForRendererHistory: (t) => ({
            id: t.id,
            downloadedAt: t.createdAt,
            ownUndefined: undefined
          })
        },
        './database': {},
        './task-queue-host': {
          getDesktopTaskQueue: () => ({
            get: (id) => tasks.find((t) => t.id === id),
            list: (args) => ({
              tasks: tasks.filter((t) => !args.status || t.status === args.status),
              nextCursor: null
            }),
            getTaskLog: async (id) => {
              trace.push(['log', id])
              return id === 'a' ? 'tail' : ''
            }
          })
        },
        './transcript-host': {}
      },
      mutation
    )
    const h = load(`${lib}history-manager.ts`).historyManager
    return {
      list: h.getHistory(),
      count: h.getHistoryCount(),
      detail: await h.getHistoryById('b'),
      log: await h.getHistoryById('a'),
      missing: await h.getHistoryById('none'),
      url: h.hasHistoryForUrl(' u '),
      blank: h.hasHistoryForUrl(' '),
      trace
    }
  },
  async 'C-player/stale-attach'(mutation) {
    const trace = [],
      work = deferred()
    const load = loader(
      {
        'node:fs': { existsSync: () => true },
        electron: { app: { getPath: () => '/fixture/profile' } },
        '../../shared/utils/native-playable': { isNativelyPlayableAudio: () => false },
        '../utils/logger': {
          scopedLoggers: { player: { ...quiet, info: (...a) => trace.push(['log', ...a]) } }
        },
        './ffmpeg-manager': {
          ffmpegManager: {
            ensureInitialized: async () => trace.push(['ffmpeg']),
            getPath: () => '/ffmpeg'
          }
        },
        './playable-media': {
          preparePlayableMedia: (...a) => {
            trace.push(['prepare', ...a])
            return work.promise
          }
        }
      },
      mutation
    )
    const h = load(`${lib}player-host.ts`).getPlayerHost(),
      p = h.attach({ filePath: '/fixture/video.mkv' })
    await turns()
    await h.detach()
    await h.dispose()
    trace.push(['departed'])
    work.resolve({ playablePath: '/fixture/preview.mp4', mode: 'remux' })
    return {
      result: await p.catch((error) => {
        recordRejectionError(error)
        return assert.fail(`Detached preparation must still return its path: ${error.message}`)
      }),
      trace
    }
  },
  async 'C-images/FIFO'(mutation) {
    const load = loader({}, mutation),
      limit = load(`${lib}concurrency-limiter.ts`).createLimiter(4),
      trace = [],
      jobs = Array.from({ length: 6 }, () => deferred())
    const results = jobs.map((job, i) =>
      limit(() => {
        trace.push(['start', i])
        return job.promise
      }).then(
        (value) => trace.push(['done', i, value]),
        (error) => {
          recordRejectionError(error)
          return trace.push(['failed', i, error.message])
        }
      )
    )
    await turns()
    trace.push(['four-active'])
    jobs[1].reject(rememberOriginalError(new Error('one failed')))
    await turns()
    jobs[0].resolve('zero')
    await turns()
    for (let i = 2; i < 6; i++) {
      jobs[i].resolve(i)
    }
    await Promise.all(results)
    return trace
  }
}
Object.assign(cases, boundaryCases, viewCases, lifetimeCases, resourceCases)
export async function runCase(name, mutation) {
  return observed(await cases[name](mutation))
}
