import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import * as Tracer from 'effect/Tracer'
import { boundaryCases } from './boundaries.mjs'
import { deferred, finish, lib, loader, queueHarness, turns } from './continuation-harness.mjs'
import { profileCases } from './continuation-profiles.mjs'
import {
  collectAllConsumerErrors,
  collectConsumerErrors,
  collectDiagnosticLines,
  collectLoggedConsumerErrors,
  errorShape,
  recordingLogger
} from './fix1-errors.mjs'
import { mountAcceptanceWitness, validateMounts } from './fix1-mounts.mjs'
import { facade } from './observe.mjs'

let registry
export const installFixRegistry = (value) => {
  registry = value
}
export const fixCases = {
  'FIX1/candidate-mount-compatibility'(mutant) {
    return {
      ...validateMounts(loader({}, mutant)),
      addingDownloadsAccepted: mountAcceptanceWitness()
    }
  },
  'FIX1/delegation-reads-and-acquisitions': (mutant) =>
    boundaryCases['C-facade-turns/services-and-decorators'](mutant, true),
  async 'FIX1/native-player-prefix-settlement'(mutant) {
    const trace = [],
      work = deferred(),
      logger = recordingLogger(trace),
      load = loader(
        {
          'node:fs': { existsSync: () => true },
          electron: { app: { getPath: () => '/fixture/profile' } },
          '../../shared/utils/native-playable': { isNativelyPlayableAudio: () => false },
          '../utils/logger': { scopedLoggers: { player: logger } },
          './ffmpeg-manager': {
            ffmpegManager: { ensureInitialized: async () => {}, getPath: () => '/ffmpeg' }
          },
          './playable-media': { preparePlayableMedia: () => work.promise }
        },
        mutant
      ),
      api = load(`${lib}player-host.ts`),
      host = api.getPlayerHost(),
      pending = host.attach({ filePath: '/fixture/media.mkv' })
    await turns()
    const clocks = []
    for (const method of ['detach', 'dispose']) {
      let settled = false
      const p = host[method]().then(() => {
        settled = true
      })
      clocks.push({ method, point: 'return', generation: host.attachGeneration, settled })
      for (let turn = 0; turn < 4; turn++) {
        await Promise.resolve()
        clocks.push({ method, turn, generation: host.attachGeneration, settled })
      }
      await p
    }
    work.resolve({ playablePath: '/fixture/prepared.mp4', mode: 'remux' })
    return { clocks, value: await pending, trace, sameOwner: api.getPlayerHost() === host }
  },
  async 'FIX1/native-error-identity-and-prototypes'(mutant) {
    const rows = []
    class NativeFailure extends Error {
      constructor() {
        super('native sentinel', {
          cause: Object.assign(new Error('root cause'), { code: 'EROOT' })
        })
        this.code = 'ENATIVE'
      }
    }
    for (const mode of [
      'child-error',
      'stdout-error',
      'stderr-error',
      'abort',
      'limit',
      'exit',
      'empty',
      'spawn-throw',
      'pre-abort'
    ]) {
      const original = new NativeFailure(),
        child = new EventEmitter(),
        signal = new AbortController()
      Object.assign(child, {
        pid: 42,
        exitCode: null,
        signalCode: null,
        stdout: new EventEmitter(),
        stderr: new EventEmitter()
      })
      if (mode === 'pre-abort') {
        signal.abort(original)
      }
      const load = loader(
        {
          'node:child_process': {
            spawn: () => {
              if (mode === 'spawn-throw') {
                throw original
              }
              return child
            }
          },
          '@vidbee/task-queue-legacy/process': {
            backgroundChildSpawnOptions: () => ({}),
            lowerChildPriority: () => {},
            killProcessTree: () => {}
          }
        },
        mutant
      )
      const pending = load(`${lib}yt-dlp-metadata-command.ts`)
        .runYtDlpMetadataCommand('fixture', [], signal.signal)
        .then(
          (value) => ({ value }),
          (error) => {
            if (
              ['child-error', 'stdout-error', 'stderr-error', 'spawn-throw', 'pre-abort'].includes(
                mode
              )
            ) {
              assert.equal(error, original, 'Metadata must reject the original object')
            }
            return { error: errorShape(error), original: error === original }
          }
        )
      if (mode === 'child-error') {
        child.emit('error', original)
      } else if (mode === 'stdout-error') {
        child.stdout.emit('error', original)
      } else if (mode === 'stderr-error') {
        child.stderr.emit('error', original)
      } else if (mode === 'abort') {
        signal.abort()
      } else if (mode === 'limit') {
        child.stdout.emit('data', Buffer.alloc(64 * 1024 * 1024 + 1))
      } else if (mode === 'exit') {
        child.stderr.emit('data', Buffer.from('exact stderr'))
        child.exitCode = 7
        child.emit('close', 7)
      } else if (mode === 'empty') {
        child.exitCode = 0
        child.emit('close', 0)
      }
      rows.push({ mode, result: await pending })
    }
    const share = loader({ electron: { nativeImage: {} } }, mutant)(`${lib}share-image-split.ts`)
    for (const count of [0, -1, 1.5, Number.NaN]) {
      try {
        share.shareImageSlices(
          600,
          3000,
          {
            width: 300,
            height: 1500,
            padding: 20,
            footerTop: 1470,
            safeBreaks: [],
            preferredBreaks: []
          },
          count
        )
        assert.fail('Invalid image count accepted')
      } catch (error) {
        rows.push({ count, error: errorShape(error) })
      }
    }
    const original = new NativeFailure(),
      history = loader(
        {
          '@vidbee/task-queue-legacy': {
            isLibraryTaskKind: () => true,
            isMediaTaskKind: () => true
          },
          '../utils/logger': { scopedLoggers: { engine: recordingLogger([]) } },
          './projection': { projectTaskForRendererHistory: (task) => ({ id: task.id }) },
          './database': {},
          './task-queue-host': {
            getDesktopTaskQueue: () => ({
              get: () => ({ id: 'history', status: 'completed' }),
              getTaskLog: () => Promise.reject(original)
            })
          },
          './transcript-host': {}
        },
        mutant
      )(`${lib}history-manager.ts`).historyManager
    try {
      await history.getHistoryById('history')
      assert.fail('Queue log rejection swallowed')
    } catch (error) {
      assert.equal(error, original, 'History log must reject its original object')
      rows.push({ historyError: errorShape(error) })
    }
    return rows
  },
  async 'FIX1/error-consumer-census'(mutant) {
    const rows = []
    for (const [name, run] of Object.entries(registry)) {
      if (
        name.startsWith('FIX1/') ||
        name.startsWith('FIX2/') ||
        name === 'B/current-mounted-capability-evidence'
      ) {
        continue
      }
      const errors = await collectConsumerErrors(() => run(mutant))
      rows.push({ name, errors })
    }
    return rows
  },
  async 'FIX1/logged-error-consumer-census'(mutant, collector = collectLoggedConsumerErrors) {
    const rows = []
    for (const [name, run] of Object.entries(registry)) {
      if (name.startsWith('FIX1/') || name.startsWith('FIX2/')) {
        continue
      }
      rows.push({ name, errors: await collector(() => run(mutant)) })
    }
    return rows
  },
  'FIX1/rejection-and-logger-error-census': (mutant) =>
    fixCases['FIX1/logged-error-consumer-census'](mutant, collectAllConsumerErrors),
  async 'FIX1/diagnostic-line-census'(mutant) {
    const rows = []
    for (const [name, run] of Object.entries(registry)) {
      if (name.startsWith('FIX1/') || name.startsWith('FIX2/')) {
        continue
      }
      rows.push({ name, lines: await collectDiagnosticLines(() => run(mutant)) })
    }
    return rows
  },
  async 'FIX1/hydration-diagnostics'(mutant) {
    const trace = [],
      logger = recordingLogger(trace),
      original = Object.assign(new Error('probe failed', { cause: new Error('cause sentinel') }), {
        code: 'EPROBE'
      }),
      load = loader(
        {
          '../utils/logger': { scopedLoggers: { download: logger } },
          './yt-dlp-info': {
            fetchVideoInfo: async () => {
              throw original
            }
          }
        },
        mutant
      ),
      options = { url: 'https://fixture.invalid/video' },
      api = load(`${lib}download-metadata.ts`),
      pending = api.hydrateDownloadMetadata(options)
    trace.push({ point: 'return' })
    const result = await pending
    trace.push({ point: 'settled', sameOptions: result === options })
    return trace
  },
  async 'FIX1/profile-span-names-and-counts'(mutant) {
    const trace = [],
      tracer = Tracer.make({
        span(options) {
          trace.push({
            event: 'start',
            name: options.name,
            parent: options.parent._tag === 'Some' ? options.parent.value.name : undefined
          })
          const span = Tracer.nativeTracer.span(options),
            end = span.end.bind(span)
          span.end = (...args) => {
            trace.push({ event: 'end', name: options.name, exit: args[1]?._tag })
            return end(...args)
          }
          return span
        }
      })
    await profileCases['C/native-profile-inventory-map-save-download'](mutant, false, false, tracer)
    assert(trace.length > 0, 'Real tracer must receive profile spans')
    return trace
  },
  async 'FIX1/poster-empty-before-valid'(mutant) {
    const rows = []
    for (const names of [
      ['a-empty.jpg', 'z-valid.mp4'],
      ['a-directory.jpg', 'b-failed.jpg', 'z-valid.mp4'],
      ['a-empty.jpg', 'b-failed.jpg', 'z-valid.mp4']
    ]) {
      const trace = [],
        api = loader(
          {
            'node:fs/promises': {
              readdir: async () => names,
              stat: async (path) => {
                trace.push(['stat', path])
                if (path.includes('failed')) {
                  throw Object.assign(new Error('stat failed'), { code: 'EIO' })
                }
                return {
                  isFile: () => !path.includes('directory'),
                  size: path.includes('empty') ? 0 : 12,
                  mtimeMs: 1
                }
              }
            }
          },
          mutant
        )(`${lib}local-poster-args.ts`)
      rows.push({ names, result: await api.resolvePosterSource({ directory: '/fixture' }), trace })
    }
    return rows
  },
  'FIX1/history-stable-ties'(mutant) {
    const tasks = ['z', 'a', 'm'].map((id) => ({
        id,
        kind: 'video',
        status: 'completed',
        input: { url: id },
        createdAt: 10
      })),
      calls = [],
      api = loader(
        {
          '@vidbee/task-queue-legacy': {
            isLibraryTaskKind: () => true,
            isMediaTaskKind: () => true
          },
          '../utils/logger': { scopedLoggers: { engine: recordingLogger(calls) } },
          './projection': {
            projectTaskForRendererHistory: (t) => ({
              id: t.id,
              downloadedAt: 10,
              completedAt: undefined
            })
          },
          './database': {},
          './task-queue-host': {
            getDesktopTaskQueue: () => ({
              list: (args) => {
                calls.push(['list', args])
                return {
                  tasks: args.cursor ? tasks.slice(2) : tasks.slice(0, 2),
                  nextCursor: args.cursor ? null : 'page2'
                }
              }
            })
          },
          './transcript-host': {}
        },
        mutant
      )(`${lib}history-manager.ts`).historyManager
    return { history: api.getHistory(), calls }
  },
  async 'FIX1/queue-facade-ipc-progress-delivery'(mutant) {
    const h = queueHarness(mutant),
      projection = h.load(`${lib}projection.ts`),
      f = facade(mutant, { ready: true, queue: h.queue, projection }),
      raw = [],
      ipc = [],
      timers = []
    f.engine.on('download-progress', (id, progress) => raw.push({ id, progress }))
    await f.engine.cancelDownload('absent')
    f.engine.getActiveDownloads()
    const index = 'apps/desktop/src/main/index.ts',
      load = loader(
        {
          $setTimeout: (fn, ms) => {
            const timer = { fn, ms }
            timers.push(timer)
            return timer
          }
        },
        mutant,
        (source, path) =>
          path === index
            ? `import {createKeyedCoalescer,LOG_IPC_INTERVAL_MS,PROGRESS_IPC_INTERVAL_MS} from './lib/ipc-coalescer';export function wire(downloadEngine,sendToRenderer){${source.slice(source.indexOf('const progressIpc ='), source.indexOf('const createDownloadId ='))};setupDownloadEvents()}`
            : source
      )
    load.inRealm('(host=>{globalThis.clearTimeout=host})')((timer) => {
      const i = timers.indexOf(timer)
      if (i >= 0) {
        timers.splice(i, 1)
      }
    })
    load(index).wire(f.engine, (...args) => ipc.push(args))
    await h.queue.start()
    await h.queue.add({
      id: 'delivery',
      input: { kind: 'video', url: 'https://fixture.invalid/video', title: 'fixture' }
    })
    await turns()
    assert.equal(h.runs.length, 1)
    const run = h.runs[0],
      p = {
        percent: 0.25,
        bytesDownloaded: 25,
        bytesTotal: 100,
        speedBps: 10,
        etaMs: 7500,
        ticks: 1
      }
    run.events.onProgress({ ...run.ctx, progress: p, enteredProcessing: false })
    await turns()
    const beforeFlush = {
      raw: [...raw],
      ipc: [...ipc],
      queryConsumer: f.engine.getActiveDownloads()
    }
    for (const timer of [...timers]) {
      timer.fn()
    }
    run.events.onProgress({
      ...run.ctx,
      progress: { ...p, percent: 0.5, ticks: 2 },
      enteredProcessing: false
    })
    await turns()
    finish(run)
    await turns()
    const consumerSnapshot = f.engine.getActiveDownloads()
    // Native service owner is the same facade; its result reflects the actual queue.
    const facadeResult = f.engine.getActiveDownloads()
    await h.queue.stop()
    return { beforeFlush, raw, ipc, facadeResult, consumerSnapshot }
  }
}
