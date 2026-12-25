import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import * as paths from 'node:path'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it, vi } from '@effect/vitest'
import * as DbLegacy from '@vidbee/db/legacy'
import { cookieSourcesFromArgs } from '@vidbee/downloader-core/yt-dlp-args'
import * as QueueProjection from '@vidbee/task-queue/projection'
import { TaskKind } from '@vidbee/task-queue/Task.model'
import * as QueueTypes from '@vidbee/task-queue/types'
import * as LegacyRuntime from '@vidbee/task-queue-legacy/runtime'
import Database from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as S from 'effect/Schema'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'
import * as NativeProjection from '../src/main/lib/DownloadProjection.program'
import * as HistoryLayer from '../src/main/lib/History.layer'
import * as HistorySql from '../src/main/lib/HistorySql.program'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver'
import { DownloadHistoryItem as HistoryObservation } from '../src/shared/Downloads.model'
import { HistoryRpcs } from '../src/shared/History.rpc'
import { observeBaseHistory } from './HistoryOracle.driver'

// Several cases compile old revisions of the History sources and open real databases. That is plain
// CPU work, and the 5 s default only measured how busy the host was.
vi.setConfig({ testTimeout: 30_000 })

it('keeps the frozen AddHistoryItem payload codec for the history producer and Automation matrix', async () => {
  const corpus = 'apps/desktop/test/transport-corpus/Downloads.spec.mjs'
  const model = 'apps/desktop/src/shared/Downloads.model.ts'
  const rpc = 'apps/desktop/src/shared/History.rpc.ts'
  const tag = 'History.AddHistoryItem'
  const frozen = (file) => execFileSync('git', ['show', `a2dea078:${file}`], { encoding: 'utf8' })
  const frozenModel = loadModule(frozen(model), {}, createRequire(paths.resolve(model)))
  const requireRpc = createRequire(paths.resolve(rpc))
  const frozenRpc = loadModule(frozen(rpc), {}, (id) =>
    id === './Downloads.model.js' ? frozenModel : requireRpc(id)
  )
  let produced
  const load = sourceLoader({
    bun: {
      Transpiler: class {
        transformSync(source) {
          return transformSync(source, { loader: 'ts', format: 'esm' }).code
        }
      }
    },
    '@effect/vitest': {
      it(name, body) {
        if (name === 'frozen Downloads complete declaration and real producer codec census') {
          produced = body()
        }
      }
    },
    $transform(source, file) {
      if (file === corpus) {
        const entry = "put('History.AddHistoryItem', { item: history }, undefined)"
        expect(source).toContain(entry)
        return source.replace(entry, 'return { item: history }')
      }
      return source
    }
  })
  load.inRealm('(host) => Object.assign(globalThis, host)')({ Uint8Array, ArrayBuffer })
  load(corpus)
  expect(produced).toBeDefined()
  const payload = structuredClone(await produced)
  const baseline = RpcSerialization.json.codecFor(
    frozenRpc.HistoryRpcs.requests.get(tag).payloadSchema
  )
  const candidate = RpcSerialization.json.codecFor(HistoryRpcs.requests.get(tag).payloadSchema)
  const { url, taskKind, ...withoutUrlOrKind } = payload.item
  const inputs = [
    payload,
    { item: { ...withoutUrlOrKind, taskKind } },
    { item: { ...withoutUrlOrKind, url } },
    ...[
      undefined,
      null,
      '',
      true,
      false,
      17,
      -17,
      -0,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      [url],
      { href: url }
    ].map((value) => ({ item: { ...payload.item, url: value } })),
    ...[
      undefined,
      null,
      '',
      'unknown',
      17,
      Number.POSITIVE_INFINITY,
      ['video'],
      [17],
      ['video', { retained: true }],
      ...TaskKind.literals
    ].map((value) => ({ item: { ...payload.item, taskKind: value } }))
  ]
  const observe = (result) =>
    result._tag === 'Success'
      ? { value: result.success, bytes: JSON.stringify(result.success) }
      : { error: result.failure.message }
  const {
    url: _url,
    taskKind: _kind,
    ...encodedFields
  } = S.encodeUnknownSync(baseline)(payload).item
  for (const input of inputs) {
    const oldEncoding = observe(S.encodeUnknownResult(baseline)(input))
    expect(observe(S.encodeUnknownResult(candidate)(input))).toStrictEqual(oldEncoding)
    if ('bytes' in oldEncoding) {
      const wire = JSON.parse(oldEncoding.bytes)
      expect(observe(S.decodeUnknownResult(candidate)(wire))).toStrictEqual(
        observe(S.decodeUnknownResult(baseline)(wire))
      )
    }
    const wireItem = { ...encodedFields }
    if (Object.hasOwn(input.item, 'url')) {
      wireItem.url = input.item.url
    }
    if (Object.hasOwn(input.item, 'taskKind')) {
      wireItem.taskKind =
        input.item.taskKind === undefined
          ? { _tag: 'RpcUndefined' }
          : { _tag: 'RpcValue', value: input.item.taskKind }
    }
    const wire = JSON.parse(JSON.stringify({ item: wireItem }))
    expect(observe(S.decodeUnknownResult(candidate)(wire))).toStrictEqual(
      observe(S.decodeUnknownResult(baseline)(wire))
    )
  }
})

// Capture executed spans in the actual compatibility runtime, with a control
// proving that a named span would be observed by this same tracer.
const spans = []
const tracer = Tracer.make({
  span(options) {
    spans.push(options.name)
    return new Tracer.NativeSpan(options)
  }
})
const tracedRuntime = {
  ...ManagedRuntime,
  make: (layer) => ManagedRuntime.make(Layer.merge(layer, Layer.succeed(Tracer.Tracer, tracer)))
}
Effect.runSync(
  Effect.void.pipe(
    Effect.withSpan('I3a.tracer.control'),
    Effect.provideService(Tracer.Tracer, tracer)
  )
)
expect(spans).toEqual(['I3a.tracer.control'])
spans.length = 0
const loadModule = (source, seed, require2, output = console) => {
  const module = { exports: seed }
  vm.compileFunction(
    transformSync(source, {
      loader: 'ts',
      format: 'cjs',
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }).code,
    ['module', 'exports', 'require', 'queueMicrotask', 'console']
  )(module, module.exports, require2, queueMicrotask, output)
  return module.exports
}
const nativeEntrySource = readFileSync(
  'apps/desktop/src/main/lib/legacy/HistoryManager.entry.ts',
  'utf8'
)
const guardedSource = readFileSync('apps/desktop/src/main/lib/history-manager.ts', 'utf8')
const registrySource = readFileSync(
  'apps/desktop/src/main/lib/legacy/DownloadsActivationRegistry.ts',
  'utf8'
)
let selectedCalls = 0
const load = (source, seed, require2, output = console) => {
  const loaded = loadModule(source, seed, require2, output)
  if (source !== nativeEntrySource) {
    return loaded
  }
  const registry = loadModule(registrySource, {}, () => {
    throw new Error('Registry must stay inert')
  })
  registry.installDownloadsBindings(
    () => ({
      queue: {
        resolveDesktopDownloadDir: unavailable,
        getDesktopTaskQueue: unavailable,
        applyDesktopQueueConcurrency: unavailable,
        startDesktopTaskQueue: unavailable,
        isDesktopTaskQueuePersistent: unavailable,
        getDesktopTaskQueueDbPath: unavailable,
        retained: {
          started: unavailable,
          ready: unavailable,
          prepareStop: unavailable,
          stopPrepared: unavailable,
          finishStop: unavailable
        }
      },
      history: new Proxy(loaded.historyActivation, {
        get: (target, key, receiver) => {
          selectedCalls += 1
          return Reflect.get(target, key, receiver)
        }
      }),
      localImport: unavailable,
      migrate: unavailable,
      library: {
        start: unavailable,
        agent: unavailable,
        prompt: unavailable,
        startSlices: { queue: unavailable, store: unavailable, afterStore: unavailable }
      }
    }),
    () => false,
    unavailable
  )
  return loadModule(
    guardedSource,
    seed,
    (id) => (id === './legacy/DownloadsActivationRegistry' ? registry : require2(id)),
    output
  )
}
const unavailable = () => {
  throw new Error('Missing history export')
}
// Compare shape and alias topology in addition to the raw differential below.
const assertShape = (actual, expected, pairs = new Map(), reverse = new Map()) => {
  if (expected === null || typeof expected !== 'object') {
    return
  }
  if (pairs.has(expected)) {
    expect(actual).toBe(pairs.get(expected))
    return
  }
  expect(reverse.has(actual)).toBe(false)
  pairs.set(expected, actual)
  reverse.set(actual, expected)
  expect(Object.getPrototypeOf(actual)).toBe(Object.getPrototypeOf(expected))
  expect(Reflect.ownKeys(actual)).toEqual(Reflect.ownKeys(expected))
  for (const key of Reflect.ownKeys(expected)) {
    const left = Object.getOwnPropertyDescriptor(actual, key)
    const right = Object.getOwnPropertyDescriptor(expected, key)
    expect(left.enumerable).toBe(right.enumerable)
    expect(left.configurable).toBe(right.configurable)
    expect(left.writable).toBe(right.writable)
    expect(left.get).toBe(right.get)
    expect(left.set).toBe(right.set)
    assertShape(left.value, right.value, pairs, reverse)
  }
}
const fixture = (id, overrides = {}) => ({
  id,
  kind: 'video',
  parentId: null,
  input: { kind: 'video', url: `url:${id}`, playlistId: 'playlist' },
  status: 'completed',
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 0,
  maxAttempts: 0,
  nextRetryAt: null,
  priority: 0,
  groupKey: 'fixture',
  progress: { ...QueueTypes.EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 1,
  ...overrides
})
const methods = [
  ['list', (api) => api.getHistory()],
  ['count', (api) => api.getHistoryCount()],
  ['url', (api) => api.hasHistoryForUrl(' url:completed ')],
  ['empty-url', (api) => api.hasHistoryForUrl(' ')],
  ['detail', (api) => api.getHistoryById('completed')],
  ['subtitle', (api) => api.getHistoryById('subtitle')],
  ['missing', (api) => api.getHistoryById('missing')],
  ['active', (api) => api.getHistoryById('running')],
  ['remove', (api) => api.removeHistoryItem('completed')],
  ['remove-missing', (api) => api.removeHistoryItem('missing')],
  [
    'remove-many',
    (api) =>
      api.removeHistoryItems([' completed ', '', 'completed', 'failed', 'missing', 'subtitle'])
  ],
  [
    'sparse',
    (api) =>
      api.removeHistoryItems(Object.assign(new Array(3), { 1: ' completed ', 2: 'completed' }))
  ],
  [
    'shrinking-inherited',
    (api) => {
      // Base's ids.map captures the length once and reads inherited indexes after a shrink.
      const ids = ['completed', 'failed']
      const proto = Object.create(Array.prototype)
      proto[1] = 'failed'
      Object.setPrototypeOf(ids, proto)
      Object.defineProperty(ids, '0', {
        configurable: true,
        get() {
          ids.length = 1
          return 'completed'
        }
      })
      return api.removeHistoryItems(ids)
    }
  ],
  ['invalid-undefined', (api) => api.removeHistoryItems(['completed', undefined])],
  ['invalid-number', (api) => api.removeHistoryItems(['completed', 42])],
  ['empty', (api) => api.removeHistoryItems([])],
  ['playlist', (api) => api.removeHistoryByPlaylistId(' playlist ')],
  ['empty-playlist', (api) => api.removeHistoryByPlaylistId(' ')],
  ['clear', (api) => api.clearHistory()],
  ['add', (api) => api.addHistoryItem({ id: 'breadcrumb', url: 'url', status: 'completed' })]
]
it.layer(NodeServices.layer)((it2) => {
  for (const route of ['manager', 'opaque-object', 'scalar', 'symbol', 'borrowed']) {
    for (const [method, invoke] of methods) {
      it2.effect(
        `compares selected History guards against git f28d553c through final settlement: ${route}/${method}`,
        Effect.fnUntraced(function* () {
          const spawner = yield* ChildProcessSpawner
          const source = yield* spawner.string(
            ChildProcess.make('git', [
              'show',
              'f28d553c:apps/desktop/src/main/lib/history-manager.ts'
            ])
          )
          const projectionSource = yield* spawner.string(
            ChildProcess.make('git', ['show', 'f28d553c:apps/desktop/src/main/lib/projection.ts'])
          )
          const current = readFileSync(
            'apps/desktop/src/main/lib/legacy/HistoryManager.entry.ts',
            'utf8'
          )
          const original =
            route === 'manager'
              ? new Error('history host failure')
              : route === 'opaque-object'
                ? Object.freeze({ reason: 'history host failure' })
                : route === 'scalar'
                  ? 'history host failure'
                  : Symbol('history host failure')
          for (const failure of [
            '',
            'null-get',
            'false-get',
            'zero-get',
            'empty-get',
            'queue',
            'get',
            'list',
            'log',
            'remove',
            'cleanup',
            'database',
            'social',
            'warn',
            'reject-log',
            'reject-remove',
            'getter-log',
            'getter-remove',
            'reentry'
          ]) {
            for (const providerKind of ['promise', 'thenable']) {
              for (const holdStage of ['', 'log', 'remove']) {
                const observe = async (native) => {
                  selectedCalls = 0
                  const trace = []
                  const handle = new Database(':memory:', {
                    verbose: (sql) => trace.push(['sql', sql])
                  })
                  try {
                    handle.exec(
                      "CREATE TABLE download_history (id TEXT PRIMARY KEY); INSERT INTO download_history VALUES ('completed'), ('failed'), ('subtitle')"
                    )
                    const rows = [
                      fixture('completed', { enteredStatusAt: 9 }),
                      fixture('failed', { status: 'failed', enteredStatusAt: 8 }),
                      fixture('running', { status: 'running' }),
                      fixture('subtitle', { kind: 'subtitles' }),
                      fixture('conversion', { kind: 'conversion' })
                    ]
                    for (const row of rows) {
                      if (row.id === 'completed') {
                        Object.defineProperty(row.input, 'options', {
                          value: { settings: { cookiesPath: 42 } },
                          enumerable: true
                        })
                      }
                    }
                    let reentered = false
                    let currentApi
                    const io = (name, ...args) => {
                      trace.push([name, ...args])
                      if (failure === 'reentry' && !reentered) {
                        reentered = true
                        trace.push(['reentry-count', currentApi.getHistoryCount()])
                      }
                      if (failure === name) {
                        throw original
                      }
                    }
                    const held = Promise.withResolvers()
                    let entered = false
                    const provider = (name, value) => {
                      if (failure === `getter-${name}`) {
                        return Object.defineProperty({}, 'then', {
                          get() {
                            trace.push(['then-getter', name])
                            throw original
                          }
                        })
                      }
                      if (holdStage === name) {
                        entered = true
                        return held.promise.then(() => {
                          if (failure === `reject-${name}`) {
                            throw original
                          }
                          return value
                        })
                      }
                      if (failure === `reject-${name}`) {
                        return Promise.reject(original)
                      }
                      return providerKind === 'thenable'
                        ? Object.defineProperty({}, 'then', {
                            value: (resolve) => {
                              trace.push(['thenable', name])
                              resolve(value)
                            }
                          })
                        : Promise.resolve(value)
                    }
                    const queue = {
                      get(id) {
                        expect(this).toBe(queue)
                        io('get', id)
                        if (failure === 'null-get') {
                          return null
                        }
                        if (failure === 'false-get') {
                          return false
                        }
                        if (failure === 'zero-get') {
                          return 0
                        }
                        if (failure === 'empty-get') {
                          return ''
                        }
                        return rows.find((row) => row.id === id)
                      },
                      list(query) {
                        expect(this).toBe(queue)
                        io('list', query)
                        const matching = rows.filter(
                          (row) => query.status === void 0 || row.status === query.status
                        )
                        const offset = Number(query.cursor ?? 0)
                        return {
                          tasks: matching.slice(offset, offset + 2),
                          nextCursor: offset + 2 < matching.length ? String(offset + 2) : null
                        }
                      },
                      getTaskLog(id) {
                        expect(this).toBe(queue)
                        io('log', id)
                        return provider('log', id === 'subtitle' ? null : 'persisted log')
                      },
                      removeFromHistory(id) {
                        expect(this).toBe(queue)
                        io('remove', id)
                        return provider('remove', void 0)
                      }
                    }
                    const projection = load(
                      projectionSource,
                      {
                        projectTaskForRendererHistory: () => {
                          throw new Error('Missing projector')
                        }
                      },
                      (id) => {
                        if (id === 'node:path') {
                          return paths
                        }
                        if (id === '@vidbee/task-queue-legacy') {
                          return QueueProjection
                        }
                        if (id === '@vidbee/downloader-core/yt-dlp-args') {
                          return { cookieSourcesFromArgs }
                        }
                        if (id === './social-media-file') {
                          return {
                            resolveLegacySocialMediaFile: () => {
                              io('social')
                              return null
                            }
                          }
                        }
                        throw new Error(`Unexpected projection dependency: ${id}`)
                      }
                    )
                    const manager = load(
                      native ? current : source,
                      {
                        historyManager: {
                          getHistory: unavailable,
                          getHistoryById: unavailable,
                          getHistoryCount: unavailable,
                          hasHistoryForUrl: unavailable,
                          addHistoryItem: unavailable,
                          removeHistoryItem: unavailable,
                          removeHistoryItems: unavailable,
                          removeHistoryByPlaylistId: unavailable,
                          clearHistory: unavailable
                        }
                      },
                      (id) => {
                        if (id === '@vidbee/task-queue-legacy') {
                          return QueueTypes
                        }
                        if (id === '@vidbee/db/legacy') {
                          return DbLegacy
                        }
                        if (id === '@vidbee/task-queue-legacy/runtime') {
                          return LegacyRuntime
                        }
                        if (id === 'effect/Cause') {
                          return Cause
                        }
                        if (id === 'effect/Schema') {
                          return S
                        }
                        if (id === '../../../shared/Downloads.model') {
                          return { DownloadHistoryItem: HistoryObservation }
                        }
                        if (id === 'effect/Effect') {
                          return Effect
                        }
                        if (id === 'effect/Layer') {
                          return Layer
                        }
                        if (id === 'effect/ManagedRuntime') {
                          return tracedRuntime
                        }
                        if (id === 'effect/sql/SqlClient') {
                          return SqlClient
                        }
                        if (id === '../History.layer') {
                          return HistoryLayer
                        }
                        if (id === '../HistorySql.program') {
                          return HistorySql
                        }
                        if (id === '../MediaFiles.driver') {
                          return MediaFiles
                        }
                        if (id === '../utils/logger' || id === '../../utils/logger') {
                          return {
                            scopedLoggers: {
                              engine: {
                                warn: (message, metadata) => io('warn', message, metadata)
                              }
                            }
                          }
                        }
                        if (id === './database' || id === '../database') {
                          return {
                            getDatabaseConnection: () => {
                              io('database')
                              return { sqlite: handle }
                            }
                          }
                        }
                        if (id === './task-queue-host' || id === '../task-queue-host') {
                          return {
                            getDesktopTaskQueue: () => {
                              io('queue')
                              return queue
                            }
                          }
                        }
                        if (id === '../DownloadProjection.program') {
                          return NativeProjection
                        }
                        if (id === 'node:path') {
                          return paths
                        }
                        if (id === '../social-media-file') {
                          return {
                            resolveLegacySocialMediaFile: () => {
                              io('social')
                              return null
                            }
                          }
                        }
                        if (id === './projection') {
                          return projection
                        }
                        if (id === './transcript-host' || id === '../transcript-host') {
                          return { deleteTranscriptsForDownload: (id2) => io('cleanup', id2) }
                        }
                        throw new Error(`Unexpected history dependency: ${id}`)
                      }
                    ).historyManager
                    const api = manager
                    const foreign = Object.freeze({ unrelatedReceiver: true })
                    currentApi =
                      route === 'borrowed'
                        ? new Proxy(api, {
                            get(target, key) {
                              const value = Reflect.get(target, key)
                              return typeof value === 'function'
                                ? (...args) => Reflect.apply(value, foreign, args)
                                : value
                            }
                          })
                        : api
                    const shape = {
                      own: Object.keys(api),
                      descriptors: Object.entries(
                        Object.getOwnPropertyDescriptors(Object.getPrototypeOf(manager))
                      ).map(([key, descriptor]) => ({
                        key,
                        enumerable: descriptor.enumerable,
                        configurable: descriptor.configurable,
                        writable: descriptor.writable,
                        name: descriptor.value?.name,
                        length: descriptor.value?.length
                      })),
                      prototype: Object.getOwnPropertyNames(Object.getPrototypeOf(api)),
                      constructor: api.constructor.name
                    }
                    trace.length = 0
                    let result
                    let error
                    let syncFailure = false
                    let settled = false
                    selectedCalls = 0
                    spans.length = 0
                    const invoked = Effect.runSyncExit(
                      Effect.try({ try: () => invoke(currentApi), catch: (failure2) => failure2 })
                    )
                    if (Exit.isFailure(invoked)) {
                      syncFailure = true
                      error = Cause.squash(invoked.cause)
                      settled = true
                      trace.push(['sync-failure', error])
                    } else {
                      const value = invoked.value
                      if (value instanceof Promise) {
                        value.then(
                          (value2) => {
                            result = value2
                            settled = true
                            trace.push(['resolved'])
                          },
                          (failure2) => {
                            error = failure2
                            settled = true
                            trace.push(['rejected', failure2])
                          }
                        )
                      } else {
                        result = value
                        settled = true
                        trace.push(['sync-result'])
                      }
                    }
                    for (let tick = 0; !settled; tick += 1) {
                      trace.push(['tick', tick])
                      await Promise.resolve()
                      if (tick >= 3 && entered) {
                        trace.push(['release', entered])
                        held.resolve()
                        entered = false
                      }
                    }
                    expect(settled).toBe(true)
                    if (native && method !== 'empty-playlist') {
                      expect(selectedCalls, 'selected History owner must execute').toBeGreaterThan(
                        0
                      )
                    }
                    if (error !== void 0) {
                      if (method.startsWith('invalid-')) {
                        expect(error).toBeInstanceOf(TypeError)
                      } else {
                        expect(error).toBe(original)
                      }
                    }
                    const remaining = handle
                      .prepare('SELECT id FROM download_history ORDER BY rowid')
                      .all()
                    return {
                      trace,
                      result,
                      error,
                      syncFailure,
                      shape,
                      remaining,
                      observedRows: rows,
                      spans: [...spans]
                    }
                  } finally {
                    DbLegacy.releaseHandle(handle)
                    handle.close()
                  }
                }
                const expected = yield* observeBaseHistory(() => observe(false))
                const actual = yield* observeBaseHistory(() => observe(true))
                if (actual.error === undefined) {
                  assertShape(
                    { result: actual.result, rows: actual.observedRows },
                    { result: expected.result, rows: expected.observedRows }
                  )
                }
                if (actual.result !== null && typeof actual.result === 'object') {
                  expect(Object.getPrototypeOf(actual.result)).toBe(
                    Object.getPrototypeOf(expected.result)
                  )
                  expect(Object.getOwnPropertyDescriptors(actual.result)).toStrictEqual(
                    Object.getOwnPropertyDescriptors(expected.result)
                  )
                }
                expect(actual, `${method}/${failure}/${holdStage}/${providerKind}`).toStrictEqual(
                  expected
                )
              }
            }
          }
        })
      )
    }
  }
})
