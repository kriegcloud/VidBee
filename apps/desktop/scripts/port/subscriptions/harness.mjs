import assert from 'node:assert/strict'
import { sourceLoader } from '../../../../../scripts/desktop-foundation/source-harness.mjs'

export { sourceLoader }
export const main = 'apps/desktop/src/main/'
export const renderer = 'apps/desktop/src/renderer/src/'
export const serviceFile = `${main}ipc/services/subscription-service.ts`
export const hostFile = `${main}lib/subscriptions-host.ts`
export const storeFile = `${renderer}store/subscriptions.ts`
export const profileFile = `${main}lib/profile-subscriptions.ts`
export const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
export const turns = async (n = 40) => {
  for (let i = 0; i < n; i++) {
    await Promise.resolve()
  }
}
// Ordered entries keep own undefined, -0, NaN and property order in JSON artifacts.
let nativeErrorObserver
export async function observingNativeErrors(observer, body) {
  const previous = nativeErrorObserver
  nativeErrorObserver = observer
  try {
    return await body()
  } finally {
    nativeErrorObserver = previous
  }
}
export function retained(value) {
  if (value === undefined) {
    return ['undefined']
  }
  if (typeof value === 'number') {
    return ['number', Object.is(value, -0) ? '-0' : String(value)]
  }
  if (typeof value === 'bigint') {
    return ['bigint', String(value)]
  }
  if (value instanceof Error) {
    nativeErrorObserver?.(value)
    return [
      'error',
      value.name,
      value.message,
      Object.entries(value).map(([k, v]) => [k, retained(v)])
    ]
  }
  if (Array.isArray(value)) {
    return ['array', value.map(retained)]
  }
  if (value !== null && typeof value === 'object') {
    return ['object', Object.entries(value).map(([k, v]) => [k, retained(v)])]
  }
  return value
}
export const rule = (patch = {}) => ({
  id: 'sub',
  title: 'Fixture',
  sourceUrl: 'https://fixture.invalid/page',
  feedUrl: 'https://fixture.invalid/feed',
  platform: 'custom',
  keywords: [],
  tags: [],
  onlyDownloadLatest: false,
  autoDownload: true,
  enabled: true,
  status: 'idle',
  createdAt: 10,
  updatedAt: 11,
  sourceKind: 'feed',
  categories: [],
  items: [
    {
      id: 'item',
      url: 'https://fixture.invalid/item',
      title: 'Item',
      publishedAt: -0,
      addedToQueue: true,
      thumbnail: '',
      taskId: 'task'
    }
  ],
  ...patch
})
export function transformer(mutation) {
  return (source, file) => {
    if (mutation && file === mutation.file) {
      assert(source.includes(mutation.from), `Mutation adapter missing: ${mutation.id}`)
      mutation.applied = true
      return source.replace(mutation.from, mutation.to)
    }
    return source
  }
}
export function desktopHost(mutation, options = {}) {
  const trace = [],
    gate = deferred(),
    hydration = deferred(),
    listeners = []
  let captured,
    serial = 0
  const api = options.api ?? {
    list: async () => ({ items: [rule()] }),
    get: async () => rule(),
    remove: async () => trace.push(['remove']),
    start: () => gate.promise,
    stop: async () => trace.push(['stop']),
    noteTaskRemoved: (id) => trace.push(['note', id])
  }
  const queue = {
    hasTask: (_id) => true,
    on: (event, fn) => {
      listeners.push(fn)
      trace.push(['on', event])
      return () => trace.push(['off', listeners.indexOf(fn)])
    },
    get: (id) => ({ id, status: id === 'done' ? 'completed' : 'queued' }),
    list: (input) => {
      trace.push(['page', input])
      return { tasks: [], nextCursor: null }
    },
    cancel: async (id) => trace.push(['cancel', id]),
    add: async (input) => {
      trace.push(['admitted', input])
      return { id: 'task' }
    },
    ...options.queue
  }
  const settings = {
    downloadPath: '/fixture/downloads',
    subtitleLanguages: ['fr'],
    language: 'en',
    ...options.settings
  }
  const load = sourceLoader({
    $transform: transformer(mutation),
    '@vidbee/db/legacy/subscriptions': {
      applySubscriptionsMigrations: () => trace.push(['migrate'])
    },
    '@vidbee/subscriptions-core-legacy': {
      createSqliteSubscriptionsStore: () => ({}),
      createSqliteMetaStore: () => ({}),
      RssParserFeedFetcher: class {},
      SubscriptionsApi: new Proxy(class {}, {
        construct: (_target, [input]) => {
          captured = input
          return api
        }
      })
    },
    '../settings.compatibility': {
      settingsManager: {
        getAll: () => {
          trace.push(['settings'])
          if (options.settingsFailure) {
            throw options.settingsFailure
          }
          return { ...settings }
        }
      }
    },
    '../utils/logger': {
      scopedLoggers: {
        engine: {
          info: (...v) => {
            options.onLog?.('info', v)
            return trace.push(['info', ...v])
          },
          warn: (...v) => {
            options.onLog?.('warn', v)
            return trace.push(['warn', ...v])
          },
          error: (...v) => {
            options.onLog?.('error', v)
            return trace.push(['error', ...v])
          }
        }
      }
    },
    './command-utils': { toSharedSettings: (x) => x },
    './database': {
      getDatabaseConnection: () => ({
        db: {},
        sqlite: { prepare: () => ({ all: () => [] }), exec: () => {} }
      })
    },
    './download-metadata': {
      hydrateDownloadMetadata: (item) => {
        trace.push(['hydrate', item])
        return hydration.promise
      }
    },
    './history-manager': { historyManager: { hasHistoryForUrl: () => false } },
    './profile-subscriptions': {
      createDesktopProfileFetcher: () => ({}),
      enqueueProfileSubscriptionItem: async (...args) => {
        trace.push(['profile-enqueue', ...args.slice(1)])
        return 'profile-task'
      }
    },
    './social-profile-manager': { getSocialProfileManager: () => ({}) },
    './task-queue-host': {
      getDesktopTaskQueue: () => queue,
      getDesktopInstagramProfileInspector: () => ({})
    },
    './subscription-enqueue': {
      buildDesktopSubscriptionTaskInput: (input) => {
        trace.push(['builder', input])
        return { task: input, downloadDirectory: '/fixture/output' }
      }
    },
    'node:fs': {
      mkdirSync: (...args) => {
        trace.push(['mkdir', ...args])
        if (options.mkdirFailure) {
          throw new Error('mkdir')
        }
      }
    },
    'node:crypto': { randomUUID: () => `uuid-${++serial}` }
  })
  const host = load(hostFile)
  return {
    host,
    api,
    queue,
    trace,
    gate,
    hydration,
    listeners,
    settings,
    get captured() {
      return captured
    }
  }
}
export function invokeHarness(mutation, options = {}) {
  const trace = [],
    handlers = {},
    errors = [],
    original = Object.assign(new Error('original'), { code: 'ORIGINAL' }),
    pending = deferred()
  const host = desktopHost(mutation)
  const api = {
    resolve: (input) => {
      trace.push(['resolve', input])
      return { sourceUrl: 'source', feedUrl: 'feed', platform: 'custom', sourceKind: 'feed' }
    },
    add: async (input) => {
      trace.push(['add', input])
      if (options.error) {
        throw options.error
      }
      return rule(input)
    },
    update: async (input) => {
      trace.push(['update', input])
      if (options.error) {
        throw options.error
      }
      return rule(input)
    },
    get: async (input) => {
      trace.push(['get', input])
      if (options.error) {
        throw options.error
      }
      return rule({ sourceKind: options.kind ?? 'feed' })
    },
    refresh: (input) => {
      trace.push(['refresh', input])
      return pending.promise
    },
    refreshAll: (input) => {
      trace.push(['refreshAll', input])
      return pending.promise
    },
    itemsQueue: async (input) => {
      trace.push(['itemsQueue', input])
      if (options.error) {
        throw options.error
      }
      return { queued: options.queued ?? true, taskId: 'task' }
    }
  }
  let load
  load = sourceLoader({
    $transform: transformer(mutation),
    $console: { error: (...args) => errors.push(args) },
    electron: {
      ipcMain: {
        handle: (name, fn) => {
          handlers[name] = fn
        }
      }
    },
    '../../../shared/types': { DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE: '%(title)s' },
    '../../download-engine/args-builder': {
      sanitizeFilenameTemplate: (value) => {
        trace.push(['sanitize', value])
        return `safe:${value}`
      }
    },
    '../../lib/subscriptions-host': {
      getDesktopSubscriptions: () => {
        options.onAcquire?.()
        return api
      },
      listDesktopSubscriptionsSnapshot: async () => {
        trace.push(['list'])
        if (options.error) {
          throw options.error
        }
        return [host.host.projectSubscriptionForRenderer(rule())]
      },
      projectSubscriptionForRenderer: host.host.projectSubscriptionForRenderer,
      removeDesktopSubscription: async (id) => {
        trace.push(['remove', id])
        if (options.error) {
          throw options.error
        }
      }
    },
    '../../settings.compatibility': {
      settingsManager: {
        getAll: () => {
          trace.push(['settings'])
          if (options.settingsFailure) {
            throw original
          }
          return { downloadPath: '/fixture/downloads', subscriptionOnlyLatestDefault: false }
        }
      }
    },
    $require: (id) =>
      id === 'electron-ipc-decorator'
        ? load('node_modules/electron-ipc-decorator/dist/index.js')
        : undefined
  })
  // Use the installed decorator/registrar, with Electron as the injected edge.
  const Service = load(serviceFile).SubscriptionService
  const instance = new Service()
  return { instance, handlers, api, trace, errors, original, pending }
}
export async function clock(call, release) {
  const trace = []
  let done = false,
    turn = 0
  let promise
  try {
    promise = call()
    trace.push(['returned', typeof promise?.then])
  } catch (error) {
    return { trace: [['sync-throw', retained(error)]], error }
  }
  const observed = Promise.resolve(promise).then(
    (value) => {
      done = true
      trace.push(['fulfilled', turn, retained(value)])
      return { value }
    },
    (error) => {
      done = true
      trace.push(['rejected', turn, retained(error)])
      return { error }
    }
  )
  for (; turn < 128 && !done; turn++) {
    if (turn === 16) {
      release?.()
    }
    await Promise.resolve()
  }
  assert(done, 'Operation did not settle in clock window')
  const result = await observed
  return { trace, ...result }
}
