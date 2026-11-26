import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { resolveDownloadTaskKind, shouldUseGalleryDl } from '@vidbee/downloader-core'
import { isMappedProfilePostUrl } from '@vidbee/downloader-core/mapped-profile-source'
import {
  planPlaylistDownloadOrder,
  playlistEntryGroupKey
} from '@vidbee/downloader-core/playlist-plan'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { SocialMediaOptionsSchema } from '@vidbee/downloader-core-legacy/social-media'
import { isLibraryTaskKind } from '@vidbee/task-queue/types'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import { transform } from 'esbuild'
import { toSharedSettings } from '../src/main/download-engine/args-builder.ts'
import { DesktopMetadata } from '../src/main/lib/DesktopMetadata.service.ts'
import { layer } from '../src/main/lib/Downloads.layer.ts'
import { Downloads } from '../src/main/lib/Downloads.service.ts'
import * as Control from '../src/main/lib/DownloadsControl.driver.ts'
import { DownloadsFacadeHost } from '../src/main/lib/DownloadsFacadeHost.service.ts'

const source = execFileSync(
  'git',
  ['show', 'f28d553c:apps/desktop/src/main/lib/download-facade.ts'],
  { encoding: 'utf8' }
)
const code = (await transform(source, { loader: 'ts', format: 'cjs' })).code
const currentFacadeCode = (
  await transform(
    readFileSync(new URL('../src/main/lib/download-facade.ts', import.meta.url), 'utf8'),
    { loader: 'ts', format: 'cjs' }
  )
).code
const original = Object.assign(new Error('original primitive failure'), { code: 'EIO' })
const task = (id, status, kind, createdAt) => ({ id, status, kind, createdAt })
const pages = [
  [task('old', 'running', 'video', 1), task('hidden', 'running', 'transcription', 50)],
  [
    task('new', 'queued', 'audio', 9),
    task('paused', 'paused', 'subtitles', 9),
    task('terminal', 'completed', 'video', 100),
    task('retry', 'retry-scheduled', 'social-media', 3),
    task('processing', 'processing', 'conversion', 5),
    task('failed', 'failed', 'audio', 20),
    task('cancelled', 'cancelled', 'video', 20),
    task('model', 'queued', 'model-download', 30)
  ]
]
const fixture = (scenario) => {
  const trace = []
  const projected = []
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const primitive = {
    queueStats: () => {
      trace.push(['stats'])
      fail('stats-failure')
      return { running: 7, queued: 11, completed: 99 }
    },
    queueList: (options) => {
      trace.push(['list', options])
      fail('list-failure')
      if (scenario === 'empty') {
        return { tasks: [], nextCursor: null }
      }
      return options.cursor === null
        ? { tasks: pages[0], nextCursor: 'second' }
        : { tasks: pages[1], nextCursor: null }
    },
    projectActive: (value) => {
      trace.push(['project', value.id])
      fail('projection-failure')
      const item = { id: value.id, createdAt: value.createdAt, retained: {} }
      projected.push(item)
      return item
    },
    applyConcurrency: () => {
      trace.push(['caps'])
      fail('caps-failure')
    },
    debug: (...args) => {
      trace.push(['debug', ...args])
      fail('debug-failure')
    }
  }
  return { trace, primitive, projected }
}
const loadBase = (f, compiled = code) => {
  const imports = {
    './DownloadsControl.driver': Control,
    'node:events': { EventEmitter },
    'node:crypto': { randomUUID: f.primitive.uuid },
    'node:path': path,
    'node:fs': { mkdirSync: f.primitive.mkdir },
    '@vidbee/downloader-core': {
      planPlaylistDownloadOrder,
      playlistEntryGroupKey,
      resolveDownloadTaskKind,
      shouldUseGalleryDl
    },
    '@vidbee/downloader-core/mapped-profile-source': { isMappedProfilePostUrl },
    '@vidbee/downloader-core/social-media': { resolveSocialSource },
    '@vidbee/downloader-core-legacy/social-media': { SocialMediaOptionsSchema },
    './yt-dlp-info': { fetchPlaylistInfo: f.fetch },
    './social-profile-manager': {
      getSocialProfileManager: () => (f.acquireSocial ? f.acquireSocial() : f.social)
    },
    './social-session-manager': { socialSessionManager: f.session },
    '@vidbee/downloader-core-legacy': {
      expandTikTokShortLink: f.primitive.resolveUrl,
      enqueueInstagramProfileDownload: f.enqueueInstagram
    },
    '@vidbee/downloader-core-legacy/social-media-service': { downloadSocialMedia: f.enqueueSocial },
    '../utils/logger': {
      scopedLoggers: {
        download: { debug: f.primitive.debug, error: f.primitive.error, warn: f.primitive.warn }
      }
    },
    './task-queue-host': {
      getDesktopTaskQueue: () =>
        f.acquireQueue
          ? f.acquireQueue()
          : (f.queue ?? {
              stats: f.primitive.queueStats,
              list: f.primitive.queueList,
              on: f.on,
              get: f.primitive.getTask,
              add: f.primitive.addTask,
              retryManual: f.primitive.retryTask,
              pause: f.primitive.pauseTask,
              resume: f.primitive.resumeTask
            }),
      startDesktopTaskQueue: f.primitive.startQueue,
      getDesktopFanslyProfiles: () => f.fansly,
      getDesktopOnlyFansProfiles: () => f.onlyfans,
      getDesktopInstagramProfileInspector: () => f.instagram,
      resolveDesktopDownloadDir: f.directory,
      applyDesktopQueueConcurrency: f.primitive.applyConcurrency
    },
    './projection': { projectTaskForRenderer: f.primitive.projectActive },
    '../settings.compatibility': {
      settingsManager: { getAll: f.primitive.readSettings ?? f.primitive.readRuntimeSettings }
    },
    './command-utils': { toSharedSettings: f.convertSettings ?? ((value) => value) },
    '@vidbee/task-queue-legacy': { isLibraryTaskKind, PRIORITY_USER: 0 }
  }
  const module = { exports: {} }
  new Function('module', 'exports', 'require', 'Date', 'Math', compiled)(
    module,
    module.exports,
    (id) => {
      if (Object.hasOwn(imports, id)) {
        return imports[id]
      }
      // These dependencies belong to other facade methods. Any accidental call fails.
      return new Proxy(
        {},
        {
          get: (_target, field) => () => {
            throw new Error(`Unexpected base primitive ${id}.${String(field)}`)
          }
        }
      )
    },
    { now: f.primitive.now },
    { random: f.primitive.random, max: Math.max, min: Math.min }
  )
  return module.exports.downloadEngine
}
const run = (strict, method, scenario, args) => {
  const f = fixture(scenario)
  const engine =
    strict === true ? undefined : loadBase(f, strict === 'compatibility' ? currentFacadeCode : code)
  const program = Effect.flatMap(Downloads, (service) => {
    if (method === 'getActiveDownloads') {
      return service.getActiveDownloads
    }
    if (method === 'getQueueStatus') {
      return service.getQueueStatus
    }
    if (method === 'flushDownloadSession') {
      return service.flushSession
    }
    if (method === 'updateMaxConcurrent') {
      return service.updateMaxConcurrent(...args)
    }
    return service.updateDownloadInfo(...args)
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation facade provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {})
  )
  const operation =
    strict === true
      ? program
      : Effect.try({
          try: () => engine[method](...args),
          catch: (error) => ({ original: error })
        })
  const { value, failure } = Effect.runSync(
    operation.pipe(
      Effect.match({
        onSuccess: (value) => ({ value, failure: undefined }),
        onFailure: (error) => {
          assert.equal(error.original, original, 'original primitive error identity')
          return { value: undefined, failure: error.original }
        }
      })
    )
  )
  if (method === 'getActiveDownloads' && failure === undefined) {
    for (const item of value) {
      assert.ok(f.projected.includes(item), 'projection identity retained')
    }
  }
  return { value, failure, trace: f.trace }
}
for (const [method, scenarios, argumentsList] of [
  ['getActiveDownloads', ['normal', 'empty', 'list-failure', 'projection-failure'], [[]]],
  ['getQueueStatus', ['normal', 'stats-failure'], [[]]],
  ['flushDownloadSession', ['normal'], [[]]],
  [
    'updateMaxConcurrent',
    ['normal', 'caps-failure'],
    [[1], [0], [-1], [Number.NaN], [Number.POSITIVE_INFINITY], ['2'], [undefined]]
  ],
  [
    'updateDownloadInfo',
    ['normal', 'debug-failure'],
    [
      ['id', {}],
      ['id', { title: 'new', extra: undefined }]
    ]
  ]
]) {
  for (const scenario of scenarios) {
    for (const args of argumentsList) {
      test(`native facade ${method} ${scenario} ${String(args)} equals live f28d553c`, () => {
        assert.deepEqual(run(true, method, scenario, args), run(false, method, scenario, args))
        assert.deepEqual(
          run('compatibility', method, scenario, args),
          run(false, method, scenario, args)
        )
      })
    }
  }
}

const retryFixture = (scenario, previous) => {
  const trace = []
  const settings = {
    browserForCookies: 'chrome',
    cookiesPath: '/current',
    proxy: 'current',
    changed: true
  }
  const currentTask = {
    id: 'retry',
    kind: scenario.startsWith('social-') ? 'social-media' : 'video',
    status: scenario.startsWith('social-')
      ? 'completed'
      : scenario === 'cancelled'
        ? 'cancelled'
        : scenario === 'ineligible'
          ? 'running'
          : 'failed',
    groupKey: 'group',
    input: {
      url: 'https://fixture.invalid',
      kind: 'video',
      title: 'retained',
      options: { format: 'retained', customDownloadPath: '/retained', settings: previous }
    }
  }
  Object.defineProperty(currentTask.input.options, 'settings', {
    enumerable: true,
    get: () => {
      trace.push(['saved-settings'])
      if (scenario === 'saved-settings-failure') {
        throw original
      }
      return previous
    }
  })
  const on = (name) => {
    trace.push(['on', name])
  }
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const primitive = {
    restoreActiveDownloads: () => {
      for (const name of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(name)
      }
    },
    startQueue: () => {
      trace.push(['start'])
      return scenario === 'start-failure' ? Promise.reject(original) : Promise.resolve()
    },
    getTask: (id) => {
      trace.push(['get', id])
      fail('get-failure')
      return scenario === 'missing' ? undefined : currentTask
    },
    readRuntimeSettings: () => {
      trace.push(['settings'])
      fail('settings-failure')
      return settings
    },
    addTask: (request) => {
      trace.push(['add', request])
      return scenario === 'social-add-failure'
        ? Promise.reject(original)
        : Promise.resolve({ id: 'new' })
    },
    retryTask: (id, options) => {
      trace.push(['retry', id, options])
      return scenario === 'retry-failure' ? Promise.reject(original) : Promise.resolve()
    }
  }
  return { trace, on, primitive }
}
const runRetry = async (strict, scenario, previous) => {
  const f = retryFixture(scenario, previous)
  const engine = strict ? undefined : loadBase(f)
  const program = Effect.flatMap(Downloads, (service) => service.retryDownload('retry')).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation retry provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {})
  )
  const running = strict
    ? Effect.runPromise(
        program.pipe(
          Effect.match({
            onSuccess: (value) => ({ value }),
            onFailure: (error) => {
              assert.equal(error.original, original)
              return { error: error.original }
            }
          })
        )
      )
    : engine.retryDownload('retry').then(
        (value) => ({ value }),
        (error) => {
          assert.equal(error, original)
          return { error }
        }
      )
  const prefix = [...f.trace]
  const result = await running
  return { prefix, result, trace: f.trace }
}
for (const scenario of [
  'normal',
  'cancelled',
  'ineligible',
  'missing',
  'social-completed',
  'social-add-failure',
  'start-failure',
  'get-failure',
  'settings-failure',
  'saved-settings-failure',
  'retry-failure'
]) {
  for (const previous of [
    { cookiesPath: '/stale', keep: 7 },
    undefined,
    null,
    'abc',
    '',
    '😀',
    ['one'],
    JSON.parse('{"__proto__":{"retain":true},"keep":7}'),
    { [Symbol.for('retained-setting')]: 3 },
    Object.defineProperty({}, 'keep', {
      enumerable: true,
      get: () => {
        throw original
      }
    })
  ]) {
    test(`native facade retry ${scenario} previous ${String(previous)} equals live f28d553c`, async () => {
      assert.deepEqual(
        await runRetry(true, scenario, previous),
        await runRetry(false, scenario, previous)
      )
    })
  }
}

const runControl = async (strict, method, scenario) => {
  const f = retryFixture(scenario)
  let resolve
  let reject
  const pending = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  const control =
    (name) =>
    (...args) => {
      f.trace.push([name, ...args])
      if (scenario === 'sync-throw') {
        throw original
      }
      return pending
    }
  f.primitive.pauseTask = control('pause')
  f.primitive.resumeTask = control('resume')
  f.primitive.error = (...args) => {
    f.trace.push(['error', ...args])
  }
  const engine = strict ? undefined : loadBase(f)
  const program = Effect.flatMap(Downloads, (service) => service[method]('retry')).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation control provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {})
  )
  const result = Effect.runSync(
    (strict
      ? program
      : Effect.try({
          try: () => engine[method]('retry'),
          catch: (error) => ({ original: error })
        })
    ).pipe(
      Effect.match({
        onSuccess: (value) => ({ value }),
        onFailure: (failure) => {
          assert.equal(failure.original, original)
          return { error: failure.original }
        }
      })
    )
  )
  const snapshots = [[...f.trace]]
  // Missing/throwing branches never start a Promise action, so they have no rejection observer.
  if (scenario === 'reject') {
    reject(original)
  } else {
    resolve()
  }
  snapshots.push([...f.trace])
  for (let turn = 0; turn < 4; turn++) {
    await Promise.resolve()
    snapshots.push([...f.trace])
  }
  return { result, snapshots }
}
for (const method of ['pauseDownload', 'resumeDownload']) {
  for (const scenario of ['normal', 'missing', 'get-failure', 'sync-throw', 'reject']) {
    test(`native facade ${method} ${scenario} synchronous and Promise turns equal live f28d553c`, async () => {
      assert.deepEqual(
        await runControl(true, method, scenario),
        await runControl(false, method, scenario)
      )
    })
  }
}

const playlistFixture = (scenario, title) => {
  const trace = []
  const settings = {
    downloadPath: '/downloads',
    browserForCookies: 'chrome',
    cookiesPath: '/cookies',
    proxy: 'http://proxy',
    embedThumbnail: true,
    embedMetadata: true
  }
  const entries = [
    {
      id: 'photo',
      index: 4,
      url: 'https://fixture.invalid/p',
      title: 'Photo',
      thumbnail: 'p',
      mediaKind: 'photo'
    },
    { id: 'video', index: 2, url: 'https://fixture.invalid/v', title: 'Video', mediaKind: 'video' },
    {
      id: 'record',
      index: 3,
      url: 'https://fixture.invalid/r',
      title: 'Record',
      thumbnail: 'r',
      mediaKind: 'recording'
    },
    { id: 'other', index: 1, url: 'https://fixture.invalid/o', title: 'Other' },
    {
      id: 'video2',
      index: 5,
      url: 'https://fixture.invalid/v2',
      title: 'Video 2',
      mediaKind: 'video'
    }
  ]
  if (scenario === 'sparse') {
    Reflect.deleteProperty(entries, 1)
  }
  let settingsReads = 0
  let adds = 0
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const on = (event) => {
    trace.push(['on', event])
    fail('subscribe-failure')
  }
  const primitive = {
    restoreActiveDownloads: () => {
      for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(event)
      }
    },
    startQueue: () => {
      trace.push(['start'])
      fail('start-sync-failure')
      return scenario === 'start-failure' ? Promise.reject(original) : Promise.resolve()
    },
    now: () => {
      trace.push(['now'])
      fail('now-failure')
      return 123_456
    },
    random: () => {
      trace.push(['random'])
      fail('random-failure')
      return 0.123_456_789
    },
    readSettings: () => {
      trace.push(['settings'])
      settingsReads++
      fail('settings-failure')
      return settings
    },
    joinPath: (...parts) => path.join(...parts),
    mkdir: (directory) => {
      trace.push(['mkdir', directory])
      fail('mkdir-failure')
    },
    warn: (...args) => {
      trace.push(['warn', ...args])
      fail('warn-failure')
    },
    error: (...args) => {
      trace.push(['error', ...args])
      fail('logger-failure')
    },
    addTask: (request) => {
      trace.push(['add', request])
      adds++
      fail('add-sync-failure')
      if (
        scenario === 'add-failure' ||
        (scenario === 'middle-add-failure' && adds === 2) ||
        scenario === 'logger-failure'
      ) {
        return Promise.reject(original)
      }
      if (scenario === 'mutate-settings') {
        settings.proxy = 'after-first-add'
      }
      return Promise.resolve({ id: `queue-${adds}` })
    }
  }
  const fetch = (url) => {
    trace.push(['fetch', url])
    fail('fetch-sync-failure')
    return scenario === 'fetch-failure'
      ? Promise.reject(original)
      : Promise.resolve({
          id: 'playlist',
          title,
          entryCount: scenario === 'empty' || scenario === 'warn-failure' ? 0 : 5,
          entries
        })
  }
  return {
    primitive,
    trace,
    on,
    fetch,
    convertSettings: toSharedSettings,
    settingsReads: () => settingsReads
  }
}
const runPlaylist = async (strict, scenario, options, title) => {
  const f = playlistFixture(scenario, title)
  const base = strict ? undefined : loadBase(f)
  const program = Effect.flatMap(Downloads, (service) =>
    service.startPlaylistDownload(options)
  ).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation playlist provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {
      fetchPlaylistInfo: (url) =>
        Effect.tryPromise({ try: () => f.fetch(url), catch: (original) => ({ original }) })
    })
  )
  const running = strict
    ? Effect.runPromise(
        program.pipe(
          Effect.match({
            onSuccess: (value) => ({ value }),
            onFailure: (failure) => {
              assert.equal(failure.original, original)
              return { error: failure.original }
            }
          })
        )
      )
    : base.startPlaylistDownload(options).then(
        (value) => ({ value }),
        (error) => {
          assert.equal(error, original)
          return { error }
        }
      )
  const prefix = [...f.trace]
  const result = await running
  return { prefix, result, trace: f.trace, settingsReads: f.settingsReads() }
}
for (const scenario of [
  'normal',
  'empty',
  'subscribe-failure',
  'start-sync-failure',
  'start-failure',
  'fetch-sync-failure',
  'fetch-failure',
  'now-failure',
  'random-failure',
  'settings-failure',
  'mkdir-failure',
  'warn-failure',
  'add-sync-failure',
  'add-failure',
  'middle-add-failure',
  'logger-failure',
  'mutate-settings'
]) {
  for (const selection of [
    {},
    { entryIds: ['photo', 'record', 'photo', 'missing'] },
    { entryIds: ['missing'] },
    { entryIds: [] },
    { startIndex: 4, endIndex: 2 },
    { startIndex: 0, endIndex: 0 },
    { startIndex: 999, endIndex: 999 }
  ]) {
    for (const type of ['video', 'audio']) {
      const options = {
        url: 'https://fixture.invalid/playlist',
        type,
        format: 'fmt',
        containerFormat: 'mkv',
        ...selection
      }
      test(`native facade playlist ${scenario} ${type} ${JSON.stringify(selection)} equals live f28d553c`, async () => {
        assert.deepEqual(
          await runPlaylist(true, scenario, options, ' A/B:  title? '),
          await runPlaylist(false, scenario, options, ' A/B:  title? ')
        )
      })
    }
  }
}
for (const title of ['', ' \t ', 'a'.repeat(140), 'a\\b/c:*?"<>|', 'one\ntwo']) {
  for (const customDownloadPath of [undefined, null, '', '  ', ' /explicit/path ']) {
    const options = { url: 'https://fixture.invalid', type: 'audio', customDownloadPath }
    test(`native facade playlist path ${JSON.stringify(title)} ${JSON.stringify(customDownloadPath)} equals live f28d553c`, async () => {
      assert.deepEqual(
        await runPlaylist(true, 'normal', options, title),
        await runPlaylist(false, 'normal', options, title)
      )
    })
  }
}
test('native facade playlist sparse explicit selection equals live f28d553c', async () => {
  const options = { url: 'https://fixture.invalid', type: 'video', entryIds: ['photo', 'record'] }
  assert.deepEqual(
    await runPlaylist(true, 'sparse', options, 'Sparse'),
    await runPlaylist(false, 'sparse', options, 'Sparse')
  )
})

const profileFixture = (scenario) => {
  const trace = []
  const settings = { downloadPath: '/downloads', cookiesPath: '/current', proxy: 'proxy' }
  const value = { count: 7, marker: 'provider identity' }
  const fn =
    (name, async = false) =>
    (...args) => {
      trace.push([name, ...args])
      if (scenario === `${name}-throw`) {
        throw original
      }
      return async
        ? scenario === `${name}-reject`
          ? Promise.reject(original)
          : Promise.resolve(value)
        : value
    }
  const on = (event) => {
    trace.push(['on', event])
    if (scenario === 'subscribe-throw') {
      throw original
    }
  }
  const social = { get: fn('get'), list: fn('list'), map: fn('map'), stop: fn('stop', true) }
  const fansly = { list: fn('fansly-list'), enqueue: fn('fansly-enqueue', true) }
  const onlyfans = { list: fn('onlyfans-list'), enqueue: fn('onlyfans-enqueue', true) }
  const instagram = {
    list: fn('instagram-list'),
    cancel: fn('instagram-cancel'),
    inspect: fn('instagram-inspect', true)
  }
  const enqueueSocial = fn('social-enqueue', true)
  const enqueueInstagram = fn('instagram-enqueue', true)
  // Queue/inspector identity is asserted inside these adapters; omit them only from serialized traces.
  const queue = { tag: 'queue', on }
  const directory = () => '/default'
  const primitive = {
    restoreActiveDownloads: () => {
      for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(event)
      }
    },
    startQueue: fn('start', true),
    readSettings: () => {
      trace.push(['settings'])
      if (scenario === 'settings-throw') {
        throw original
      }
      return settings
    },
    getSocialProfile: social.get,
    listSocialProfiles: social.list,
    acquireSocialMapper: () => social.map,
    stopSocialProfile: social.stop,
    listFanslyProfiles: fansly.list,
    listOnlyFansProfiles: onlyfans.list,
    listInstagramProfiles: instagram.list,
    cancelInstagramProfileMapping: instagram.cancel,
    inspectInstagramProfile: instagram.inspect,
    enqueueFanslyProfile: (input) => fansly.enqueue(queue, input),
    enqueueOnlyFansProfile: (input) => onlyfans.enqueue(queue, input),
    acquireSocialEnqueue: () => (request, batch) => enqueueSocial(queue, request, batch),
    enqueueInstagramProfile: (input) =>
      enqueueInstagram({ queue, inspector: instagram, input, defaultDownloadDir: directory() })
  }
  return {
    trace,
    value,
    primitive,
    on,
    social,
    fansly,
    onlyfans,
    instagram,
    enqueueSocial,
    enqueueInstagram,
    directory,
    queue,
    convertSettings: toSharedSettings
  }
}
const runProfile = async (strict, method, scenario, args) => {
  const f = profileFixture(scenario)
  const base = strict ? undefined : loadBase(f)
  const program = Effect.flatMap(Downloads, (service) => {
    return method.startsWith('list') ? service[method] : service[method](...args)
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation profile provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {})
  )
  let running
  const success = (value) => {
    assert.equal(value, f.value)
    return { value }
  }
  const failure = (error) => {
    assert.equal(error, original)
    return { error }
  }
  if (strict) {
    running = Effect.runPromise(
      program.pipe(
        Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
      )
    )
  } else {
    // Capture the actual synchronous call before adopting any returned Promise.
    running = Effect.runSync(
      Effect.try({
        try: () => base[method](...args),
        catch: failure
      }).pipe(
        Effect.match({
          onSuccess: (value) => Promise.resolve(value).then(success, failure),
          onFailure: (value) => Promise.resolve(value)
        })
      )
    )
  }
  const prefix = [...f.trace]
  const result = await running
  const trace = f.trace.map((row) => {
    if (
      row[0] === 'fansly-enqueue' ||
      row[0] === 'onlyfans-enqueue' ||
      row[0] === 'social-enqueue'
    ) {
      assert.equal(row[1], f.queue, 'existing queue identity')
      return [row[0], ...row.slice(2)]
    }
    if (row[0] === 'instagram-enqueue') {
      const { queue: q, inspector, ...rest } = row[1]
      assert.equal(inspector, f.instagram)
      assert.equal(q, f.queue)
      return [row[0], rest]
    }
    return row
  })
  return { prefix, result, trace }
}
for (const [method, args, provider] of [
  ['getSocialProfile', ['https://fixture.invalid'], 'get'],
  ['listSocialProfiles', [], 'list'],
  ['mapSocialProfile', ['https://fixture.invalid', 'category'], 'map'],
  ['stopSocialProfile', ['https://fixture.invalid'], 'stop'],
  ['listFanslyProfiles', [], 'fansly-list'],
  ['listOnlyFansProfiles', [], 'onlyfans-list'],
  ['listInstagramProfiles', [], 'instagram-list'],
  ['cancelInstagramProfileMapping', ['https://fixture.invalid'], 'instagram-cancel'],
  ['inspectInstagramProfile', ['https://fixture.invalid', ['videos']], 'instagram-inspect'],
  ['downloadFanslyProfile', [{ url: 'https://fixture.invalid', ids: ['a'] }], 'fansly-enqueue'],
  ['downloadOnlyFansProfile', [{ url: 'https://fixture.invalid', ids: ['a'] }], 'onlyfans-enqueue'],
  [
    'downloadSocialMedia',
    [{ url: 'https://fixture.invalid', settings: { cookiesPath: '/stale' } }],
    'social-enqueue'
  ],
  [
    'startInstagramProfileDownload',
    [{ url: 'https://fixture.invalid', categories: ['videos'] }],
    'instagram-enqueue'
  ]
]) {
  for (const scenario of [
    'normal',
    'subscribe-throw',
    'start-throw',
    'start-reject',
    'settings-throw',
    `${provider}-throw`,
    ...(method.startsWith('download') ||
    method === 'startInstagramProfileDownload' ||
    method === 'stopSocialProfile' ||
    method === 'inspectInstagramProfile'
      ? [`${provider}-reject`]
      : [])
  ]) {
    test(`native facade profile ${method} ${scenario} equals live f28d553c`, async () => {
      assert.deepEqual(
        await runProfile(true, method, scenario, args),
        await runProfile(false, method, scenario, args)
      )
    })
  }
}

const postUrls = {
  x: 'https://x.com/owner/status/123',
  tiktok: 'https://www.tiktok.com/@owner/video/123',
  redgifs: 'https://www.redgifs.com/watch/validpost',
  facebook: 'https://www.facebook.com/reel/123',
  threads: 'https://www.threads.com/@owner/post/AbCde',
  pinterest: 'https://www.pinterest.com/pin/123456789/',
  vsco: 'https://vsco.co/owner/media/abcdef123456789012345678',
  snapchat: 'https://www.snapchat.com/@owner/spotlight/abcdefghijklmnopqrst'
}
const savedFixture = (platform, scenario) => {
  const trace = []
  let serial = 0
  let adds = 0
  let starts = 0
  let subscribed = false
  const settings = { downloadPath: '/saved', cookiesPath: 'current', proxy: 'proxy' }
  const profile = {
    platform,
    owner: 'owner',
    categories: {
      posts: {
        items: [
          { id: 'second', url: postUrls[platform], title: 'second title', videos: 0 },
          { id: 'first', url: postUrls[platform], title: 'first title', videos: 2 }
        ]
      }
    }
  }
  if (scenario === 'invalid-url') {
    profile.categories.posts.items[0].url = 'https://wrong.invalid/post'
  }
  if (scenario === 'duplicate-items') {
    profile.categories.posts.items[1].id = 'second'
  }
  if (scenario === 'sparse') {
    Reflect.deleteProperty(profile.categories.posts.items, '1')
  }
  const fail = (name) => {
    if (scenario === `${name}-throw`) {
      throw original
    }
  }
  const on = (event) => {
    trace.push(['on', event])
    fail('subscribe')
  }
  const social = {
    get: (url) => {
      trace.push(['get', url])
      fail('get')
      return profile
    }
  }
  const enqueueSocial = (queueArg, request, batch) => {
    assert.equal(queueArg, queue)
    trace.push(['social-add', request, batch])
    fail('social-add')
    adds += 1
    if (scenario === 'social-add-reject' || (scenario === 'middle-reject' && adds === 2)) {
      return Promise.reject(original)
    }
    return Promise.resolve({
      ids: Array.from({ length: adds }, (_value, index) => `asset-${index}`)
    })
  }
  const primitive = {
    getSocialProfile: social.get,
    restoreActiveDownloads: () => {
      if (subscribed) {
        return
      }
      subscribed = true
      for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(event)
      }
    },
    uuid: () => {
      trace.push(['uuid'])
      fail('uuid')
      serial += 1
      return `uuid-${serial}`
    },
    readSettings: () => {
      trace.push(['settings'])
      fail('settings')
      return settings
    },
    startQueue: () => {
      trace.push(['start'])
      starts += 1
      fail('start')
      return scenario === 'start-reject' || (scenario === 'second-start-reject' && starts === 2)
        ? Promise.reject(original)
        : Promise.resolve()
    },
    addTask: (request) => {
      trace.push(['add', request])
      fail('add')
      adds += 1
      if (scenario === 'add-reject' || (scenario === 'middle-reject' && adds === 2)) {
        return Promise.reject(original)
      }
      if (scenario === 'settings-mutate') {
        settings.cookiesPath = 'updated'
      }
      return Promise.resolve({ id: request.id })
    },
    acquireSocialEnqueue: () => (request, batch) => enqueueSocial(queue, request, batch)
  }
  const queue = { on, add: primitive.addTask }
  return { trace, primitive, social, queue, on, enqueueSocial, convertSettings: toSharedSettings }
}
const runSaved = async (strict, platform, scenario, ids, destination, category = 'posts') => {
  const f = savedFixture(platform, scenario)
  let running
  const success = (value) => ({ value })
  const failure = (error) => {
    if (error === original) {
      return { original: true }
    }
    assert.equal(error.constructor, Error)
    return { name: error.name, message: error.message }
  }
  if (strict) {
    const program = Effect.flatMap(Downloads, (service) =>
      service.downloadSocialProfileItems({ url: 'profile', category, ids, destination })
    ).pipe(
      Effect.provide(layer),
      Effect.provideService(
        DownloadsFacadeHost,
        new Proxy(f.primitive, {
          get: (target, property) => {
            if (Object.hasOwn(target, property)) {
              return target[property]
            }
            throw new Error(`Unexpected whole-operation saved-profile provider ${String(property)}`)
          }
        })
      ),
      Effect.provideService(DesktopMetadata, {}),
      Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
    )
    running = Effect.runPromise(program)
  } else {
    running = loadBase(f)
      .downloadSocialProfileItems('profile', category, ids, destination)
      .then(success, failure)
  }
  const prefix = [...f.trace]
  const result = await running
  return { prefix, result, trace: f.trace }
}
for (const platform of Object.keys(postUrls)) {
  assert.ok(isMappedProfilePostUrl(platform, postUrls[platform]), `valid ${platform} post fixture`)
  for (const scenario of [
    'normal',
    'invalid-url',
    'duplicate-items',
    'sparse',
    'get-throw',
    'uuid-throw',
    'subscribe-throw',
    'start-throw',
    'start-reject',
    'settings-throw',
    'add-throw',
    'add-reject',
    'social-add-throw',
    'social-add-reject',
    'middle-reject',
    'settings-mutate',
    'second-start-reject'
  ]) {
    for (const [ids, destination, category] of [
      [['first', 'second'], undefined, 'posts'],
      [['second', 'second'], ' /explicit ', 'posts'],
      [[], '', 'missing'],
      [['absent'], null, 'posts'],
      [['second'], '   ', 'posts']
    ]) {
      test(`native facade saved items ${platform} ${scenario} ${JSON.stringify([ids, destination, category])} equals live f28d553c`, async () => {
        assert.deepEqual(
          await runSaved(true, platform, scenario, ids, destination, category),
          await runSaved(false, platform, scenario, ids, destination, category)
        )
      })
    }
  }
}

const cancellationFixture = (scenario) => {
  const trace = []
  const pending = new Map()
  const marker = { cancelled: false, identity: 'identity' }
  const tasks = new Map([
    ['running', { id: 'running', status: 'running', kind: 'video', createdAt: 5 }],
    ['paused', { id: 'paused', status: 'paused', kind: 'audio', createdAt: 3 }],
    ['completed', { id: 'completed', status: 'completed', kind: 'video', createdAt: 9 }],
    ['hidden', { id: 'hidden', status: 'running', kind: 'transcription', createdAt: 10 }],
    ['pending', { id: 'pending', status: 'queued', kind: 'video', createdAt: 7 }]
  ])
  if (scenario !== 'no-pending') {
    pending.set('pending', marker)
  }
  if (scenario === 'pending-only') {
    tasks.clear()
    pending.set('other-pending', { cancelled: false, identity: null })
  }
  const fail = (name) => {
    if (scenario === `${name}-throw`) {
      throw original
    }
  }
  const on = (event) => {
    trace.push(['on', event])
    fail('subscribe')
  }
  let subscribed = false
  let settleCancel
  const held = new Promise((resolve) => {
    settleCancel = resolve
  })
  const queue = {
    on,
    list: (options) => {
      trace.push(['list', options])
      fail('list')
      return { tasks: [...tasks.values()], nextCursor: null }
    },
    get: (id) => {
      trace.push(['get', id])
      fail('get')
      return tasks.get(id)
    },
    cancel: (id, reason) => {
      trace.push(['cancel', id, reason])
      fail('cancel')
      if (scenario === 'cancel-reject' || (scenario === 'one-reject' && id === 'running')) {
        return Promise.reject(original)
      }
      if (scenario === 'removed-reject') {
        tasks.delete(id)
        return Promise.reject(original)
      }
      if (scenario === 'terminal-reject') {
        tasks.get(id).status = 'completed'
        return Promise.reject(original)
      }
      return scenario === 'held' ? held : Promise.resolve()
    }
  }
  const emitCancelled = (id) => {
    trace.push(['cancelled', id, pending.has(id), marker.cancelled])
    fail('emit')
    if (scenario === 'replacement') {
      pending.set(id, { cancelled: false, identity: 'replacement' })
    }
  }
  const primitive = {
    restoreActiveDownloads: () => {
      if (subscribed) {
        return
      }
      subscribed = true
      for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(event)
      }
    },
    getPendingStart: (id) => pending.get(id),
    deletePendingStart: (id) => {
      pending.delete(id)
    },
    pendingStartIds: () => [...pending.keys()],
    emitCancelled,
    getTask: queue.get,
    cancelTask: queue.cancel,
    queueList: queue.list,
    projectActive: (task) => {
      trace.push(['project', task.id])
      fail('project')
      return task
    },
    error: (message, error) => {
      assert.equal(error, original)
      trace.push(['error', message])
      fail('error')
    }
  }
  return { trace, pending, marker, queue, on, primitive, emitCancelled, settleCancel }
}
const runCancellation = async (strict, method, scenario, id) => {
  const f = cancellationFixture(scenario)
  const base = strict ? undefined : loadBase(f)
  if (base) {
    base.pendingStarts = f.pending
    base.on('download-cancelled', f.emitCancelled)
  }
  const success = (value) => ({ value })
  const failure = (error) => {
    assert.equal(error, original)
    return { original: true }
  }
  const running = strict
    ? Effect.runPromise(
        Effect.flatMap(Downloads, (service) =>
          method === 'cancelDownload' ? service.cancelDownload(id) : service.cancelAllDownloads
        ).pipe(
          Effect.provide(layer),
          Effect.provideService(
            DownloadsFacadeHost,
            new Proxy(f.primitive, {
              get: (target, property) => {
                if (Object.hasOwn(target, property)) {
                  return target[property]
                }
                throw new Error(
                  `Unexpected whole-operation cancellation provider ${String(property)}`
                )
              }
            })
          ),
          Effect.provideService(DesktopMetadata, {}),
          Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
        )
      )
    : base[method](id).then(success, failure)
  const prefix = [...f.trace]
  let settled = false
  const observed = running.then((result) => {
    settled = true
    return result
  })
  for (let turn = 0; turn < 5; turn += 1) {
    await Promise.resolve()
  }
  const beforeRelease = { trace: [...f.trace], settled }
  f.settleCancel()
  const result = await observed
  return {
    prefix,
    beforeRelease,
    result,
    trace: f.trace,
    pending: [...f.pending],
    marker: f.marker
  }
}
for (const scenario of [
  'normal',
  'no-pending',
  'pending-only',
  'subscribe-throw',
  'get-throw',
  'list-throw',
  'project-throw',
  'cancel-throw',
  'cancel-reject',
  'error-throw',
  'emit-throw',
  'one-reject',
  'removed-reject',
  'terminal-reject',
  'replacement',
  'held'
]) {
  for (const id of ['pending', 'running', 'completed', 'absent']) {
    test(`native facade cancel ${scenario} ${id} equals live f28d553c`, async () => {
      assert.deepEqual(
        await runCancellation(true, 'cancelDownload', scenario, id),
        await runCancellation(false, 'cancelDownload', scenario, id)
      )
    })
  }
  test(`native facade cancel all ${scenario} equals live f28d553c`, async () => {
    assert.deepEqual(
      await runCancellation(true, 'cancelAllDownloads', scenario),
      await runCancellation(false, 'cancelAllDownloads', scenario)
    )
  })
}

const supplierCode = (
  await transform(
    readFileSync(
      new URL('../src/main/lib/legacy/DownloadsFacade.entry.ts', import.meta.url),
      'utf8'
    ),
    { loader: 'ts', format: 'cjs' }
  )
).code
const loadActualSupplier = (f) => {
  const imports = {
    'node:crypto': {},
    'node:fs': {},
    'node:path': path,
    '@vidbee/downloader-core-legacy': {},
    '@vidbee/downloader-core-legacy/fansly-profile': {},
    '@vidbee/downloader-core-legacy/social-media-service': { downloadSocialMedia: f.enqueueSocial },
    'effect/Layer': Layer,
    'effect/Schema': S,
    '../../../shared/Downloads.model.js': {},
    '../../settings.compatibility': { settingsManager: { getAll: f.primitive.readSettings } },
    '../../utils/logger': { scopedLoggers: { download: {} } },
    '../command-utils': { toSharedSettings },
    '../DownloadsFacadeHost.service.js': { DownloadsFacadeHost },
    '../gallery-dl-manager': {},
    '../projection': {},
    '../social-profile-manager': { getSocialProfileManager: f.acquireSocial },
    '../social-session-manager': {},
    '../task-queue-host': {
      getDesktopTaskQueue: f.acquireQueue,
      startDesktopTaskQueue: f.primitive.startQueue,
      getDesktopInstagramProfileInspector: () => f.instagram
    },
    './download-facade.js': {
      downloadEngine: { restoreActiveDownloads: f.primitive.restoreActiveDownloads }
    }
  }
  const module = { exports: {} }
  new Function('module', 'exports', 'require', supplierCode)(module, module.exports, (id) => {
    assert.ok(Object.hasOwn(imports, id), `supplier import ${id}`)
    return imports[id]
  })
  return module.exports.facadeHostLayer
}
const runAcquisition = async (strict, method, scenario) => {
  const f = profileFixture(scenario)
  let acquisitions = 0
  let subscribed = false
  f.acquireQueue = () => {
    acquisitions += 1
    f.trace.push(['acquire-queue', acquisitions])
    if (
      (scenario === 'subscribe-acquire-throw' && acquisitions === 1) ||
      (scenario === 'enqueue-acquire-throw' && acquisitions === 2)
    ) {
      throw original
    }
    return f.queue
  }
  f.acquireSocial = () => {
    f.trace.push(['acquire-manager'])
    if (scenario === 'manager-acquire-throw') {
      throw original
    }
    return f.social
  }
  const map = f.social.map
  Object.defineProperty(f.social, 'map', {
    get: () => {
      f.trace.push(['map-method'])
      if (scenario === 'map-method-throw') {
        throw original
      }
      return map
    }
  })
  f.primitive.restoreActiveDownloads = () => {
    if (subscribed) {
      return
    }
    subscribed = true
    const queue = f.acquireQueue()
    for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
      queue.on(event)
    }
  }
  const categories = ['videos']
  const args =
    method === 'mapSocialProfile'
      ? ['profile', 'posts']
      : method === 'inspectInstagramProfile'
        ? ['profile', categories]
        : [{ url: 'post', categories, settings: { cookiesPath: 'stale' } }]
  const success = (value) => {
    assert.equal(value, f.value)
    return { success: true }
  }
  const failure = (error) => {
    assert.equal(error, original)
    return { failure: true }
  }
  let running
  if (strict) {
    running = Effect.runPromise(
      Effect.flatMap(Downloads, (service) => service[method](...args)).pipe(
        Effect.provide(layer),
        Effect.provide(loadActualSupplier(f)),
        Effect.provideService(DesktopMetadata, {}),
        Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
      )
    )
  } else {
    running = Effect.runSync(
      Effect.try({ try: () => loadBase(f)[method](...args), catch: failure }).pipe(
        Effect.match({
          onSuccess: (value) => Promise.resolve(value).then(success, failure),
          onFailure: (value) => Promise.resolve(value)
        })
      )
    )
  }
  const normalize = (trace) =>
    trace.map((row) => {
      if (row[0] === 'social-enqueue') {
        assert.equal(row[1], f.queue)
        assert.equal(row[2].categories, categories, 'original social categories identity')
        return [row[0], ...row.slice(2)]
      }
      if (row[0] === 'instagram-inspect') {
        assert.equal(row[3], categories, 'original inspection categories identity')
      }
      return row
    })
  const prefix = normalize([...f.trace])
  const result = await running
  return { prefix, result, trace: normalize(f.trace) }
}
for (const method of ['mapSocialProfile', 'downloadSocialMedia', 'inspectInstagramProfile']) {
  for (const scenario of [
    'normal',
    'manager-acquire-throw',
    'map-method-throw',
    'settings-throw',
    'map-throw',
    'subscribe-acquire-throw',
    'enqueue-acquire-throw',
    'start-throw',
    'start-reject',
    'social-enqueue-throw',
    'social-enqueue-reject',
    'instagram-inspect-throw',
    'instagram-inspect-reject'
  ]) {
    test(`actual facade supplier ${method} ${scenario} acquisition equals live f28d553c`, async () => {
      assert.deepEqual(
        await runAcquisition(true, method, scenario),
        await runAcquisition(false, method, scenario)
      )
    })
  }
}
