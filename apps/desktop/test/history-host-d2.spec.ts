import { readFileSync } from 'node:fs'
import * as paths from 'node:path'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import * as DbLegacy from '@vidbee/db/legacy'
import { cookieSourcesFromArgs } from '@vidbee/downloader-core/yt-dlp-args'
import * as QueueProjection from '@vidbee/task-queue/projection'
import type { Task } from '@vidbee/task-queue/Task.model'
import * as QueueTypes from '@vidbee/task-queue/types'
import * as LegacyRuntime from '@vidbee/task-queue-legacy/runtime'
import Database from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as P from 'effect/Predicate'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as S from 'effect/Schema'
import * as SqlClient from 'effect/sql/SqlClient'
import { transformSync } from 'esbuild'
import * as NativeProjection from '../src/main/lib/DownloadProjection.program'
import * as HistoryLayer from '../src/main/lib/History.layer'
import * as HistorySql from '../src/main/lib/HistorySql.program'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver'
import { DownloadHistoryItem as HistoryObservation } from '../src/shared/Downloads.model'
import { observeBaseHistory } from './HistoryOracle.driver'

interface HistoryApi {
  getHistory(): unknown
  getHistoryById(id: string): unknown
  getHistoryCount(): unknown
  hasHistoryForUrl(url: string): boolean
  addHistoryItem(item: unknown): void
  removeHistoryItem(id: string): unknown
  removeHistoryItems(ids: string[]): unknown
  removeHistoryByPlaylistId(id: string): unknown
  clearHistory(): unknown
}
const load = <Value>(
  source: string,
  seed: Value,
  require: (id: string) => unknown,
  output = console
): Value => {
  const module = { exports: seed }
  vm.compileFunction(
    transformSync(source, {
      loader: 'ts',
      format: 'cjs',
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }).code,
    ['module', 'exports', 'require', 'queueMicrotask', 'console']
  )(module, module.exports, require, queueMicrotask, output)
  return module.exports
}
const unavailable = (): never => {
  throw new Error('Missing history export')
}
const ordered = (value: unknown): unknown => {
  if (value instanceof Error) {
    return value
  }
  if (Array.isArray(value)) {
    return ['array', Array.from(value, ordered)]
  }
  if (P.isObject(value)) {
    return ['object', Object.entries(value).map(([key, item]) => [key, ordered(item)])]
  }
  return ['value', value]
}
const fixture = (id: string, overrides: Partial<Task> = {}): Task => ({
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
const methods: Array<readonly [string, (api: HistoryApi) => unknown]> = [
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
  ['empty', (api) => api.removeHistoryItems([])],
  ['playlist', (api) => api.removeHistoryByPlaylistId(' playlist ')],
  ['empty-playlist', (api) => api.removeHistoryByPlaylistId(' ')],
  ['clear', (api) => api.clearHistory()],
  ['add', (api) => api.addHistoryItem({ id: 'breadcrumb', url: 'url', status: 'completed' })]
]
it.layer(NodeServices.layer)((it) => {
  for (const route of ['manager', 'service', 'channel']) {
    for (const [method, invoke] of methods) {
      it.effect(
        `compares connected history signatures, SQL, original failures and exact Promise turns: ${route}/${method}`,
        Effect.fnUntraced(function* () {
          const spawner = yield* ChildProcessSpawner
          const source = yield* spawner.string(
            ChildProcess.make('git', [
              'show',
              '1427e7aa:apps/desktop/src/main/lib/history-manager.ts'
            ])
          )
          const projectionSource = yield* spawner.string(
            ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/lib/projection.ts'])
          )
          const current = readFileSync(
            'apps/desktop/src/main/lib/legacy/HistoryManager.entry.ts',
            'utf8'
          )
          const serviceBase = yield* spawner.string(
            ChildProcess.make('git', [
              'show',
              '1427e7aa:apps/desktop/src/main/ipc/services/history-service.ts'
            ])
          )
          const serviceCurrent = readFileSync(
            'apps/desktop/src/main/ipc/legacy/History.entry.ts',
            'utf8'
          )
          const decoratorSource = readFileSync(
            'node_modules/electron-ipc-decorator/dist/index.cjs',
            'utf8'
          )
          const registrarSource = readFileSync('apps/desktop/src/main/legacy/registrar.ts', 'utf8')
          const original = new Error('history host failure')
          for (const failure of [
            '',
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
            'reject-remove'
          ]) {
            for (const holdStage of ['', 'log', 'remove']) {
              const observe = async (native: boolean) => {
                const trace: unknown[] = []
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
                  const io = (name: string, ...args: unknown[]) => {
                    trace.push([name, ...args])
                    if (failure === name) {
                      throw original
                    }
                  }
                  const held = Promise.withResolvers<void>()
                  let entered = false
                  const provider = <Value>(name: string, value: Value): Promise<Value> => {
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
                    return Promise.resolve(value)
                  }
                  const queue = {
                    get: (id: string) => {
                      io('get', id)
                      return rows.find((row) => row.id === id)
                    },
                    list: (query: { cursor: string | null; status?: string }) => {
                      io('list', query)
                      const matching = rows.filter(
                        (row) => query.status === undefined || row.status === query.status
                      )
                      const offset = Number(query.cursor ?? 0)
                      return {
                        tasks: matching.slice(offset, offset + 2),
                        nextCursor: offset + 2 < matching.length ? String(offset + 2) : null
                      }
                    },
                    getTaskLog: (id: string) => {
                      io('log', id)
                      return provider('log', id === 'subtitle' ? null : 'persisted log')
                    },
                    removeFromHistory: (id: string) => {
                      io('remove', id)
                      return provider('remove', undefined)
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
                  const manager = load<{ historyManager: HistoryApi }>(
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
                        return ManagedRuntime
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
                              warn: (message: string, metadata: unknown) =>
                                io('warn', message, metadata)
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
                        return { deleteTranscriptsForDownload: (id: string) => io('cleanup', id) }
                      }
                      throw new Error(`Unexpected history dependency: ${id}`)
                    }
                  ).historyManager
                  const registrations: string[] = []
                  const handlers: Record<
                    string,
                    (event: { sender: object }, ...args: unknown[]) => unknown
                  > = {}
                  const output = {
                    ...console,
                    error: (...args: unknown[]) => trace.push(['console.error', ...args])
                  }
                  const ipcMain = {
                    handle: (
                      channel: string,
                      handler: (event: { sender: object }, ...args: unknown[]) => unknown
                    ) => {
                      registrations.push(channel)
                      handlers[channel] = handler
                    }
                  }
                  const decorator = load(
                    decoratorSource,
                    {
                      IpcService: class {},
                      IpcMethod: unavailable
                    },
                    (id) => {
                      if (id === 'electron') {
                        return { ipcMain }
                      }
                      throw new Error(`Unexpected decorator dependency: ${id}`)
                    },
                    output
                  )
                  const registrar = load(
                    registrarSource,
                    { registerLegacy: unavailable },
                    (id) => {
                      if (id === 'electron') {
                        return { ipcMain }
                      }
                      throw new Error(`Unexpected registrar dependency: ${id}`)
                    },
                    output
                  )
                  type Service = {
                    [Key in keyof HistoryApi]: (
                      context: unknown,
                      ...args: Parameters<HistoryApi[Key]>
                    ) => ReturnType<HistoryApi[Key]>
                  }
                  const serviceModule = load<{ HistoryService: new () => Service }>(
                    native ? serviceCurrent : serviceBase,
                    {
                      get HistoryService(): new () => Service {
                        throw new Error('Missing HistoryService export')
                      }
                    },
                    (id) => {
                      if (id === 'electron-ipc-decorator') {
                        return decorator
                      }
                      if (id === '../../legacy/registrar') {
                        return registrar
                      }
                      if (
                        id === '../../lib/history-manager' ||
                        id === '../../lib/legacy/HistoryManager.entry'
                      ) {
                        return { historyManager: manager }
                      }
                      throw new Error(`Unexpected history service dependency: ${id}`)
                    },
                    output
                  )
                  const service = new serviceModule.HistoryService()
                  const duplicate = new serviceModule.HistoryService()
                  expect(duplicate).not.toBe(service)
                  expect(registrations).toHaveLength(8)
                  const event = { sender: {} }
                  const call = <Key extends keyof HistoryApi>(
                    key: Key,
                    ...args: Parameters<HistoryApi[Key]>
                  ): unknown => {
                    if (route === 'channel') {
                      const handler = handlers[`history.${key}`]
                      expect(handler).toBeDefined()
                      return handler(event, ...args)
                    }
                    return service[key]({ sender: event.sender, event }, ...args)
                  }
                  const api: HistoryApi =
                    route === 'manager'
                      ? manager
                      : {
                          getHistory: () => call('getHistory'),
                          getHistoryById: (id) => call('getHistoryById', id),
                          getHistoryCount: () => call('getHistoryCount'),
                          hasHistoryForUrl: (url) => manager.hasHistoryForUrl(url),
                          addHistoryItem: (item) => call('addHistoryItem', item),
                          removeHistoryItem: (id) => call('removeHistoryItem', id),
                          removeHistoryItems: (ids) => call('removeHistoryItems', ids),
                          removeHistoryByPlaylistId: (id) => call('removeHistoryByPlaylistId', id),
                          clearHistory: () => call('clearHistory')
                        }
                  const shape = {
                    registrations,
                    service: {
                      own: Object.keys(service),
                      prototype: Object.getOwnPropertyNames(Object.getPrototypeOf(service)),
                      constructor: service.constructor.name
                    },
                    own: Object.keys(api),
                    prototype: Object.getOwnPropertyNames(Object.getPrototypeOf(api)),
                    constructor: api.constructor.name
                  }
                  trace.length = 0
                  let result: unknown
                  let error: unknown
                  let syncFailure = false
                  let settled = false
                  const invoked = Effect.runSyncExit(
                    Effect.try({ try: () => invoke(api), catch: (failure) => failure })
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
                        (value) => {
                          result = value
                          settled = true
                          trace.push(['resolved'])
                        },
                        (failure) => {
                          error = failure
                          settled = true
                          trace.push(['rejected', failure])
                        }
                      )
                    } else {
                      result = value
                      settled = true
                      trace.push(['sync-result'])
                    }
                  }
                  for (let tick = 0; tick < 32; tick += 1) {
                    trace.push(['tick', tick])
                    await Promise.resolve()
                    if (tick === 3) {
                      trace.push(['release', entered])
                      held.resolve()
                    }
                  }
                  expect(settled).toBe(true)
                  if (error !== undefined) {
                    expect(error).toBe(original)
                  }
                  const remaining = handle
                    .prepare('SELECT id FROM download_history ORDER BY rowid')
                    .all()
                  return {
                    trace: ordered(trace),
                    result: ordered(result),
                    error,
                    syncFailure,
                    shape,
                    remaining
                  }
                } finally {
                  DbLegacy.releaseHandle(handle)
                  handle.close()
                }
              }
              const expected = yield* observeBaseHistory(() => observe(false))
              const actual = yield* observeBaseHistory(() => observe(true))
              expect(actual, `${method}/${failure}/${holdStage}`).toStrictEqual(expected)
            }
          }
        })
      )
    }
  }
})
