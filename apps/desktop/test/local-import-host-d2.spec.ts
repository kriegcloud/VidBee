import { readFileSync } from 'node:fs'
import * as paths from 'node:path'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import { cookieSourcesFromArgs } from '@vidbee/downloader-core/yt-dlp-args'
import * as QueueProjection from '@vidbee/task-queue/projection'
import type { Task } from '@vidbee/task-queue/Task.model'
import type { ImportCompletedRequest } from '@vidbee/task-queue/TaskQueue.model'
import * as QueueTypes from '@vidbee/task-queue/types'
import * as LegacyRuntime from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as P from 'effect/Predicate'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as S from 'effect/Schema'
import { transformSync } from 'esbuild'
import * as NativeProjection from '../src/main/lib/DownloadProjection.program'
import * as LocalImportLayer from '../src/main/lib/LocalImport.layer'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver'
import { DownloadHistoryItem as HistoryObservation } from '../src/shared/Downloads.model'
import { observeBaseHistory } from './HistoryOracle.driver'

interface Importer {
  importLocalMediaFiles(input: unknown): Promise<unknown>
}
const load = <A>(source: string, seed: A, require: (id: string) => unknown): A => {
  const module = { exports: seed }
  vm.compileFunction(transformSync(source, { loader: 'ts', format: 'cjs' }).code, [
    'module',
    'exports',
    'require',
    'process'
  ])(module, module.exports, require, process)
  return module.exports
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

const fixture = (request: ImportCompletedRequest): Task => ({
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

it.layer(NodeServices.layer)((it) => {
  it.effect(
    'compares warmed compatibility settlement and post-loop caller against the immutable import',
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner
      const source = yield* spawner.string(
        ChildProcess.make('git', [
          'show',
          '1427e7aa:apps/desktop/src/main/lib/import-local-media.ts'
        ])
      )
      const projectionSource = yield* spawner.string(
        ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/lib/projection.ts'])
      )
      const current = readFileSync('apps/desktop/src/main/lib/legacy/LocalImport.entry.ts', 'utf8')
      const original = new Error('import provider failure')
      let trace: unknown[] = []
      let rows: Task[] = []
      let failure = ''
      let stage = ''
      let hold: PromiseWithResolvers<void> | undefined
      let enteredHold = false
      const io = (name: string, ...args: unknown[]) => {
        trace.push([name, ...args])
        if (failure === name) {
          throw original
        }
      }
      const queue = {
        list: (query: unknown) => {
          io('list', query)
          return { tasks: rows, nextCursor: null }
        },
        get: (id: string) => {
          io('get', id)
          return rows.find((row) => row.id === id)
        },
        importCompleted: (request: ImportCompletedRequest) => {
          io('import', request)
          rows.push(fixture(request))
          const value = { id: request.output.filePath, created: true }
          if (stage === 'import' && hold) {
            enteredHold = true
            return hold.promise.then(() => value)
          }
          return Promise.resolve(value)
        }
      }
      const store = {}
      const enqueueTranscription = (request: { queue: unknown; store: unknown }) => {
        expect(request.queue).toBe(queue)
        expect(request.store).toBe(store)
        io('enqueue', request)
        if (stage === 'enqueue' && hold) {
          enteredHold = true
          return hold.promise
        }
        return Promise.resolve(undefined)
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
        existsSync: (path: string) => {
          io('exists', path)
          return !path.includes('missing')
        },
        statSync: (path: string) => {
          io('stat', path)
          return { size: path.includes('empty') ? 0 : 42 }
        }
      }
      const base = load<Importer>(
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
      const connected = load<Importer>(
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
            return ManagedRuntime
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
      const callerSource = yield* spawner.string(
        ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/lib/transcript-host.ts'])
      )
      const currentCallerSource = readFileSync(
        'apps/desktop/src/main/lib/legacy/transcript-host.ts',
        'utf8'
      )
      const callerFor = (text: string, api: Importer) => {
        const source = text.replace(
          'const legacyImportLocalMediaForTranscription =',
          'export const importLocalMediaForTranscription ='
        )
        const start = source.indexOf('export const importLocalMediaForTranscription =')
        const end = source.indexOf('\n/**', start)
        if (start < 0 || end < 0) {
          throw new Error('Missing transcript import caller')
        }
        const module: {
          exports: { importLocalMediaForTranscription?: (paths: string[]) => Promise<unknown> }
        } = { exports: {} }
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
          api.importLocalMediaFiles,
          () => queue,
          () => store,
          () => '',
          () => 'quality',
          { get: (key: string) => (key === 'transcriptionProvider' ? 'cloud' : 'model') },
          (snapshot: unknown) => io('broadcast', snapshot),
          (id: string) => {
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
      const exercise = async (
        invoke: (paths: string[]) => Promise<unknown>,
        selected: string[]
      ) => {
        trace = []
        rows = [
          fixture({
            input: { kind: 'video', url: 'file:///fixture/reuse.mp4' },
            output: { filePath: '/fixture/reuse.mp4', size: 42, durationMs: null, sha256: null }
          })
        ]
        hold = stage ? Promise.withResolvers<void>() : undefined
        enteredHold = false
        const pending = invoke(selected)
        trace.push(['returned'])
        // Mark the actual transcript caller's settlement after its post-loop publications.
        const caller = pending.then(
          (result) => {
            trace.push(['settled', result])
            return result
          },
          (error) => {
            trace.push(['rejected', error])
            return error
          }
        )
        for (let turn = 0; turn < 24; turn += 1) {
          trace.push(['turn', turn])
          if (turn === 4 && hold && enteredHold) {
            if (failure === 'held') {
              hold.reject(original)
            } else {
              hold.resolve()
            }
          }
          await Promise.resolve()
        }
        const result = await caller
        if (result instanceof Error) {
          expect(result).toBe(original)
        }
        return { result, trace: [...trace] }
      }
      for (const selected of [
        [],
        ['/fixture/no.txt', '/fixture/missing.mp4', '/fixture/empty.wav'],
        ['/fixture/a.mp4', '/fixture/b.wav', '/fixture/a.mp4'],
        ['/fixture/reuse.mp4', '/fixture/a.mp4']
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
          'held'
        ]) {
          failure = fail
          for (const held of ['', 'import', 'enqueue']) {
            stage = held
            const expected = yield* observeBaseHistory(() => exercise(baseCaller, selected))
            const actual = yield* observeBaseHistory(() => exercise(connectedCaller, selected))
            expect(
              ordered(actual),
              `${selected.join(',')}; failure=${fail}; held=${held}`
            ).toStrictEqual(ordered(expected))
          }
        }
      }
    })
  )
})
