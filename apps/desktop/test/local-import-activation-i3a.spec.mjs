import { readFileSync } from 'node:fs'
import * as paths from 'node:path'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import { cookieSourcesFromArgs } from '@vidbee/downloader-core/yt-dlp-args'
import * as QueueProjection from '@vidbee/task-queue/projection'
import * as QueueTypes from '@vidbee/task-queue/types'
import * as LegacyRuntime from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as S from 'effect/Schema'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import * as NativeProjection from '../src/main/lib/DownloadProjection.program'
import * as LocalImportLayer from '../src/main/lib/LocalImport.layer'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver'
import { DownloadHistoryItem as HistoryObservation } from '../src/shared/Downloads.model'
import { observeBaseHistory } from './HistoryOracle.driver'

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
const loadModule = (source, seed, require2) => {
  const module = { exports: seed }
  vm.compileFunction(transformSync(source, { loader: 'ts', format: 'cjs' }).code, [
    'module',
    'exports',
    'require',
    'process'
  ])(module, module.exports, require2, process)
  return module.exports
}
const nativeEntrySource = readFileSync(
  'apps/desktop/src/main/lib/legacy/LocalImport.entry.ts',
  'utf8'
)
const guardedSource = readFileSync('apps/desktop/src/main/lib/import-local-media.ts', 'utf8')
const registrySource = readFileSync(
  'apps/desktop/src/main/lib/legacy/DownloadsActivationRegistry.ts',
  'utf8'
)
let selectedCalls = 0
let forwardedInput
let selectedProjection
const load = (source, seed, require2) => {
  const loaded = loadModule(source, seed, require2)
  if (source !== nativeEntrySource) {
    return loaded
  }
  const registry = loadModule(registrySource, {}, () => {
    throw new Error('Registry must stay inert')
  })
  const unavailable = () => {
    throw new Error('Unrelated activation family invoked')
  }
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
      history: {
        getHistory: unavailable,
        getHistoryCount: unavailable,
        hasHistoryForUrl: unavailable,
        addHistoryItem: unavailable,
        detail: unavailable,
        finishDetail: unavailable,
        deleteLegacy: unavailable,
        unique: unavailable,
        terminalTasks: unavailable,
        terminal: unavailable
      },
      localImport: (...args) => {
        selectedCalls += 1
        expect(args[0]).toBe(forwardedInput)
        return loaded.localImportCursor(...args)
      },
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
  return loadModule(guardedSource, seed, (id) => {
    if (id === './legacy/DownloadsActivationRegistry') {
      return registry
    }
    if (id === './projection') {
      return selectedProjection
    }
    if (id === '@vidbee/task-queue-legacy') {
      return QueueTypes
    }
    return require2(id)
  })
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
const fixture = (request) => ({
  id: request.output.filePath,
  kind: request.input.kind,
  parentId: null,
  input: request.input,
  output: request.output,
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
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 1
})
it.layer(NodeServices.layer)((it2) => {
  for (const fault of ['error', 'opaque-object', 'scalar', 'symbol']) {
    it2.effect(
      `compares selected local-import guards and post-loop caller against git f28d553c through final settlement: ${fault}`,
      Effect.fnUntraced(function* () {
        const spawner = yield* ChildProcessSpawner
        const source = yield* spawner.string(
          ChildProcess.make('git', [
            'show',
            'f28d553c:apps/desktop/src/main/lib/import-local-media.ts'
          ])
        )
        const projectionSource = yield* spawner.string(
          ChildProcess.make('git', ['show', 'f28d553c:apps/desktop/src/main/lib/projection.ts'])
        )
        const current = readFileSync(
          'apps/desktop/src/main/lib/legacy/LocalImport.entry.ts',
          'utf8'
        )
        const original =
          fault === 'error'
            ? new Error('import provider failure')
            : fault === 'opaque-object'
              ? Object.freeze({ reason: 'import provider failure' })
              : fault === 'scalar'
                ? 'import provider failure'
                : Symbol('import provider failure')
        let trace = []
        let rows = []
        let failure = ''
        let stage = ''
        let hold
        let enteredHold = false
        let providerKind = 'promise'
        let activeImport
        let reentered = false
        let reentryWork
        const fulfilled = (name, value) => {
          if (failure === `getter-${name}`) {
            return Object.defineProperty({}, 'then', {
              get() {
                trace.push(['then-getter', name])
                throw original
              }
            })
          }
          return providerKind === 'promise'
            ? Promise.resolve(value)
            : Object.defineProperty({}, 'then', {
                value: (resolve) => {
                  trace.push(['thenable', name])
                  resolve(value)
                }
              })
        }
        const io = (name, ...args) => {
          trace.push([name, ...args])
          if (failure === name) {
            throw original
          }
        }
        const queue = {
          list(query) {
            expect(this).toBe(queue)
            io('list', query)
            return { tasks: rows, nextCursor: null }
          },
          get(id) {
            expect(this).toBe(queue)
            io('get', id)
            return rows.find((row) => row.id === id)
          },
          importCompleted(request) {
            expect(this).toBe(queue)
            io('import', request)
            if (failure === 'reentry' && !reentered) {
              reentered = true
              reentryWork = activeImport({ paths: [], queue, store }).then((value) => {
                trace.push(['reentry-result', value])
              })
            }
            rows.push(fixture(request))
            const value = { id: request.output.filePath, created: true }
            if (stage === 'import' && hold) {
              enteredHold = true
              return hold.promise.then(() => value)
            }
            return fulfilled('import', value)
          }
        }
        const store = {}
        const enqueueTranscription = (request) => {
          expect(request.queue).toBe(queue)
          expect(request.store).toBe(store)
          io('enqueue', request)
          if (stage === 'enqueue' && hold) {
            enteredHold = true
            return hold.promise
          }
          return fulfilled('enqueue', void 0)
        }
        const projection = load(
          projectionSource,
          {
            projectTaskForRendererHistory: () => {
              throw new Error('Missing immutable projector')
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
            throw new Error(`Unexpected base projection dependency: ${id}`)
          }
        )
        const fs = {
          existsSync: (path) => {
            io('exists', path)
            return !path.includes('missing')
          },
          statSync: (path) => {
            io('stat', path)
            return { size: path.includes('empty') ? 0 : 42 }
          }
        }
        const base = load(
          source,
          {
            importLocalMediaFiles: () => {
              throw new Error('Missing immutable importer')
            }
          },
          (id) => {
            if (id === 'node:fs') {
              return fs
            }
            if (id === 'node:path') {
              return paths
            }
            if (id === '@vidbee/task-queue-legacy') {
              return QueueTypes
            }
            if (id === '@vidbee/transcription-legacy') {
              return { enqueueTranscription }
            }
            if (id === './projection') {
              return projection
            }
            throw new Error(`Unexpected base import dependency: ${id}`)
          }
        )
        selectedProjection = projection
        const connected = load(
          current,
          {
            importLocalMediaFiles: () => {
              throw new Error('Missing connected importer')
            }
          },
          (id) => {
            if (id === 'node:fs') {
              return fs
            }
            if (id === 'node:path') {
              return paths
            }
            if (id === '@vidbee/task-queue-legacy/runtime') {
              return LegacyRuntime
            }
            if (id === '@vidbee/transcription-legacy') {
              return { enqueueTranscription }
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
            if (id === '../LocalImport.layer') {
              return LocalImportLayer
            }
            if (id === '../MediaFiles.driver') {
              return MediaFiles
            }
            if (id === '../DownloadProjection.program') {
              return NativeProjection
            }
            if (id === '../social-media-file') {
              return {
                resolveLegacySocialMediaFile: () => {
                  io('social')
                  return null
                }
              }
            }
            throw new Error(`Unexpected connected import dependency: ${id}`)
          }
        )
        expect(connected.importLocalMediaFiles.name).toBe(base.importLocalMediaFiles.name)
        expect(connected.importLocalMediaFiles.length).toBe(base.importLocalMediaFiles.length)
        expect(Object.keys(connected)).toEqual(Object.keys(base))
        const callerSource = yield* spawner.string(
          ChildProcess.make('git', [
            'show',
            'f28d553c:apps/desktop/src/main/lib/transcript-host.ts'
          ])
        )
        const currentCallerSource = readFileSync(
          'apps/desktop/src/main/lib/legacy/transcript-host.ts',
          'utf8'
        )
        const callerFor = (text, api) => {
          const source = text.replace(
            'const legacyImportLocalMediaForTranscription =',
            'export const importLocalMediaForTranscription ='
          )
          const start = source.indexOf('export const importLocalMediaForTranscription =')
          const end = source.indexOf('\n/**', start)
          if (start < 0 || end < 0) {
            throw new Error('Missing transcript import caller')
          }
          const module = { exports: {} }
          vm.compileFunction(
            transformSync(source.slice(start, end), { loader: 'ts', format: 'cjs' }).code,
            [
              'module',
              'exports',
              'importLocalMediaFiles',
              'getDesktopTaskQueueRef',
              'getTranscriptStore',
              'readUiLanguage',
              'readActiveAsrTier',
              'settingsManager',
              'broadcastTranscript',
              'getTranscriptSnapshot'
            ]
          )(
            module,
            module.exports,
            (input) => {
              forwardedInput = input
              return Reflect.apply(api.importLocalMediaFiles, Object.freeze({ foreign: true }), [
                input
              ])
            },
            () => queue,
            () => store,
            () => '',
            () => 'quality',
            { get: (key) => (key === 'transcriptionProvider' ? 'cloud' : 'model') },
            (snapshot) => io('broadcast', snapshot),
            (id) => {
              io('snapshot', id)
              return { id }
            }
          )
          const caller = module.exports.importLocalMediaForTranscription
          if (!caller) {
            throw new Error('Missing compiled transcript import caller')
          }
          return caller
        }
        const baseCaller = callerFor(callerSource, base)
        const connectedCaller = callerFor(currentCallerSource, connected)
        const exercise = async (invoke, selected, api) => {
          trace = []
          spans.length = 0
          rows = [
            fixture({
              input: { kind: 'video', url: 'file:///fixture/reuse.mp4' },
              output: { filePath: '/fixture/reuse.mp4', size: 42, durationMs: null, sha256: null }
            })
          ]
          hold = stage ? Promise.withResolvers() : void 0
          enteredHold = false
          reentered = false
          reentryWork = void 0
          activeImport = (input) => {
            forwardedInput = input
            return Reflect.apply(api.importLocalMediaFiles, Object.freeze({ reentry: true }), [
              input
            ])
          }
          let inputPaths = selected
          if (selected.iteratorMode) {
            inputPaths = [...selected]
            inputPaths[Symbol.iterator] = () => {
              const iterator = Array.prototype[Symbol.iterator].call(selected)
              return {
                get next() {
                  trace.push(['iterator-next-lookup'])
                  return () => {
                    trace.push(['iterator-next'])
                    if (selected.iteratorMode === 'next-throw') {
                      throw original
                    }
                    return iterator.next()
                  }
                },
                return() {
                  trace.push(['iterator-close'])
                  if (selected.iteratorMode === 'return-throw') {
                    throw Symbol('secondary close failure')
                  }
                  return { done: true }
                }
              }
            }
          }
          const pending = invoke(inputPaths)
          trace.push(['returned'])
          let settled = false
          const caller = pending.then(
            (result2) => {
              settled = true
              trace.push(['settled', result2])
              return result2
            },
            (error) => {
              settled = true
              expect(error).toBe(original)
              trace.push(['rejected', error])
              return error
            }
          )
          for (let turn = 0; !settled; turn += 1) {
            trace.push(['turn', turn])
            if (turn >= 4 && hold && enteredHold) {
              enteredHold = false
              if (failure === 'held') {
                hold.reject(original)
              } else {
                hold.resolve()
              }
            }
            await Promise.resolve()
          }
          const result = await caller
          if (reentryWork) {
            await reentryWork
          }
          if (result instanceof Error) {
            expect(result).toBe(original)
          }
          return { result, trace: [...trace], spans: [...spans], observedRows: rows }
        }
        for (const selected of [
          [],
          ['/fixture/no.txt', '/fixture/missing.mp4', '/fixture/empty.wav'],
          ['/fixture/a.mp4', '/fixture/b.wav', '/fixture/a.mp4'],
          ['/fixture/reuse.mp4', '/fixture/a.mp4'],
          ...['close', 'return-throw', 'next-throw', 'cached-next'].map((iteratorMode) =>
            Object.assign(['/fixture/a.mp4', '/fixture/b.wav'], { iteratorMode })
          )
        ]) {
          for (const fail of [
            '',
            'exists',
            'stat',
            'list',
            'import',
            'enqueue',
            'get',
            'social',
            'snapshot',
            'broadcast',
            'held',
            'reentry',
            'getter-import',
            'getter-enqueue'
          ]) {
            failure = fail
            for (const kind of ['promise', 'thenable']) {
              providerKind = kind
              for (const held of ['', 'import', 'enqueue']) {
                stage = held
                const expected = yield* observeBaseHistory(() =>
                  exercise(baseCaller, selected, base)
                )
                selectedCalls = 0
                const actual = yield* observeBaseHistory(() =>
                  exercise(connectedCaller, selected, connected)
                )
                expect(selectedCalls, 'selected local-import owner must execute').toBeGreaterThan(0)
                if (Array.isArray(actual.result?.imported)) {
                  assertShape(
                    { result: actual.result, rows: actual.observedRows },
                    { result: expected.result, rows: expected.observedRows }
                  )
                  expect(
                    Object.getPrototypeOf(actual.result),
                    'result prototype matches git base'
                  ).toBe(Object.getPrototypeOf(expected.result))
                  expect(Object.getOwnPropertyDescriptors(actual.result)).toStrictEqual(
                    Object.getOwnPropertyDescriptors(expected.result)
                  )
                  expect(actual.trace.find((event) => event[0] === 'settled')[1]).toBe(
                    actual.result
                  )
                  for (const key of ['imported', 'rejected']) {
                    expect(Object.getPrototypeOf(actual.result[key])).toBe(
                      Object.getPrototypeOf(expected.result[key])
                    )
                    expect(Object.getOwnPropertyDescriptors(actual.result[key])).toStrictEqual(
                      Object.getOwnPropertyDescriptors(expected.result[key])
                    )
                  }
                }
                expect(
                  actual,
                  `${selected.join(',')}; failure=${fail}; held=${held}`
                ).toStrictEqual(expected)
              }
            }
          }
        }
      })
    )
  }
})
