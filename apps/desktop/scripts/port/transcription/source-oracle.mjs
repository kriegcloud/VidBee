import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Scope from 'effect/Scope'
import { root, sourceLoader } from '../../../../../scripts/desktop-foundation/source-harness.mjs'

export const main = 'apps/desktop/src/main/'
export const servicePath = `${main}ipc/services/transcript-service.ts`
export const registrarPath = path.relative(
  root,
  createRequire(import.meta.url).resolve('electron-ipc-decorator')
)
export const forwarderRegistrarPath = `${main}legacy/registrar.ts`

// Historical recordings construct the decorated service. Candidate runs install
// the production positional forwarders through the same Electron handle double.
const registerTranscript = (load, inspect) => {
  const service = load(servicePath)
  if (service.registerTranscriptForwarders !== undefined) {
    inspect?.(service.transcriptForwarders)
    return service.registerTranscriptForwarders()
  }
  inspect?.(service.TranscriptService.prototype)
  return new service.TranscriptService()
}

const options = { downloadId: 'media', tier: 'tier', key: 'caption:en', speakerCount: 2 }
const patch = { downloadId: 'media', segmentId: 'caption', text: '', speakerId: null, startMs: -0 }
const paths = { paths: ['/fixture/clip.wav', '/fixture/next.wav'] }

export const operations = [
  ['getCloudModels', 'loadCloudTranscriptionModels', true, [[]]],
  ['getForDownload', 'getTranscriptSnapshot', false, [['media']]],
  ['getDetail', 'readTranscriptDetail', false, [['media']]],
  ['getPlaybackCues', 'readTranscriptPlaybackCues', false, [['media']]],
  ['getSourceCues', 'readTranscriptSourceCues', false, [[options]]],
  ['getStatusMap', 'getTranscriptStatusMap', false, [[]]],
  ['importLocal', 'importLocalMediaForTranscription', true, [[paths]]],
  [
    'start',
    'startTranscriptionForDownload',
    true,
    [
      [{ downloadId: 'media' }],
      [{ downloadId: 'media', force: undefined, speakerCount: undefined }],
      [{ downloadId: 'media', force: 'true', speakerCount: null }],
      [{ ...options, force: true }]
    ]
  ],
  ['rediarize', 'rediarizeTranscription', true, [[options]]],
  ['selectSource', 'selectTranscriptSource', true, [[options]]],
  ['retry', 'retryTranscription', true, [['media']]],
  ['cancel', 'cancelTranscription', true, [['media']]],
  ['getModelStatus', 'getTranscriptionModelStatus', true, [[]]],
  ['getModelPrepStatus', 'readTranscriptionModelPrep', false, [[]]],
  ['redownloadModels', 'redownloadTranscriptionModels', true, [[]]],
  ['getPartials', 'getTranscriptPartials', false, [['media']]],
  ['ensureTier', 'ensureAsrTier', true, [['tier']]],
  ['setTier', 'setActiveAsrTier', true, [['tier']]],
  ['deleteTier', 'deleteAsrTier', true, [['tier']]],
  ['cancelTier', 'cancelAsrTier', true, [['tier']]],
  ['upgrade', 'upgradeAndRetranscribe', true, [[options]]],
  ['updateSegment', 'updateTranscriptSegment', false, [[patch], [{ ...patch, endMs: undefined }]]],
  [
    'deleteSegments',
    'deleteTranscriptSegments',
    false,
    [[{ ...options, segmentIds: ['caption', 'next'] }]]
  ],
  [
    'insertSegment',
    'insertTranscriptSegment',
    false,
    [[{ ...options, atMs: -0, beforeId: null, text: '' }]]
  ],
  [
    'exportVideo',
    'exportVideoWithSubtitles',
    true,
    [[{ defaultFileName: 'out', mode: 'soft', sourcePath: '/fixture/media', subtitleText: 'cue' }]]
  ],
  ['cancelVideoExport', 'cancelVideoSubtitleExport', false, [[]]]
]

// Preserve own-key order and presence across the recording's JSON representation.
export function observe(value) {
  if (value === undefined) {
    return ['undefined']
  }
  if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) {
    return ['number', Object.is(value, -0) ? '-0' : String(value)]
  }
  if (Array.isArray(value)) {
    return ['array', Array.from(value, observe)]
  }
  if (value && typeof value === 'object') {
    return ['object', Object.keys(value).map((key) => [key, observe(value[key])])]
  }
  return value
}

export function deferred() {
  const { resolve, reject, promise } = Promise.withResolvers()
  return { resolve, reject, promise }
}

async function invocation(row, args, scenario, transform, supplementalTrace) {
  const [method, primary, isPromise] = row
  const channel = `transcript.${method}`
  const trace = []
  let turn = 0
  const queue = deferred()
  const dependency = deferred()
  const original =
    scenario === 'reject-null'
      ? null
      : Object.assign(new TypeError('fixture original'), { code: 'FIXTURE' })
  const success =
    scenario === 'missing-media'
      ? missingMediaSnapshot(transform, supplementalTrace)
      : {
          listState: 'none',
          sourceFilePath: '/fixture/media',
          record: null,
          retained: undefined
        }
  let loggedError
  const event = { sender: {} }
  const mode = scenario.startsWith('reject')
  let snapshots = 0
  const calls = Object.fromEntries(
    operations.map(([, name]) => [
      name,
      (...forwarded) => {
        trace.push([turn, name, observe(forwarded)])
        if (name === primary && mode) {
          if (isPromise && scenario !== 'reject-sync') {
            return dependency.promise
          }
          throw original
        }
        if (name === primary && isPromise) {
          return dependency.promise
        }
        if (name === 'cancelVideoSubtitleExport') {
          return undefined
        }
        if (name === 'readTranscriptPlaybackCues') {
          return null
        }
        if (['readTranscriptSourceCues', 'getTranscriptPartials'].includes(name)) {
          return []
        }
        if (method === 'getForDownload' && name === primary && snapshots++ > 0) {
          return { ...success, listState: 'completed' }
        }
        if (method === 'getForDownload' && scenario === 'existing' && name === primary) {
          return { ...success, listState: 'completed' }
        }
        return success
      }
    ])
  )
  Object.assign(calls, {
    importCaptionsForFinishedDownload: async (...forwarded) => {
      trace.push([turn, 'importCaptions', observe(forwarded)])
      return scenario === 'import'
    },
    overlayCaptionSpeakersIfNeeded: async (...forwarded) => {
      trace.push([turn, 'overlay', observe(forwarded)])
      if (scenario === 'reject-overlay') {
        throw original
      }
      return scenario === 'existing'
    },
    broadcastTranscript: (snapshot) => trace.push([turn, 'broadcast', observe(snapshot)])
  })
  const handlers = Object.create(null)
  const load = sourceLoader({
    $transform: transform,
    electron: {
      ipcMain: {
        handle: (name, handler) => {
          handlers[name] = handler
        }
      }
    },
    $console: {
      error: (prefix, error) => {
        loggedError = error
        trace.push([turn, 'log', prefix, error === original])
      }
    },
    '../../lib/task-queue-host': {
      startDesktopTaskQueue: () => {
        trace.push([turn, 'queue:start'])
        return queue.promise
      }
    },
    '../../lib/transcript-host': calls,
    '../../lib/cloud-transcription': calls,
    '../../lib/export-video-subtitles': calls,
    $require: (id) => (id === 'electron-ipc-decorator' ? load(registrarPath, true) : undefined)
  })
  const service = registerTranscript(load)
  assert.equal(typeof service.getDetail, 'function')
  assert.deepEqual(
    Object.keys(handlers),
    operations.map(([name]) => `transcript.${name}`)
  )

  let done = false
  function marker() {
    if (done || turn >= 32) {
      return
    }
    turn += 1
    queueMicrotask(marker)
  }
  const result = handlers[channel](event, ...args)
  trace.push([turn, 'invoke returned', typeof result.then])
  queueMicrotask(marker)
  releaseDependencies()
  await result.then(
    (value) => trace.push([turn, 'resolved', observe(value)]),
    (error) => {
      supplementalTrace?.push(['rejected value is logged value', error === loggedError])
      trace.push([
        turn,
        'rejected',
        error === original,
        observe(
          error && {
            name: error.name,
            message: error.message,
            code: error.code
          }
        )
      ])
    }
  )
  done = true
  if (scenario === 'malformed') {
    trace.push(['logged error', observe(loggedError?.name), observe(loggedError?.message)])
  }
  return { scenario, args: observe(args), trace }

  function releaseDependencies() {
    if (scenario === 'reject-queue') {
      queue.reject(original)
    } else {
      queue.resolve()
    }
    if (isPromise) {
      // Attach a rejection handler even for a before-delegation failure.
      dependency.promise.catch(() => {})
      if (mode && scenario !== 'reject-sync') {
        dependency.reject(original)
      } else {
        dependency.resolve(success)
      }
    }
  }
}

export const sourceCases = Object.fromEntries(
  operations.map((row) => {
    const [name, , promise, inputs] = row
    return [
      `invoke-census/${name}`,
      async (transform) => {
        const output = []
        for (const args of inputs) {
          output.push(await invocation(row, args, 'success', transform))
        }
        for (const scenario of [
          'reject-sync',
          'reject-null',
          ...(promise ? ['reject-async'] : [])
        ]) {
          output.push(await invocation(row, inputs[0], scenario, transform))
        }
        if (name === 'getForDownload') {
          for (const scenario of ['import', 'existing', 'reject-overlay', 'reject-queue']) {
            output.push(await invocation(row, inputs[0], scenario, transform))
          }
        }
        return output
      }
    ]
  })
)

function missingMediaSnapshot(transform, supplementalTrace) {
  const { host, state, trace } = hostFixture(transform)
  state.noFile = true
  state.heads = []
  state.active = null
  state.tasks = state.tasks.slice(0, 1)
  const snapshot = host.getTranscriptSnapshot('media')
  supplementalTrace?.push(...trace)
  assert.equal(snapshot.listState, 'none')
  assert.equal(snapshot.sourceFilePath, null)
  return snapshot
}

sourceCases['invoke-census/open-missing-media'] = (transform) =>
  invocation(operations[1], ['media'], 'missing-media', transform)

sourceCases['invoke-census/malformed-source-cues'] = async (transform) => {
  const traces = []
  for (const args of [[null], [undefined], [], [3], ['wrong'], [{}]]) {
    traces.push(await invocation(operations[4], args, 'malformed', transform))
  }
  return traces
}

sourceCases['invoke-census/open-missing-media-host-reads'] = async (transform) => {
  const hostReads = []
  await invocation(operations[1], ['media'], 'missing-media', transform, hostReads)
  return observe(hostReads)
}

sourceCases['invoke-census/malformed-source-cues-error-identity'] = async (transform) => {
  const traces = []
  for (const args of [[null], [undefined], []]) {
    const identity = []
    const call = await invocation(operations[4], args, 'malformed', transform, identity)
    traces.push({ ...call, identity })
  }
  return traces
}

sourceCases['invoke-census/malformed-source-cues-original-error'] = async (transform) => {
  const calls = await malformedSourceCuesErrors(transform)
  return calls.map(({ original }) => original)
}

sourceCases['invoke-census/malformed-source-cues-error-integrity'] = async (transform) => {
  const calls = await malformedSourceCuesErrors(transform)
  return calls.map(({ integrity }) => integrity)
}

async function malformedSourceCuesErrors(transform) {
  const handlers = Object.create(null)
  let active
  const load = sourceLoader({
    $transform: transform,
    $setTimeout: (callback, _delay, ...args) => active.timers.push(() => callback(...args)),
    electron: {
      ipcMain: {
        handle: (name, handler) => {
          handlers[name] = handler
        }
      }
    },
    $console: {
      error: (...args) => {
        const [prefix, error] = args
        const { turn, trace, serviceError, servicePrototype, loggedErrors, logs } = active
        loggedErrors.push(error)
        trace.push([turn, 'log', args.length, prefix, error === serviceError])
        logs.push({
          afterSettlement: active.settled,
          samePrototype: error != null && Object.getPrototypeOf(error) === servicePrototype
        })
      }
    },
    '../../lib/task-queue-host': {},
    '../../lib/transcript-host': {
      readTranscriptSourceCues: (...args) => {
        active.trace.push([active.turn, 'host read', observe(args)])
        return []
      }
    },
    '../../lib/cloud-transcription': {},
    '../../lib/export-video-subtitles': {},
    $require: (id) => (id === 'electron-ipc-decorator' ? load(registrarPath, true) : undefined)
  })
  const service = registerTranscript(load, (forwarders) => {
    const read = forwarders.getSourceCues
    // Observe the synchronous throw before the registrar handles it, without
    // inserting a Promise adapter or replacing the original exception.
    forwarders.getSourceCues = function (context, ...args) {
      active.trace.push([active.turn, 'service entered', observe(args)])
      try {
        return Reflect.apply(read, this, [context, ...args])
      } catch (error) {
        active.serviceError = error
        active.servicePrototype = error == null ? undefined : Object.getPrototypeOf(error)
        active.trace.push([active.turn, 'service threw', error?.name, error?.message])
        throw error
      }
    }
  })
  assert.equal(typeof service.getSourceCues, 'function')

  const traces = []
  for (const args of [[null], [undefined], []]) {
    const call = {
      turn: 0,
      trace: [],
      serviceError: undefined,
      servicePrototype: undefined,
      loggedErrors: [],
      logs: [],
      timers: [],
      settled: false,
      rejectionPrototypeMatches: null
    }
    active = call
    const { trace, loggedErrors } = call
    function marker() {
      if (!call.settled && call.turn < 32) {
        call.turn += 1
        queueMicrotask(marker)
      }
    }
    // Start measuring before the call so an await in the catch cannot get
    // queued ahead of the first marker and look like an immediate rejection.
    queueMicrotask(marker)
    const result = handlers['transcript.getSourceCues']({ sender: {} }, ...args)
    trace.push([call.turn, 'invoke returned', typeof result.then])
    await result.then(
      (value) => {
        trace.push([call.turn, 'resolved', observe(value)])
        call.settled = true
      },
      (error) => {
        const { turn, serviceError, servicePrototype } = call
        call.rejectionPrototypeMatches =
          error != null && Object.getPrototypeOf(error) === servicePrototype
        trace.push([
          turn,
          'rejected',
          error?.name,
          error?.message,
          error === serviceError,
          loggedErrors.map((logged) => error === logged)
        ])
        call.settled = true
      }
    )
    const original = { args: observe(args), trace: [...trace], logCount: loggedErrors.length }
    // Keep this invocation active through a microtask checkpoint and all
    // queued timer callbacks so late logs cannot land on the next call's ledger.
    await new Promise(setImmediate)
    for (const run of call.timers) {
      run()
      await new Promise(setImmediate)
    }
    traces.push({
      original,
      integrity: {
        args: original.args,
        logs: call.logs,
        rejectionPrototypeMatches: call.rejectionPrototypeMatches
      }
    })
  }
  return traces
}

async function turnsUntil(predicate) {
  for (let turn = 0; turn < 100; turn++) {
    if (predicate()) {
      return
    }
    await Promise.resolve()
  }
  assert.fail('Expected host milestone did not occur')
}

function capture(task, trace, name, original) {
  return task.then(
    (value) => trace.push([name, 'returned', observe(value)]),
    (error) =>
      trace.push([
        name,
        'rejected',
        error === original,
        error?.name,
        error?.message,
        observe(error?.code),
        observe(error?.status),
        observe(error?.retryAfterMs)
      ])
  )
}

class FixtureDate extends Date {
  static now() {
    return 1234
  }
}

sourceCases['remote-captions/admission-lifetime'] = (transform) => remoteLifecycle(transform, false)
sourceCases['remote-captions/error-after-timeout'] = (transform) => remoteLifecycle(transform, true)

async function remoteLifecycle(transform, timeoutError) {
  const trace = []
  const processes = []
  const timers = []
  const cleanup = deferred()
  const failure = new Error('directory cleanup')
  let directories = 0
  let holdingCleanup = false
  const { EventEmitter } = await import('node:events')
  const settings = { settingsManager: { getAll: () => ({}), get: () => 'en' } }
  const load = sourceLoader({
    $transform: transform,
    $Date: FixtureDate,
    $setTimeout: (callback, ms) => {
      const timer = {
        callback,
        ms,
        active: true,
        unref() {
          trace.push(['unref', ms])
          return this
        }
      }
      trace.push(['timer', ms])
      timers.push(timer)
      return timer
    },
    'node:fs/promises': {
      mkdtemp: async () => {
        const directory = `/fixture/extract-${++directories}`
        trace.push(['mkdir', directory])
        return directory
      },
      readdir: async () => [],
      rm: async (dir, options) => {
        trace.push(['rm', dir, observe(options)])
        if (dir === '/fixture/extract-1') {
          holdingCleanup = true
          await cleanup.promise
        }
      }
    },
    '../settings.compatibility': settings,
    '../../settings.compatibility': settings,
    './extension-cookies': { applyExtensionCookieSettings: async () => null },
    './command-utils': { buildCaptionExtractArgs: (url, output) => [url, output] },
    '@vidbee/task-queue-legacy/process': {
      lowerChildPriority: () => {},
      readPidStartTime: () => 'process-start'
    },
    './queue-ref': {},
    './ytdlp-manager': {
      ytdlpManager: {
        getInstance: () => ({
          exec(args) {
            const child = new EventEmitter()
            child.ytDlpProcess = {
              pid: 7,
              stderr: new EventEmitter(),
              kill: (signal) => trace.push(['kill', args[1], signal])
            }
            processes.push(child)
            trace.push(['spawn', ...args])
            return child
          }
        })
      }
    }
  })
  const { extractRemoteCaptions } = load(`${main}lib/remote-captions.ts`)
  const { handleExtensionTranscript } = load(`${main}lib/extension-transcript.ts`)
  load(`${main}lib/extension-origin.ts`).configureDevelopmentExtensionOrigins(
    false,
    'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  )
  const { SubtitleDownloadExecutor } = load(`${main}lib/subtitle-download-executor.ts`)
  const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  if (timeoutError) {
    // Occupy both slots. A replacement must enter while the other child is still open.
    let settlements = 0
    const other = capture(extractRemoteCaptions(url), trace, 'other child')
    const contested = capture(extractRemoteCaptions(url), trace, 'timeout then error').then(() => {
      settlements++
      trace.push(['settled', settlements])
    })
    await turnsUntil(() => processes.length === 2)
    timers[1].callback()
    for (let turn = 0; turn < 10; turn++) {
      await Promise.resolve()
    }
    trace.push(['before child events', settlements, trace.filter(([name]) => name === 'rm').length])
    processes[1].emit('error', new Error('fixture native error after timeout'))
    processes[1].emit('close', 1)
    await contested
    await probeAdmission('slot after error cleanup')
    processes[0].emit('close', 1)
    await turnsUntil(() => holdingCleanup)
    cleanup.resolve()
    await other
    return observe(trace)
  }
  const request = {
    method: 'POST',
    headers: {
      origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      authorization: 'Bearer fixture'
    },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(
        JSON.stringify({ sourceUrl: url, requestId: '00000000-0000-4000-8000-000000000001' })
      )
    }
  }
  let response
  await handleExtensionTranscript(
    request,
    {
      setHeader() {},
      writeHead(code) {
        trace.push(['extension status', code])
      },
      end(body) {
        response = JSON.parse(body)
        trace.push(['extension', response.snapshot?.status ?? response.error])
      }
    },
    '/extension/v1/transcript',
    () => true
  )
  assert.equal(response.snapshot?.status, 'running', JSON.stringify(response))
  const finish = deferred()
  new SubtitleDownloadExecutor().run(
    {
      taskId: 'queued-caption',
      attemptId: 'attempt',
      input: { url, options: { languages: ['en'] } }
    },
    {
      onSpawn: (event) => trace.push(['journal', event]),
      onFinish: (event) => {
        trace.push(['subtitle', event])
        finish.resolve()
      }
    }
  )
  await turnsUntil(() => processes.length === 2)
  await probeAdmission('third')
  await capture(
    extractRemoteCaptions(url, { signal: AbortSignal.abort(failure) }),
    trace,
    'pre-abort',
    failure
  )
  timers[0].callback()
  timers[1].callback()
  for (let turn = 0; turn < 10; turn++) {
    await Promise.resolve()
  }
  trace.push([
    'pending before close',
    !holdingCleanup,
    !trace.some(([name]) => name === 'subtitle')
  ])
  timers.find(({ ms }) => ms === 2000).callback()
  processes[0].emit('close', 0)
  await turnsUntil(() => holdingCleanup)
  await probeAdmission('during cleanup')
  cleanup.reject(failure)
  await turnsUntil(() => trace.some(([name]) => name === 'during cleanup'))
  processes[1].emit('close', 0)
  await finish.promise
  const callback = capture(
    extractRemoteCaptions(url, {
      onProcess: () => {
        throw new Error('process callback')
      }
    }),
    trace,
    'callback throws'
  )
  await callback
  trace.push(['callback before child close', processes.at(-1).listenerCount('close')])
  processes.at(-1).emit('close', 0)

  const beforeError = processes.length
  const spawnError = capture(extractRemoteCaptions(url), trace, 'child error')
  await turnsUntil(() => processes.length > beforeError)
  processes.at(-1).emit('error', new Error('fixture native error'))
  await spawnError

  const beforeAbort = processes.length
  const aborted = new AbortController()
  const abortOutcome = capture(
    extractRemoteCaptions(url, { signal: aborted.signal }),
    trace,
    'abort beats timeout',
    failure
  )
  await turnsUntil(() => processes.length > beforeAbort)
  timers.findLast(({ ms }) => ms === 90_000).callback()
  aborted.abort(failure)
  processes.at(-1).emit('close', 1)
  await abortOutcome
  return observe(trace)

  async function probeAdmission(name) {
    const before = processes.length
    let done = false
    const outcome = capture(extractRemoteCaptions(url), trace, name).then(() => {
      done = true
    })
    await turnsUntil(() => done || processes.length > before)
    if (!done) {
      processes.at(-1).emit('close', 1)
    }
    await outcome
  }
}

sourceCases['export/cleanup-and-ownership'] = (transform) => exportLifecycle(transform, false)

sourceCases['export/process-and-file-failures'] = (transform) =>
  exportLifecycle(transform, 'failures')
sourceCases['export/dialog-overloads-and-audio'] = (transform) =>
  exportLifecycle(transform, 'dialog-and-audio')

export async function exportLifecycle(
  transform,
  scenario,
  selected = transform?.useAcquiredExport === true
) {
  const trace = []
  const children = []
  const { EventEmitter } = await import('node:events')
  const failure = new Error('fixture subtitle cleanup')
  let failingCleanup = false
  let mode
  let counter = 0
  const live = new Set(['/fixture/source', '/fixture/probe', '/fixture/busy'])
  const primitives = {
    $transform: transform,
    'node:os': { tmpdir: () => '/fixture' },
    'node:crypto': { randomUUID: () => `subtitle-${++counter}` },
    'node:fs': {
      existsSync: (file) => live.has(file),
      statSync: () => ({ size: 100 }),
      copyFileSync: (from, to) => {
        trace.push(['copy', from, to])
        if (mode === 'copy fails') {
          throw new Error('fixture copy failure')
        }
        live.add(to)
      },
      renameSync: (from, to) => {
        trace.push(['rename', from, to])
        throw new Error('fixture cross-device')
      },
      unlinkSync: (file) => {
        trace.push(['unlink', file])
        if (failingCleanup && file.includes('subtitle-')) {
          throw failure
        }
        live.delete(file)
      },
      writeFileSync: (file, text, encoding) => {
        trace.push(['write', file, text, encoding])
        if (mode === 'write fails') {
          throw failure
        }
        live.add(file)
      }
    },
    'node:child_process': {
      spawn: (binary, args, options) => {
        const child = new EventEmitter()
        child.pid = 7
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        child.kill = (signal) => trace.push(['kill', args.at(-1), signal])
        trace.push(['spawn', binary, args, observe(options)])
        if (binary === '/fixture/probe') {
          queueMicrotask(() => {
            child.stdout.emit('data', Buffer.from('2.0'))
            child.emit('close', 0)
          })
        } else {
          children.push(child)
          if (mode !== 'empty-output') {
            live.add(args.at(-1))
          }
        }
        return child
      }
    },
    '@vidbee/task-queue-legacy/process': {
      backgroundChildSpawnOptions: () => ({ detached: true }),
      lowerChildPriority: () => {}
    },
    electron: {
      BrowserWindow: {
        getFocusedWindow: () => (mode === 'unparented' ? null : 'fixture parent'),
        getAllWindows: () => [
          { isDestroyed: () => true },
          {
            isDestroyed: () => false,
            webContents: { send: (event, data) => trace.push([event, data]) }
          }
        ]
      },
      dialog: {
        showSaveDialog: async (...args) => {
          trace.push(['dialog', ...args])
          return {
            canceled: ['dialog-cancel', 'unparented'].includes(mode),
            filePath: '/fixture/modal'
          }
        }
      }
    },
    '../settings.compatibility': { settingsManager: { get: () => '' } },
    '../utils/logger': {
      scopedLoggers: {
        engine: {
          info() {},
          error: (message) =>
            trace.push(['error log', mode === 'stderr cap' ? message.length : message])
        }
      }
    },
    './ffmpeg-manager': {
      ffmpegManager: {
        ensureInitialized: async () => {
          if (mode === 'binary') {
            throw new Error('fixture unavailable binary')
          }
          return '/fixture/ffmpeg'
        }
      }
    },
    './playable-media': {
      probeMediaCodecs: async () => {
        if (mode === 'probe') {
          throw new Error('fixture probe error')
        }
        return { video: 'h264', audio: mode === 'opus' ? 'opus' : 'aac' }
      },
      resolveFfprobePath: () => '/fixture/probe',
      stagingOutputPath: (file) => `${file}.stage`
    }
  }
  const load = sourceLoader({
    ...primitives,
    '../playable-media': primitives['./playable-media'],
    '../../utils/logger': primitives['../utils/logger']
  })
  const lifetime = Scope.makeUnsafe()
  if (selected) {
    const { videoSubtitleExportLive } = load(`${main}lib/legacy/VideoSubtitleExport.entry.ts`)
    Effect.runSync(Layer.buildWithScope(videoSubtitleExportLive, lifetime))
  }
  const { exportVideoWithSubtitles, cancelVideoSubtitleExport } = load(
    `${main}lib/export-video-subtitles.ts`
  )
  try {
    const input = {
      defaultFileName: '../fixture.mkv',
      mode: 'soft',
      sourcePath: '/fixture/source',
      subtitleText: 'cue'
    }
    const opts = (name, signal = new AbortController().signal) => ({
      outputPath: `/fixture/${name}`,
      signal
    })
    if (scenario === 'application-shutdown') {
      assert(selected, 'Shutdown uses the selected export facade')
      const foundation = load(`${main}legacy/foundation-runtime.ts`)
      const outcome = exportVideoWithSubtitles(input, opts('output'))
      await turnsUntil(() => children.length === 1)
      foundation.closeLegacyNativeAdmission()
      let drained = false
      const shutdown = Effect.runPromise(foundation.drainLegacyNative).then(() => {
        drained = true
      })
      await Promise.resolve()
      assert.equal(drained, false, 'Foundation waits for the accepted export')
      assert(!trace.some(([event]) => event === 'unlink'), 'Inputs remain until ffmpeg closes')
      children[0].emit('close', 0)
      const result = await outcome
      await shutdown
      assert.equal(result.status, 'saved')
      assert(
        trace.some(([event]) => event === 'unlink'),
        'Export released its files before draining'
      )
      return result
    }
    if (scenario === 'dialog-and-audio') {
      for (mode of ['dialog-cancel', 'unparented']) {
        await capture(exportVideoWithSubtitles(input), trace, mode)
      }
      for (mode of ['aac', 'opus']) {
        const result = capture(
          exportVideoWithSubtitles({ ...input, mode: 'hard' }, opts(mode)),
          trace,
          mode
        )
        await turnsUntil(() => children.length === 1)
        children.shift().emit('close', 0)
        await result
      }
      return observe(trace)
    }
    if (scenario === 'failures') {
      for (mode of ['stderr cap', 'process error', 'process signal', 'copy fails']) {
        const outcome = exportVideoWithSubtitles(input, opts('output'))
        await turnsUntil(() => children.length === 1)
        const child = children.shift()
        if (mode === 'stderr cap') {
          child.stderr.emit('data', Buffer.from('a'.repeat(65_535)))
          child.stderr.emit('data', Buffer.from('bc'))
          child.stderr.emit('data', Buffer.from('ignored'))
          child.emit('close', 5)
        } else if (mode === 'process error') {
          child.emit('error', new Error('fixture process failure'))
        } else if (mode === 'process signal') {
          child.emit('close', null, 'SIGBUS')
        } else {
          child.emit('close', 0)
        }
        const result = await outcome
        if (mode === 'stderr cap') {
          const { message, status } = result
          trace.push([mode, status, message.length, message.slice(-4)])
        } else {
          trace.push([mode, result])
        }
      }
      mode = 'write fails'
      await capture(exportVideoWithSubtitles(input, opts('write')), trace, mode, failure)
      await capture(
        exportVideoWithSubtitles(input, opts('next')),
        trace,
        'busy after write failure'
      )
      return observe(trace)
    }
    await capture(exportVideoWithSubtitles({ ...input, sourcePath: '  ' }), trace, 'missing source')
    await capture(
      exportVideoWithSubtitles({ ...input, subtitleText: '  ' }),
      trace,
      'empty subtitle'
    )
    for (mode of ['binary', 'probe', 'dialog-cancel']) {
      await capture(exportVideoWithSubtitles(input), trace, mode)
    }
    await capture(exportVideoWithSubtitles(input, opts('source')), trace, 'same file')
    await capture(exportVideoWithSubtitles(input, opts('busy')), trace, 'existing output')
    const abort = new AbortController()
    mode = 'caller-abort'
    const canceled = capture(
      exportVideoWithSubtitles(input, opts('aborted', abort.signal)),
      trace,
      mode
    )
    await turnsUntil(() => children.length === 1)
    abort.abort()
    children.shift().emit('close', 1, 'SIGTERM')
    await canceled
    mode = 'empty-output'
    const empty = capture(exportVideoWithSubtitles(input, opts('empty')), trace, mode)
    await turnsUntil(() => children.length === 1)
    children.shift().emit('close', 0)
    await empty
    mode = undefined
    const first = capture(exportVideoWithSubtitles(input, opts('first')), trace, 'first')
    await turnsUntil(() => children.length === 1)
    await capture(exportVideoWithSubtitles(input, opts('busy')), trace, 'busy while first')
    const second = capture(
      exportVideoWithSubtitles({ ...input, mode: 'hard' }),
      trace,
      'second',
      failure
    )
    await turnsUntil(() => children.length === 2)
    children[0].emit('close', 1, 'SIGTERM')
    await first
    await capture(exportVideoWithSubtitles(input, opts('busy')), trace, 'busy after old cleanup')
    children[1].stdout.emit('data', Buffer.from('out_ti'))
    children[1].stdout.emit('data', Buffer.from('me=00:00:01.000\n'))
    children[1].stdout.emit('data', Buffer.from('out_time=00:00:01.200\n'))
    failingCleanup = true
    children[1].emit('close', 0)
    await second
    await capture(
      exportVideoWithSubtitles(input, opts('busy')),
      trace,
      'busy after cleanup failure'
    )
    cancelVideoSubtitleExport()
    return observe(trace)
  } finally {
    if (selected) {
      Effect.runSync(Scope.close(lifetime, Exit.void))
    }
  }
}

const modelOperation =
  (run) =>
  (...args) =>
    Effect.sync(() => run(...args))
const modelQueueShape = (queue) => ({
  list: modelOperation(queue.list),
  get: modelOperation(queue.get),
  subscribe: modelOperation(queue.subscribe),
  add: (input) =>
    Effect.tryPromise({ try: () => queue.add(input), catch: (original) => ({ original }) })
})

function modelFoundation(load) {
  const original = (error) => load(`${main}lib/OriginalFailure.errors.ts`).unwrapOriginal(error)
  return {
    runFoundation: (operation) => {
      const exit = Effect.runSyncExit(operation())
      if (exit._tag === 'Failure') {
        throw original(Cause.squash(exit.cause))
      }
      return exit.value
    },
    runFoundationPromise: (operation) =>
      new Promise((resolve, reject) => {
        Effect.runFork(operation()).addObserver((exit) => {
          if (exit._tag === 'Failure') {
            reject(original(Cause.squash(exit.cause)))
          } else {
            resolve(exit.value)
          }
        })
      })
  }
}

/** Acquire the application's model service and install its real retained facades in the fixture. */
function installModelFixture(load, queue) {
  const { DesktopQueueHost } = load(`${main}lib/DesktopQueueHost.service.ts`)
  const { asrModelTasksLive } = load(`${main}lib/legacy/AsrModelTasks.entry.ts`)
  const scope = Scope.makeUnsafe()
  Effect.runSync(
    Layer.buildWithScope(
      asrModelTasksLive.pipe(
        Layer.provide(
          Layer.succeed(DesktopQueueHost, { queue: Effect.succeed(modelQueueShape(queue)) })
        )
      ),
      scope
    )
  )
  return () => Effect.runSync(Scope.close(scope, Exit.void))
}

function loadModelQueueFixture(queue, randomUUID, transform) {
  const load = sourceLoader({
    $transform: transform,
    './queue-ref': { getDesktopTaskQueueRef: () => queue, peekDesktopTaskQueueRef: () => queue },
    '../queue-ref': { peekDesktopTaskQueueRef: () => queue },
    'node:crypto': { randomUUID },
    ...(transform?.useAcquiredModels
      ? {
          '../../legacy/foundation-runtime': {
            runFoundation: (operation) => modelFoundation(load).runFoundation(operation),
            runFoundationPromise: (operation) =>
              modelFoundation(load).runFoundationPromise(operation)
          },
          '../../settings.compatibility': { settingsManager: { get: () => 'local' } },
          '../transcript-host': {}
        }
      : {})
  })
  const tasks = load(`${main}lib/asr-model-task.ts`)
  const close = transform?.useAcquiredModels ? installModelFixture(load, queue) : () => {}
  return { tasks, close }
}

sourceCases['model-tasks/admission-and-wait'] = async (transform) => {
  const trace = []
  const persisted = deferred()
  let nextId = 0
  let task
  let listener
  const queue = {
    list: (options) => {
      trace.push(['list', options])
      return { tasks: task ? [task] : [], nextCursor: null }
    },
    add: async (input) => {
      trace.push(['add', input])
      await persisted.promise
      task = { ...input, status: 'queued' }
    },
    get: (id) => {
      trace.push(['get', id])
      return task?.id === id ? task : undefined
    },
    subscribe: (callback) => {
      trace.push(['subscribe'])
      listener = callback
      return () => {
        trace.push(['unsubscribe'])
        listener = undefined
      }
    }
  }
  const {
    tasks: { enqueueAsrModelDownload, waitForAsrModelTask },
    close
  } = loadModelQueueFixture(queue, () => `fixture-${++nextId}`, transform)
  try {
    const tier = 'minimal'
    const admittedFirst = capture(
      enqueueAsrModelDownload(tier, {
        origin: 'agent',
        agentConversation: { downloadId: 'media', threadId: 'thread', promptId: 'prompt' }
      }),
      trace,
      'first'
    )
    const admittedSecond = capture(enqueueAsrModelDownload(tier), trace, 'second')
    persisted.resolve()
    await Promise.all([admittedFirst, admittedSecond])
    assert(task, JSON.stringify(trace))
    const id = task.id
    const delayed = capture(waitForAsrModelTask(id), trace, 'completed later')
    task = { ...task, status: 'completed' }
    listener?.()
    await delayed
    await capture(waitForAsrModelTask(id), trace, 'already completed')
    task = { ...task, status: 'failed', lastError: { rawMessage: 'fixture raw error' } }
    await capture(waitForAsrModelTask(id), trace, 'failed')
    task = { ...task, status: 'paused' }
    await capture(waitForAsrModelTask(id), trace, 'paused')
    await capture(waitForAsrModelTask('missing'), trace, 'missing')
    await capture(enqueueAsrModelDownload('unknown'), trace, 'invalid')
    return observe(trace)
  } finally {
    close()
  }
}

sourceCases['read-projectors/retained-stage'] = async (transform) => {
  const load = sourceLoader({
    $transform: transform,
    './projection': { readTaskCreation: () => undefined }
  })
  const { transcriptStageHistory } = load(`${main}lib/transcript-stage-history.ts`)
  const { listStateOf, listRecordFromHead } = load(`${main}lib/transcript-list-snapshot.ts`)
  const history = [
    {
      stage: 'future-stage',
      startedAt: -0,
      detail: { retained: undefined, raw: Number.POSITIVE_INFINITY }
    }
  ]
  const record = {
    id: 'record',
    createdAt: 1,
    updatedAt: 2,
    asrTier: 'future-tier',
    language: null,
    resultKind: 'future-kind',
    sourceKind: 'asr',
    modelVersion: '',
    segments: [],
    speakers: []
  }
  return observe({
    noHead: listRecordFromHead(null),
    retainedHead: listRecordFromHead(record),
    unknownKind: listStateOf(undefined, record),
    history: transcriptStageHistory(
      { status: 'running', enteredStatusAt: 9 },
      'recognizing',
      history
    ),
    queued: transcriptStageHistory({ status: 'queued', enteredStatusAt: 9 }, null, history),
    fallback: transcriptStageHistory({ status: 'processing', enteredStatusAt: 9 }, null),
    absentTask: transcriptStageHistory(undefined, null, history)
  })
}

sourceCases['cloud/http-boundary'] = (transform) => cloudHttp(transform, false)
sourceCases['cloud/retry-header'] = (transform) => cloudHttp(transform, true)

function activateCloud(load) {
  const { desktopCloudLive, acquiredDesktopCloud } = load(
    `${main}lib/legacy/DesktopCloudTranscription.entry.ts`
  )
  const { DesktopCloudTranscription } = load(`${main}lib/DesktopTranscript.service.ts`)
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(desktopCloudLive, scope))
  assert.equal(
    Effect.runSync(acquiredDesktopCloud),
    Effect.runSync(DesktopCloudTranscription.pipe(Effect.provideContext(context)))
  )
  return () => {
    Effect.runSync(Scope.close(scope, Exit.void))
    assert.equal(Effect.runSyncExit(acquiredDesktopCloud)._tag, 'Failure')
  }
}

async function cloudHttp(transform, retryHeaders) {
  const { SyntheticModule } = await import('node:vm')
  const trace = []
  const original = new SyntaxError('fixture JSON parse error')
  const controller = new AbortController()
  let scenario
  let currentCookie = 'before'
  let clip
  const acquired = transform?.useAcquiredCloud
  const { CloudTranscription } = createRequire(import.meta.url)(
    '@vidbee/transcription/CloudTranscription.service'
  )
  const auth = new SyntheticModule(['authClient', 'getDesktopAuthApiUrl'], function () {
    this.setExport('authClient', {
      getCookie: () => {
        trace.push(['cookie', currentCookie])
        return currentCookie
      },
      getSession: async () => {
        trace.push(['session'])
        return { data: scenario === 'signed-out' ? null : { user: { id: 'account' } } }
      }
    })
    this.setExport('getDesktopAuthApiUrl', () => 'https://fixture.invalid')
  })
  await auth.link(() => assert.fail('Unexpected auth linkage'))
  await auth.evaluate()
  const load = sourceLoader({
    // The shared source VM omits URLSearchParams from its Node globals.
    $window: { URLSearchParams },
    $transform: (source, file) => {
      const candidate = transform ? transform(source, file) : source
      return file === `${main}lib/cloud-transcription.ts` ||
        file === `${main}lib/legacy/DesktopCloudTranscription.entry.ts`
        ? `const { URLSearchParams } = window;
${candidate}`
        : candidate
    },
    $import: (id) => {
      assert(['./auth-client', '../auth-client'].includes(id))
      return auth
    },
    $fetch: async (url, options) => {
      trace.push([
        'fetch',
        url,
        options.method ?? 'GET',
        options.headers.Cookie,
        typeof options.body === 'string' ? options.body : undefined,
        options.signal.aborted
      ])
      if (url.endsWith('/cancel')) {
        throw new Error('detached cancel rejection')
      }
      if (scenario === 'abort') {
        controller.abort(new Error('local abort'))
      }
      const rateLimited = scenario?.startsWith('rate-limit')
      const nonOk = rateLimited || ['syntax', 'payment', 'signed-out-catalog'].includes(scenario)
      const status = rateLimited ? 429 : scenario === 'signed-out-catalog' ? 401 : nonOk ? 402 : 200
      return {
        ok: !nonOk,
        status,
        headers: {
          get: (header) => {
            trace.push(['header', header])
            return scenario === 'rate-limit absent' ? null : '1.5'
          }
        },
        json: async () => {
          trace.push(['json'])
          if (scenario === 'syntax') {
            throw original
          }
          if (rateLimited) {
            return { code: 'rate_limit', error: 'fixture rate limit' }
          }
          if (scenario === 'payment') {
            return { code: 'credit', error: 'fixture credit' }
          }
          if (scenario === 'catalog') {
            return {
              defaultModelId: 'fixture',
              models: [
                { id: 'fixture', name: '', creditsPerSecond: 1, extra: Number.POSITIVE_INFINITY }
              ],
              future: { retained: undefined, negative: -0 }
            }
          }
          return {
            requestId: 'request',
            modelId: 'model',
            text: '',
            credits: scenario === 'invalid' ? -1 : 0,
            language: { raw: true },
            future: undefined
          }
        }
      }
    },
    electron: {
      app: {
        getPath: (key) => {
          trace.push(['path', key])
          return '/fixture'
        }
      },
      BrowserWindow: {
        getAllWindows: () => [
          { isDestroyed: () => true },
          {
            isDestroyed: () => false,
            webContents: { send: (...args) => trace.push(['send', ...args]) }
          }
        ]
      }
    },
    [acquired ? '../ffmpeg-manager' : './ffmpeg-manager']: {
      ffmpegManager: {
        ensureInitialized: async () => {
          trace.push(['ffmpeg'])
          currentCookie = 'after'
          return '/fixture/ffmpeg'
        }
      }
    },
    '@vidbee/transcription-legacy/cloud-runner': {
      runCloudTranscription: async (input) => {
        assert(!acquired, 'Activated call went through the standalone runner')
        trace.push(['runner', input.accountId, input.ffmpegPath, input.workRoot, input.modelId])
        return await input.transcribe(new Uint8Array([1, 2]), 'request', input.signal)
      }
    },
    ...(acquired
      ? {
          '@vidbee/transcription-legacy/attachments': {
            cloudRunnerLayer: Layer.succeed(CloudTranscription, {
              run: (input, sink) =>
                Effect.sync(() => {
                  trace.push([
                    'runner',
                    input.accountId,
                    input.ffmpegPath,
                    input.workRoot,
                    input.modelId
                  ])
                }).pipe(
                  Effect.andThen(sink.transcribe(new Uint8Array([1, 2]), 'request', input.signal)),
                  Effect.map((value) => {
                    clip = value
                    return {
                      result: {
                        resultKind: 'no-speech',
                        sourceKind: 'asr',
                        language: value.language,
                        modelVersion: 'cloud:model',
                        asrTier: 'cloud:model',
                        speakers: [],
                        segments: []
                      },
                      durationMs: 1,
                      cleanup: Effect.void
                    }
                  })
                )
            })
          }
        }
      : {})
  })
  const { loadCloudTranscriptionModels, runDesktopCloudTranscription } = load(
    `${main}lib/cloud-transcription.ts`
  )
  const close = acquired ? activateCloud(load) : () => {}
  const execute = () => {
    const action = runDesktopCloudTranscription({ modelId: 'model', signal: controller.signal })
    if (!acquired) {
      return action
    }
    return action.then((result) => {
      assert.equal(result.result.language, clip.language)
      assert.equal(typeof result.cleanup, 'function')
      // The historical HTTP mock exposed the accepted clip directly.
      // Observe that same boundary while also requiring the selected runner's result.
      return clip
    })
  }
  try {
    if (retryHeaders) {
      for (scenario of ['rate-limit present', 'rate-limit absent']) {
        await capture(execute(), trace, scenario)
      }
      return observe(trace)
    }
    for (const mode of ['catalog', 'signed-out-catalog']) {
      scenario = mode
      await capture(loadCloudTranscriptionModels(), trace, mode)
    }
    for (const mode of ['accepted', 'invalid', 'syntax', 'payment', 'signed-out', 'abort']) {
      currentCookie = 'before'
      scenario = mode
      await capture(execute(), trace, mode, original)
    }
    assert(
      trace.some(([name, outcome]) => name === 'accepted' && outcome === 'returned'),
      'Cloud HTTP fixture must reach accepted upload'
    )
    assert(
      trace.some(([name, outcome, same]) => name === 'syntax' && outcome === 'rejected' && same),
      'Parser must preserve original error'
    )
    return observe(trace)
  } finally {
    close()
  }
}

function hostFixture(transform) {
  const trace = []
  const head = {
    id: 'asr-row',
    downloadTaskId: 'media',
    transcriptionTaskId: 'child',
    resultKind: 'transcript',
    asrTier: 'future-tier',
    language: 'en',
    sourceKind: 'asr',
    modelVersion: 'fixture',
    sourceFilePath: '/fixture/media.mkv',
    supersededAt: null,
    createdAt: 4,
    updatedAt: 5
  }
  const record = {
    ...head,
    speakers: [],
    segments: [
      {
        id: 'cue',
        startMs: 0,
        endMs: 900,
        text: 'speech',
        speakerId: null,
        words: [],
        confidence: null,
        sortIndex: 0
      }
    ]
  }
  const cue = {
    id: 'cue',
    startMs: 0,
    endMs: 900,
    text: 'speech',
    speakerId: null,
    confidence: null,
    sortIndex: 0
  }
  const parent = {
    id: 'media',
    kind: 'download',
    status: 'completed',
    input: { title: ' fixture title ' }
  }
  const task = {
    id: 'child',
    kind: 'transcription',
    parentId: 'media',
    status: 'running',
    enteredStatusAt: 2,
    updatedAt: 5,
    input: { url: 'vidbee://download/media', options: { asrTier: 'minimal' } }
  }
  const state = {
    heads: [head],
    tasks: [parent, task],
    active: task,
    onSkill: undefined,
    onSettingsWrite: undefined,
    onAdmission: undefined,
    modelReadiness: ['minimal'],
    onFill: undefined
  }
  const store = {
    listHeads: () => {
      trace.push(['heads:all'])
      return state.heads
    },
    listHeadsForDownload: (id) => {
      trace.push(['heads', id])
      return state.heads.filter((head) => head.downloadTaskId === id)
    },
    getById: (id) => {
      trace.push(['body', id])
      return id === record.id
        ? record
        : state.additionalRecord?.id === id
          ? state.additionalRecord
          : null
    },
    listPlaybackCues: (id) => {
      trace.push(['cues', id])
      return [cue]
    },
    getLatestForDownload: (id) => {
      trace.push(['latest', id])
      return state.heads[0] ?? null
    },
    activate: (...args) => trace.push(['activate', ...args]),
    updateSegment: (...args) => {
      trace.push(['update', ...args])
      return record
    }
  }
  let storeAcquired = false
  const attachStore = () => {
    if (!storeAcquired) {
      storeAcquired = true
      trace.push(['store'])
    }
    return store
  }
  const queue = {
    get: (id) => {
      trace.push(['queue:get', id])
      return state.tasks.find((value) => value.id === id)
    },
    list: (options) => {
      trace.push(['queue:list', options])
      return state.pages?.[options.cursor ?? 'first'] ?? { tasks: state.tasks, nextCursor: null }
    },
    cancel: async (...args) => {
      trace.push(['queue:cancel', ...args])
      state.active = undefined
    },
    retryManual: async (...args) => trace.push(['queue:retry', ...args]),
    subscribe(listener) {
      trace.push(['queue subscribe'])
      state.queueListener = listener
      return () => {
        state.queueListener = undefined
      }
    }
  }
  const settings = { asrTier: 'minimal', language: 'en', transcriptionProvider: 'local' }
  const settingsManager = {
    get: (key) => {
      trace.push(['settings:get', key])
      return settings[key]
    },
    set: (key, value) => {
      trace.push(['settings:set', key, value])
      settings[key] = value
      state.onSettingsWrite?.(key, value)
    }
  }
  const required = createRequire(import.meta.url)
  const legacy = required('@vidbee/transcription-legacy')
  const hostCompatibility = {
    ...legacy,
    TranscriptStore: class {
      constructor() {
        trace.push(['store'])
        Object.assign(this, store)
      }
    },
    startMinimalModelFill: (...args) => state.onFill?.(...args),
    ModelManager: class {
      subscribe(listener) {
        trace.push(['model subscribe'])
        state.modelListener = listener
        return () => trace.push(['model unsubscribe'])
      }

      status(groups, tiers) {
        trace.push(['model status', groups, tiers])
        const ready = (tiers ?? state.modelReadiness).every((tier) =>
          state.modelReadiness.includes(tier)
        )
        return {
          ready,
          files: [],
          downloads: [],
          downloading: null,
          tiers: (tiers ?? state.modelReadiness).map((id) => ({
            id,
            ready: state.modelReadiness.includes(id)
          }))
        }
      }
    },
    transcriptionPartials: {
      getByDownload: () => undefined,
      getByTask: () => ({
        stage: 'future-stage',
        stageHistory: [{ stage: 'future-stage', startedAt: -0, future: undefined }],
        segments: [{ startMs: 0, endMs: 1, text: 'partial' }]
      })
    },
    findActiveTranscription: (_queue, id) => (id === 'media' ? state.active : undefined),
    listTranscriptionChildren: (_queue, id) =>
      id === 'media' ? state.tasks.filter(({ kind }) => kind === 'transcription') : [],
    findSidecarCaptionTracks: (source) => {
      trace.push(['scan', source])
      return [{ language: 'es', format: 'srt', text: '1\n00:00:00,000 --> 00:00:01,000\nHola\n' }]
    },
    importSidecarCaptionsIfPresent: ({ downloadTaskId, sourceFilePath }) =>
      trace.push(['import', downloadTaskId, sourceFilePath]),
    switchToCaptionLanguage: ({ downloadTaskId, language }) =>
      trace.push(['switch', downloadTaskId, language]),
    enqueueTranscription: async ({ queue: _queue, store: _store, ...input }) => {
      trace.push(['enqueue', input])
      await state.onAdmission?.()
    }
  }
  const direct =
    (run) =>
    (...args) =>
      Effect.sync(() => run(...args))
  const native = () => {
    const { Enqueue } = required('@vidbee/transcription/Enqueue.service')
    const { CaptionImport } = required('@vidbee/transcription/CaptionImport.service')
    const queueShape = {
      get: direct(queue.get),
      subscribe: direct(queue.subscribe),
      cancel: (...args) => Effect.promise(() => queue.cancel(...args)),
      retryManual: (...args) => Effect.promise(() => queue.retryManual(...args))
    }
    return {
      '@vidbee/transcription-legacy/attachments': {
        ...required('@vidbee/transcription-legacy/attachments'),
        nativeModelManager: (manager) => ({
          subscribe: (sink) =>
            Effect.sync(() => {
              const remove = manager.subscribe((status) => Effect.runSync(sink.emit(status)))
              return Effect.sync(remove)
            }),
          ensureReady: () =>
            Effect.sync(() => {
              state.nativeEnsure = (state.nativeEnsure ?? 0) + 1
            })
        }),
        getNativeTranscriptionPartials: () => ({
          getByDownload: direct(hostCompatibility.transcriptionPartials.getByDownload),
          getByTask: direct(hostCompatibility.transcriptionPartials.getByTask)
        })
      },
      './TranscriptStore.entry': {
        getNativeTranscriptStore: () => {
          const owner = attachStore()
          return {
            ...Object.fromEntries(Object.entries(owner).map(([name, run]) => [name, direct(run)])),
            listHeads: Effect.sync(owner.listHeads)
          }
        }
      },
      './DownloadsActivationRegistry': {
        downloadsActivation: {
          queue: {
            runSync: (operation) => {
              const { DesktopQueueHost } = load(`${main}lib/DesktopQueueHost.service.ts`)
              return Effect.runSync(
                Effect.provideService(operation, DesktopQueueHost, {
                  queue: Effect.succeed(queueShape)
                })
              )
            }
          }
        }
      },
      '@vidbee/transcription/Enqueue.layer': {
        layer: Layer.succeed(Enqueue, {
          children: direct((id) => hostCompatibility.listTranscriptionChildren(queue, id)),
          active: direct((id) => hostCompatibility.findActiveTranscription(queue, id)),
          enqueue: (input) => Effect.promise(() => hostCompatibility.enqueueTranscription(input))
        })
      },
      '@vidbee/transcription/CaptionImport.layer': {
        layer: Layer.succeed(CaptionImport, {
          sidecar: direct(hostCompatibility.importSidecarCaptionsIfPresent),
          switchLanguage: direct(hostCompatibility.switchToCaptionLanguage)
        })
      }
    }
  }
  const pendingModels = new Map()
  const modelListeners = new Set()
  const waitedModels = new Set()
  let modelId = 0
  const modelQueue = {
    // The tier facade recording observes admission and awaiting, not the queue's
    // internal list/get calls. Capture those milestones from the actual queue port.
    list: () => ({ tasks: [...pendingModels.values()], nextCursor: null }),
    add: async (request) => {
      const tier = request.input.options.asrTier
      trace.push(['admit tier', tier])
      pendingModels.set(request.id, { ...request, status: 'queued' })
    },
    get: (id) => {
      const task = pendingModels.get(id)
      const tier = task?.input.options.asrTier
      if (tier !== undefined && modelListeners.size > 0 && !waitedModels.has(id)) {
        waitedModels.add(id)
        trace.push(['wait tier', tier])
        state.modelWaits[tier].promise.then(() => {
          pendingModels.set(id, { ...task, status: 'completed' })
          for (const listener of modelListeners) {
            listener()
          }
        })
      }
      return task
    },
    subscribe: (listener) => {
      modelListeners.add(listener)
      return () => modelListeners.delete(listener)
    }
  }
  const nativeModels = () => ({
    'node:crypto': { ...required('node:crypto'), randomUUID: () => `fixture-model-${++modelId}` },
    '../../legacy/foundation-runtime': {
      runFoundation: (operation) => modelFoundation(load).runFoundation(operation),
      runFoundationPromise: (operation) => modelFoundation(load).runFoundationPromise(operation)
    },
    '@vidbee/transcription-legacy/attachments': {
      ...required('@vidbee/transcription-legacy/attachments'),
      nativeModelManager: (manager) => ({ status: modelOperation(manager.status.bind(manager)) })
    },
    '../queue-ref': { peekDesktopTaskQueueRef: () => modelQueue }
  })
  const load = sourceLoader({
    $transform: transform,
    // The recordings do not have the settings event that follows a new default model.
    $import: (id) => {
      assert.equal(id, '../settings-host')
      return import('data:text/javascript,export const broadcastSettingsChanged = () => {}')
    },
    $Date: FixtureDate,
    ...(transform?.useAcquiredHost
      ? {
          $setTimeout: (callback, delay, ...args) => {
            if (state.onFill && delay === 0) {
              state.onFill({ onReady: callback })
              return {}
            }
            return setTimeout(callback, delay, ...args)
          }
        }
      : {}),
    '@vidbee/transcription-legacy': hostCompatibility,
    ...(transform?.useAcquiredHost ? native() : {}),
    ...(transform?.useAcquiredModels ? nativeModels() : {}),
    electron: {
      app: { getPath: () => '/fixture' },
      BrowserWindow: {
        getAllWindows: () => [
          {
            isDestroyed: () => false,
            webContents: { send: (...args) => trace.push(['window 1', ...args]) }
          },
          { isDestroyed: () => true },
          {
            isDestroyed: () => false,
            webContents: { send: (...args) => trace.push(['window 2', ...args]) }
          }
        ]
      }
    },
    '../settings.compatibility': { settingsManager },
    '../../settings.compatibility': { settingsManager },
    './settings.compatibility': { settingsManager },
    '../utils/logger': { scopedLoggers: { engine: { info() {}, warn() {} } } },
    '../../utils/logger': { scopedLoggers: { engine: { info() {}, warn() {} } } },
    './ai-prompt-runner': {},
    './ai-prompt-store': {},
    './ai-skill-auto-run': {
      runAutoSkillsForTranscript: (snapshot) => {
        trace.push(['auto skill', snapshot.downloadTaskId])
        state.onSkill?.()
      }
    },
    ...(transform?.useAcquiredModels
      ? {}
      : {
          './asr-model-task': {
            selectedModelTasks: () => undefined,
            enqueueAsrModelDownload: async (tier) => {
              trace.push(['admit tier', tier])
              return { task: { id: tier, status: 'queued' } }
            },
            waitForAsrModelTask: (id) => {
              trace.push(['wait tier', id])
              return state.modelWaits?.[id]?.promise ?? Promise.resolve()
            }
          }
        }),
    './database': { getDatabaseConnection: () => ({ sqlite: {} }) },
    './legacy/TranscriptStore.entry': { getTranscriptStore: attachStore },
    './ffmpeg-manager': {},
    './import-local-media': {},
    './queue-ref': { getDesktopTaskQueueRef: () => queue },
    './source-file': {
      resolveTaskSourceFile: ({ id }) => {
        trace.push(['file', id])
        return state.noFile ? null : '/fixture/media.mkv'
      }
    },
    './system-locale': {},
    './projection': { readTaskCreation: () => undefined },
    './DownloadProjection.program.js': { readTaskCreation: () => undefined }
  })
  const host = load(`${main}lib/transcript-host.ts`)
  if (transform?.useAcquiredHost) {
    const { transcriptHostLayer } = load(`${main}lib/legacy/TranscriptHost.entry.ts`)
    const scope = Scope.makeUnsafe()
    transform.releaseHostWith?.(() => Effect.runSync(Scope.close(scope, Exit.void)))
    Effect.runSync(Layer.buildWithScope(transcriptHostLayer, scope))
  }
  const closeModels = transform?.useAcquiredModels
    ? installModelFixture(load, modelQueue)
    : () => {}
  return { host, trace, state, closeModels }
}

sourceCases['read-projectors/host-surfaces'] = async (transform) => {
  const { host, trace, state } = hostFixture(transform)
  for (const [name, args] of [
    ['getTranscriptStatusMap', []],
    ['readTranscriptDetail', ['media']],
    ['readTranscriptPlaybackCues', ['media']],
    ['readTranscriptSourceCues', ['media', 'asr']],
    ['readTranscriptSourceCues', ['media', 'captions:es']],
    ['readTranscriptSourceCues', ['media', 'unknown']],
    ['getTranscriptPartials', ['media']],
    ['readTranscriptDetail', ['unknown']],
    ['readTranscriptPlaybackCues', ['unknown']]
  ]) {
    trace.push(['begin', name, args])
    const value = host[name](...args)
    trace.push(['value', value])
  }
  state.heads = []
  trace.push(['detail without heads', host.readTranscriptDetail('media')])
  trace.push(['open without heads', host.getTranscriptSnapshot('media')])
  return observe(trace)
}

sourceCases['selection-lifecycle/selection-and-actions'] = async (transform) => {
  const { host, trace, state } = hostFixture(transform)
  for (const key of ['unknown', 'asr', 'captions:es']) {
    await capture(host.selectTranscriptSource('media', key), trace, key)
  }
  await capture(host.startTranscriptionForDownload('missing'), trace, 'missing parent')
  state.noFile = true
  await capture(host.startTranscriptionForDownload('media'), trace, 'missing source')
  state.noFile = false
  await capture(
    host.startTranscriptionForDownload('media', true, 'minimal', 2, {
      origin: 'agent',
      agentConversation: { downloadId: 'media', threadId: 'thread', promptId: 'prompt' }
    }),
    trace,
    'force pinned'
  )
  state.active = undefined
  state.tasks[1] = { ...state.tasks[1], status: 'failed' }
  await capture(host.retryTranscription('media'), trace, 'retry')
  state.tasks[1] = {
    ...state.tasks[1],
    input: { url: 'vidbee://download/media', options: { asrTier: 'unknown', provider: 'cloud' } }
  }
  await capture(host.retryTranscription('media'), trace, 'retry model mismatch')
  state.active = state.tasks[1]
  await capture(host.cancelTranscription('media'), trace, 'cancel')
  return observe(trace)
}

sourceCases['event-reply-trace/edit-and-partial'] = async (transform) => {
  const { host, trace, state } = hostFixture(transform)
  const handlers = Object.create(null)
  // The service and installed registrar must share the same Electron handle double.
  const load = sourceLoader({
    $transform: transform,
    electron: {
      ipcMain: {
        handle: (name, handler) => {
          handlers[name] = handler
        }
      }
    },
    $console: { error: (...args) => trace.push(['error log', args[0], args[1]?.message]) },
    '../../lib/task-queue-host': {},
    '../../lib/cloud-transcription': {},
    '../../lib/export-video-subtitles': {},
    '../../lib/transcript-host': host,
    $require: (id) => (id === 'electron-ipc-decorator' ? load(registrarPath, true) : undefined)
  })
  const service = registerTranscript(load)
  assert.equal(typeof service.getDetail, 'function')
  for (const throws of [false, true]) {
    const failure = new Error('fixture skill')
    state.onSkill = throws
      ? () => {
          throw failure
        }
      : undefined
    host.broadcastTranscriptPartials('media', [{ text: 'first' }])
    host.broadcastTranscriptPartials('media', [{ text: 'latest', words: undefined }])
    const result = handlers['transcript.updateSegment'](
      { sender: {} },
      { downloadId: 'media', segmentId: 'cue', text: 'updated' }
    )
    trace.push(['invoke returned'])
    await capture(result, trace, 'reply', failure)
  }
  return observe(trace)
}

function subtitleCandidate(transform) {
  const require = createRequire(import.meta.url)
  const Effect = require('effect/Effect')
  const Layer = require('effect/Layer')
  const ManagedRuntime = require('effect/ManagedRuntime')
  const load = sourceLoader({ $transform: transform })
  const fromLib = (file) => load(`${main}lib/${file}.ts`)
  const {
    bindSubtitleDownload,
    bindSubtitleDownloadExecutor,
    subtitleDownloadSchema,
    taskOptionsSchema
  } = fromLib('legacy/SubtitleDownloadBoundary.entry')
  const { makeSubtitleFileDriver, subtitlePromise, subtitleSync } =
    fromLib('SubtitleDownload.driver')
  const { subtitleDownloadLayer } = fromLib('SubtitleDownload.layer')
  const { subtitleDownloadExecutorLayer } = fromLib('SubtitleDownloadExecutor.layer')
  const { SubtitleDownload } = fromLib('SubtitleDownload.service')
  const { buildSrtDocument, buildVttDocument } = load('apps/desktop/src/shared/subtitle-export.ts')
  return {
    subtitleDownloadSchema,
    makeDownload: ({ files, extract, allocate }) =>
      subtitleDownloadLayer({
        ...makeSubtitleFileDriver(files),
        allocate: (title, format, directory) =>
          subtitlePromise(() => allocate(title, format, directory)),
        extract: (url, options) => subtitlePromise(() => extract(url, options)),
        defaultLanguages: Effect.succeed(['en']),
        serialize: (format, cues) =>
          subtitleSync(() => (format === 'srt' ? buildSrtDocument(cues) : buildVttDocument(cues)))
      }),
    runDownload: (download) => bindSubtitleDownload(ManagedRuntime.make(download)),
    makeExecutor: ({ download, fetch, remove, commit, rename }) => {
      const publication =
        download ??
        Layer.succeed(SubtitleDownload, {
          download: (...args) => subtitlePromise(() => fetch(...args))
        })
      const executor = subtitleDownloadExecutorLayer({
        parse: (options) => subtitleSync(() => taskOptionsSchema.parse(options)),
        queue: Effect.succeed({
          title: () => Effect.undefined,
          rename: (...args) => subtitlePromise(() => rename(...args))
        }),
        loadCommit: subtitlePromise(async () => (input) => subtitleSync(() => commit(input))),
        remove: makeSubtitleFileDriver({ rm: remove }).remove,
        readPidStartTime: () => 'start',
        now: () => FixtureDate.now()
      }).pipe(Layer.provideMerge(publication))
      return bindSubtitleDownloadExecutor(ManagedRuntime.make(executor))
    }
  }
}

sourceCases['subtitle-publication/file-and-rollback'] = async (transform) => {
  const trace = []
  const failure = new Error('fixture removal replaces write error')
  let scenario
  let controller
  const snapshot = {
    status: 'completed',
    title: 'from extractor',
    duration: 1.123,
    selectedTrackId: 'track',
    tracks: [{ id: 'track', language: 'en' }],
    segments: [{ start: 0.1235, end: 0.9876, text: 'caption' }]
  }
  const candidate = subtitleCandidate(transform)
  const { subtitleDownloadSchema } = candidate
  const downloadSubtitles = candidate.runDownload(
    candidate.makeDownload({
      extract: async (url, options) => {
        trace.push([
          'extract',
          url,
          options.language,
          options.languages,
          options.signal === controller.signal,
          Object.hasOwn(options, 'onProcess')
        ])
        if (scenario === 'no-track') {
          return { errorCode: 'noCaptions', error: 'No captions available', status: 'error' }
        }
        if (scenario === 'abort-after-extract') {
          controller.abort(failure)
        }
        return snapshot
      },
      allocate: async (...args) => {
        trace.push(['allocate', ...args])
        return '/fixture/captions'
      },
      files: {
        open: async (file, flags) => {
          trace.push(['open', file, flags])
          if (scenario === 'exists') {
            throw Object.assign(new Error('file exists'), { code: 'EEXIST' })
          }
          return {
            writeFile: async (bytes, options) => {
              trace.push(['write', bytes, options.encoding, options.signal === controller.signal])
              if (scenario.startsWith('write-failure')) {
                throw new Error('fixture write failure')
              }
            },
            close: async () => {
              trace.push(['close'])
              if (scenario === 'abort-after-close') {
                controller.abort(failure)
              }
            }
          }
        },
        rm: async (file, options) => {
          trace.push(['remove', file, options])
          if (scenario === 'write-failure-and-cleanup-failure') {
            throw failure
          }
        }
      }
    })
  )
  for (const input of [
    {},
    { language: ' en-US ', format: 'vtt' },
    { language: 'all' },
    { language: 'en,es' }
  ]) {
    const result = subtitleDownloadSchema.safeParse(input)
    trace.push(['validation', input, result.success ? result.data : result.error.issues])
  }
  for (scenario of [
    'srt',
    'vtt',
    'exists',
    'no-track',
    'abort-after-extract',
    'abort-after-close',
    'write-failure',
    'write-failure-and-cleanup-failure'
  ]) {
    controller = new AbortController()
    const format = scenario === 'vtt' ? 'vtt' : 'srt'
    await capture(
      downloadSubtitles(
        'https://video.invalid/fixture',
        { format, language: 'en', title: '' },
        controller.signal
      ),
      trace,
      scenario,
      failure
    )
  }
  return observe(trace)
}

sourceCases['subtitle-publication/validation-at-executor'] = async (transform) => {
  const trace = []
  const candidate = subtitleCandidate(transform)
  const { subtitleDownloadSchema } = candidate
  const SubtitleDownloadExecutor = candidate.makeExecutor({
    download: candidate.makeDownload({
      extract: async (url, options) => {
        trace.push(['extract', url, options.language, options.languages])
        return { status: 'error', errorCode: 'noCaptions', error: 'Fixture ends at extraction' }
      }
    })
  })
  for (const options of [
    undefined,
    null,
    [],
    false,
    3,
    'en',
    {},
    { language: undefined },
    { language: null },
    { language: ['en'] },
    { language: false },
    { language: 3 },
    { language: {} },
    { language: 'en', format: 1 },
    { language: 'es', format: 'vtt' }
  ]) {
    const result = subtitleDownloadSchema.safeParse(options)
    trace.push(['validate', options, result.success ? result.data : result.error.issues])
    const finish = deferred()
    new SubtitleDownloadExecutor().run(
      {
        taskId: 'fixture',
        attemptId: 'attempt',
        input: {
          url: 'https://video.invalid/fixture',
          ...(options === undefined ? {} : { options })
        }
      },
      {
        onSpawn: (event) => trace.push(['spawn', event]),
        onFinish: (event) => {
          trace.push(['finish', event])
          finish.resolve()
        }
      }
    )
    await finish.promise
  }
  return observe(trace)
}

sourceCases['external/mcp-tools'] = async (transform) => {
  const trace = []
  const controller = new AbortController()
  const snapshot = {
    downloadTaskId: 'media',
    title: 'title',
    listState: 'completed',
    record: {
      language: 'en',
      resultKind: 'transcript',
      sourceFilePath: '/fixture/media',
      speakers: [],
      segments: [
        {
          id: 'one',
          startMs: 0,
          endMs: 500,
          text: 'alpha',
          words: [{ startMs: 0, endMs: 100, text: 'alpha' }]
        },
        { id: 'two', startMs: 600, endMs: 900, text: 'ALPHA two', words: [] }
      ]
    }
  }
  const load = sourceLoader({
    $transform: transform,
    '../lib/agent-capability-host': {},
    '../lib/agent-management-host': {},
    '../lib/library-export': {
      libraryExportPath: async (...args) => {
        trace.push(['allocate', ...args])
        return '/fixture/export.mkv'
      }
    },
    '../lib/export-video-subtitles': {
      exportVideoWithSubtitles: async (input, options) => {
        trace.push(['export', input, options?.outputPath, options?.signal === controller.signal])
        return { status: 'saved', path: options?.outputPath }
      }
    },
    '../lib/transcript-host': {
      getTranscriptStatusMap: () => {
        trace.push(['list'])
        return { media: snapshot }
      },
      readTranscriptDetail: (id) => {
        trace.push(['detail', id])
        return id === 'media' ? snapshot : { record: null }
      },
      startTranscriptionForDownload: async (...args) => {
        trace.push(['start', ...args])
        return snapshot
      },
      updateTranscriptSegment: (...args) => {
        trace.push(['update', ...args])
        return snapshot
      }
    }
  })
  const { createMcpTranscriptTools } = load(`${main}mcp/transcript-tools.ts`)
  const tools = createMcpTranscriptTools()
  trace.push([
    'discovery',
    tools.map(({ definition }) => ({ name: definition.name, annotations: definition.annotations }))
  ])
  for (const [tool, args] of [
    ['list_transcripts', { query: 'TITLE', limit: 1 }],
    ['get_transcript', { downloadId: 'media', limit: 1, query: 'Alpha' }],
    ['get_transcript', { downloadId: 'media', includeWords: true, startMs: 1 }],
    ['get_transcript', { downloadId: '', unexpected: true }],
    ['import_media', { paths: ['relative.wav'] }],
    ['start_transcription', { downloadId: 'media', speakerCount: 2 }],
    ['manage_transcription', { downloadId: 'media', action: 'rediarize' }],
    ['manage_transcription', { downloadId: 'media', action: 'select_source' }],
    ['manage_transcription', { downloadId: 'media', action: 'upgrade' }],
    ['update_transcript_segment', { downloadId: 'media', segmentId: 'one', startMs: -1 }],
    [
      'update_transcript_segment',
      { downloadId: 'media', segmentId: 'one', speakerId: null, text: '' }
    ],
    ['export_transcript', { downloadId: 'media', format: 'vtt' }],
    ['export_transcript', { downloadId: 'missing' }],
    ['export_subtitled_video', { downloadId: 'media' }]
  ]) {
    await capture(
      tools.find(({ definition }) => definition.name === tool).execute(args, controller.signal),
      trace,
      tool
    )
  }
  return observe(trace)
}

sourceCases['auto-fill/stop-in-flight'] = async (transform) => {
  const trace = []
  const ready = deferred()
  const timers = []
  const nativeRequire = createRequire(
    new URL('../../../../../packages/transcription-legacy/src/init-models.ts', import.meta.url)
  )
  const load = sourceLoader({
    $transform: transform,
    './model-manager': nativeRequire('./model-manager.ts')
  })
  const { startMinimalModelFill } = load('packages/transcription-legacy/src/init-models.ts')
  const job = startMinimalModelFill({
    models: {
      ensureReady: (options) => {
        trace.push(['ensure', options])
        return ready.promise
      }
    },
    delaysMs: [0, 5000],
    schedule: (callback, delay) => {
      trace.push(['scheduled', delay])
      timers.push(callback)
      return undefined
    },
    logger: { info: (message) => trace.push(['log', message]) },
    onReady: () => trace.push(['ready'])
  })
  await turnsUntil(() => timers.length === 1)
  timers[0]()
  await turnsUntil(() => trace.some(([kind]) => kind === 'ensure'))
  trace.push(['stop'])
  job.stop()
  ready.resolve()
  await turnsUntil(() => trace.some(([kind]) => kind === 'log'))
  return observe(trace)
}

sourceCases['cloud/checkpoint-on-disk'] = (transform) => cloudCheckpoint(transform, false)

sourceCases['cloud/legacy-span-tree'] = (transform) => cloudCheckpoint(transform, true)

async function cloudCheckpoint(transform, captureSpans) {
  const trace = []
  const acquired = transform?.useAcquiredCloud
  const tracing = captureSpans ? await spanCollector() : undefined
  const scratch = await mkdtemp(path.join(process.env.TMPDIR, 'cloud-'))
  const workRoot = acquired ? path.join(scratch, 'transcript-work') : scratch
  if (acquired) {
    await mkdir(workRoot)
  }
  const inputPath = path.join(workRoot, 'source.wav')
  const requestIds = []
  const network = new Error('fixture ambiguous failure')
  const conflict = Object.assign(new Error('fixture conflict'), {
    status: 409,
    code: 'AI_TRANSCRIPTION_FAILED'
  })
  let scenario
  let attempts
  let partials
  let close
  let auth
  if (acquired) {
    const { SyntheticModule } = await import('node:vm')
    auth = new SyntheticModule(['authClient', 'getDesktopAuthApiUrl'], function () {
      this.setExport('authClient', {
        getCookie: () => 'fixture',
        getSession: async () => ({ data: { user: { id: 'account' } } })
      })
      this.setExport('getDesktopAuthApiUrl', () => 'https://fixture.invalid')
    })
    await auth.link(() => assert.fail('Unexpected auth linkage'))
    await auth.evaluate()
  }
  const load = sourceLoader({
    ...tracing?.overrides,
    ...(acquired
      ? {
          $window: { URLSearchParams },
          $import: (id) => {
            assert.equal(id, '../auth-client')
            return auth
          },
          $fetch: async (url, { body }) => {
            const parsed = new URL(url)
            assert.equal(parsed.pathname, '/api/ai/transcription')
            const modelId = parsed.searchParams.get('modelId')
            const requestId = parsed.searchParams.get('requestId')
            assert.equal(modelId, 'model')
            try {
              const value = await transcribe(body, requestId)
              return { ok: true, json: async () => value }
            } catch (error) {
              if (error !== conflict) {
                throw error
              }
              return {
                ok: false,
                status: 409,
                headers: { get: () => null },
                json: async () => ({ code: conflict.code, error: conflict.message })
              }
            }
          },
          electron: { app: { getPath: () => scratch }, BrowserWindow: { getAllWindows: () => [] } },
          '../ffmpeg-manager': {
            ffmpegManager: { ensureInitialized: async () => '/usr/bin/ffmpeg' }
          },
          $require(id) {
            if (id === '@vidbee/transcription-legacy/attachments') {
              const { cloudRunnerLayer } = load(
                'packages/transcription-legacy/src/cloud-runner-owner.ts'
              )
              return { cloudRunnerLayer }
            }
          }
        }
      : {}),
    $transform: (source, file) => {
      const candidate = transform ? transform(source, file) : source
      const patched = candidate.replaceAll(
        'import.meta.url',
        JSON.stringify(pathToFileURL(path.join(root, file)).href)
      )
      return acquired && file === `${main}lib/legacy/DesktopCloudTranscription.entry.ts`
        ? `const { URLSearchParams } = window;\n${patched}`
        : patched
    }
  })
  const { cloudClipWav, runCloudTranscription } = load(
    'packages/transcription-legacy/src/cloud-runner.ts'
  )
  const wav = cloudClipWav(Buffer.alloc(3200))
  await writeFile(inputPath, wav)

  function label(id) {
    const index = requestIds.indexOf(id)
    if (index >= 0) {
      return `request-${index + 1}`
    }
    requestIds.push(id)
    return `request-${requestIds.length}`
  }

  async function checkpoint() {
    const directory = path.join(workRoot, 'vidbee-transcript')
    const keys = await readdir(directory)
    assert.equal(keys.length, 1)
    const file = path.join(directory, keys[0], 'cloud.json')
    const bytes = await readFile(file, 'utf8')
    const parsed = JSON.parse(bytes)
    for (const clip of parsed.clips) {
      label(clip.requestId)
    }
    return requestIds.reduce(
      (text, id, index) => text.replaceAll(id, `request-${index + 1}`),
      bytes
    )
  }

  try {
    const runner = acquired
      ? load(`${main}lib/cloud-transcription.ts`).runDesktopCloudTranscription
      : runCloudTranscription
    if (acquired) {
      close = activateCloud(load)
    }
    const execute = () =>
      runner({
        sourceFilePath: inputPath,
        workRoot,
        ffmpegPath: '/usr/bin/ffmpeg',
        taskId: 'fixture-task',
        accountId: 'account',
        modelId: 'model',
        signal: new AbortController().signal,
        onProgress: (...args) => trace.push(['progress', ...args]),
        onPartial: (segment) => {
          trace.push(['partial', segment])
          partials.push(checkpoint())
        },
        transcribe
      })
    for (scenario of ['ambiguous', 'recover', 'replay']) {
      trace.push(['begin', scenario])
      attempts = 0
      partials = []
      try {
        const result = await execute()
        trace.push(['result', result.result, result.durationMs, typeof result.cleanup])
      } catch (error) {
        trace.push(['failure', error === network, error.name, error.message])
      }
      for (const bytes of await Promise.all(partials)) {
        trace.push(['checkpoint at partial', bytes])
      }
      trace.push(['checkpoint after exit', await checkpoint()])
    }
    return observe(tracing ? tracing.read() : trace)
  } finally {
    close?.()
    await tracing?.dispose()
    await rm(scratch, { recursive: true, force: true })
  }

  async function transcribe(audio, requestId) {
    trace.push([
      'upload',
      label(requestId),
      Buffer.from(audio).subarray(0, 12).toString('hex'),
      audio.length,
      await checkpoint()
    ])
    if (scenario === 'ambiguous') {
      throw network
    }
    if (scenario === 'recover' && attempts++ === 0) {
      throw conflict
    }
    return {
      requestId,
      modelId: 'model',
      text: 'fixture speech',
      credits: 1,
      language: { unchecked: true }
    }
  }
}

sourceCases['selection-lifecycle/serial-local-import'] = (transform) =>
  serialLocalImport(transform, false)

sourceCases['selection-lifecycle/activated-local-import'] = (transform) =>
  serialLocalImport(transform, true)

async function serialLocalImport(transform, activated) {
  const trace = []
  const rows = []
  const admitted = deferred()
  const queue = {
    list: (options) => {
      trace.push(['list', options])
      return { tasks: rows, nextCursor: null }
    },
    get: (id) => {
      trace.push(['reread', id])
      return rows.find((row) => row.id === id)
    },
    importCompleted: async ({ input, output }) => {
      const task = {
        id: `media-${rows.length + 1}`,
        kind: input.kind,
        status: 'completed',
        ...(activated
          ? {
              parentId: null,
              createdAt: 1,
              updatedAt: 2,
              enteredStatusAt: 2,
              progress: createRequire(import.meta.url)('@vidbee/task-queue-legacy').EMPTY_PROGRESS
            }
          : {}),
        input,
        output
      }
      trace.push(['import', task])
      rows.push(task)
      return { id: task.id, created: true }
    }
  }
  const load = sourceLoader({
    $transform: transform,
    'node:fs': { existsSync: (file) => !file.includes('missing'), statSync: () => ({ size: 16 }) },
    './projection': {
      projectTaskForRendererHistory: (task) => {
        trace.push(['project', task.id])
        return { id: task.id, title: task.input.title }
      }
    },
    '@vidbee/transcription-legacy': {
      enqueueTranscription: async ({ queue: _queue, store: _store, ...input }) => {
        trace.push(['admit', input])
        if (input.downloadTaskId === 'media-1') {
          await admitted.promise
        }
      }
    },
    './legacy/DownloadsActivationRegistry': {
      downloadsActivation: activated
        ? {
            localImport: (input) => {
              trace.push(['activated cursor'])
              const cursor = load(`${main}lib/legacy/LocalImport.entry.ts`).localImportCursor(input)
              return {
                ...cursor,
                project() {
                  trace.push(['project cursor'])
                  return cursor.project()
                }
              }
            }
          }
        : undefined
    }
  })
  const { importLocalMediaFiles } = load(`${main}lib/import-local-media.ts`)
  const result = importLocalMediaFiles({
    queue,
    store: {},
    asrTier: 'minimal',
    language: 'en',
    paths: [
      '/fixture/one.wav',
      '/fixture/two.mkv',
      '/fixture/missing.wav',
      '/fixture/document.txt',
      '/fixture/one.wav'
    ]
  })
  for (let turn = 0; turn < 10; turn++) {
    await Promise.resolve()
  }
  trace.push(['while first admission pending', rows.map(({ id }) => id)])
  admitted.resolve()
  trace.push(['result', await result])
  return observe(trace)
}

sourceCases['auto-fill/completion-coordinator'] = async (transform) => {
  const trace = []
  const firstCaption = deferred()
  const sample = await mkdtemp(path.join(process.env.TMPDIR, 'coordinator-'))
  const audio = path.join(sample, 'sample.wav')
  await writeFile(audio, 'fixture bytes')
  const task = (id) => ({ id, kind: 'audio', input: { title: id }, status: 'completed' })
  const tasks = ['before', 'during-subscribe', 'later-1', 'later-2'].map(task)
  let subscriber
  let enabled = false
  const store = {
    getLatestForDownload: (id) => {
      trace.push(['latest', id])
      return null
    }
  }
  const complete = (id) => subscriber?.({ type: 'transition', to: 'completed', taskId: id })
  const queue = {
    get: (id) => {
      trace.push(['get', id])
      return tasks.find((item) => item.id === id)
    },
    subscribe: (listener) => {
      trace.push(['subscribe'])
      subscriber = listener
      complete('during-subscribe')
      return () => {
        trace.push(['unsubscribe'])
        subscriber = undefined
      }
    }
  }
  const scope = Scope.makeUnsafe()
  const observerHost = {
    startHostGpuProbe() {},
    preferredCaptionLanguages: () => [],
    broadcastModelPrep() {},
    installRetainedTranscriptHost: () => () => {}
  }
  const selected = transform?.useAcquiredCoordinator
  const require = createRequire(import.meta.url)
  const { CaptionImport } = require('@vidbee/transcription/CaptionImport.service')
  const selectedPorts = {
    '../transcript-host': observerHost,
    '../ai-skill-auto-run': {},
    '../import-local-media': {},
    '../source-file': {
      resolveTaskSourceFile: ({ id }) => {
        trace.push(['source', id])
        return audio
      }
    },
    '../../settings.compatibility': {
      settingsManager: {
        get: () => {
          trace.push(['enabled', enabled])
          return enabled
        }
      }
    },
    './DownloadsActivationRegistry': {
      downloadsActivation: {
        queue: {
          runSync: (program) => {
            const { DesktopQueueHost } = load(`${main}lib/DesktopQueueHost.service.ts`)
            return Effect.runSync(
              Effect.provideService(program, DesktopQueueHost, {
                queue: Effect.succeed({
                  subscribe: (listener) => Effect.sync(() => queue.subscribe(listener)),
                  get: (id) => Effect.sync(() => queue.get(id))
                })
              })
            )
          }
        }
      }
    },
    './TranscriptStore.entry': {
      getNativeTranscriptStore: () => ({
        getLatestForDownload: (id) => Effect.sync(() => store.getLatestForDownload(id))
      })
    },
    '@vidbee/transcription/CaptionImport.layer': {
      layer: Layer.succeed(CaptionImport, {
        download: ({ downloadTaskId }) =>
          Effect.promise(async () => {
            trace.push(['caption', downloadTaskId])
            if (downloadTaskId === 'later-2') {
              await firstCaption.promise
            }
            return null
          })
      })
    }
  }
  const load = sourceLoader({
    ...(selected ? selectedPorts : {}),
    $transform: (source, file) => {
      const candidate = transform ? transform(source, file) : source
      return candidate.replaceAll(
        'import.meta.url',
        JSON.stringify(pathToFileURL(path.join(root, file)).href)
      )
    }
  })
  try {
    const coordinator = selected
      ? (() => {
          const { transcriptHostLayer } = load(`${main}lib/legacy/TranscriptHost.entry.ts`)
          const { TranscriptHost } = load(`${main}lib/DesktopTranscript.service.ts`)
          const services = Effect.runSync(Layer.buildWithScope(transcriptHostLayer, scope))
          const owner = Context.get(services, TranscriptHost)
          return {
            start: () => Effect.runSync(owner.startAutoTranscription),
            stop: () => Effect.runSync(owner.stopAutoTranscription),
            flushPending: () => Effect.runPromise(owner.flushDeferredAutoTranscriptions)
          }
        })()
      : new (load('packages/transcription-legacy/src/coordinator.ts').AutoTranscriptionCoordinator)(
          {
            queue,
            store,
            isEnabled: () => {
              trace.push(['enabled', enabled])
              return enabled
            },
            resolveSourceFile: ({ id }) => {
              trace.push(['source', id])
              return audio
            },
            tryImportCaptions: ({ downloadTaskId }) => {
              trace.push(['caption', downloadTaskId])
              return downloadTaskId === 'later-2' ? firstCaption.promise : Promise.resolve(false)
            }
          }
        )
    complete('before')
    coordinator.start()
    await turnsUntil(() =>
      trace.some(([kind, id]) => kind === 'caption' && id === 'during-subscribe')
    )
    for (let turn = 0; turn < 20; turn++) {
      await Promise.resolve()
    }
    complete('later-1')
    await turnsUntil(() => trace.some(([kind]) => kind === 'enabled'))
    for (let turn = 0; turn < 20; turn++) {
      await Promise.resolve()
    }
    enabled = true
    complete('later-2')
    await turnsUntil(() => trace.some(([kind, id]) => kind === 'caption' && id === 'later-2'))
    coordinator.stop()
    firstCaption.resolve(false)
    for (let turn = 0; turn < 20; turn++) {
      await Promise.resolve()
    }
    await coordinator.flushPending()
    return observe(trace)
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    await rm(sample, { recursive: true, force: true })
  }
}

sourceCases['model-tasks/host-tier-overlap'] = async (transform) => {
  const { host, trace, state, closeModels } = hostFixture(transform)
  try {
    state.modelWaits = { balanced: deferred(), 'whisper-base': deferred() }
    const failure = new Error('fixture provider settings failure')
    state.onSettingsWrite = (key, value) => {
      if (
        key === 'transcriptionProvider' &&
        value === 'local' &&
        host.readActiveAsrTier() === 'balanced'
      ) {
        throw failure
      }
    }
    await capture(host.ensureAsrTier('minimal'), trace, 'already ready')
    const a = capture(host.setActiveAsrTier('balanced'), trace, 'balanced', failure)
    const b = capture(host.setActiveAsrTier('whisper-base'), trace, 'whisper-base', failure)
    await turnsUntil(() => trace.filter(([kind]) => kind === 'wait tier').length === 2)
    state.modelReadiness.push('whisper-base')
    state.modelWaits['whisper-base'].resolve()
    await b
    state.modelReadiness.push('balanced')
    state.modelWaits.balanced.resolve()
    await a
    trace.push(['active after failures', host.readActiveAsrTier()])
    await capture(host.deleteAsrTier('balanced'), trace, 'delete active guard')
    return observe(trace)
  } finally {
    closeModels()
  }
}

sourceCases['selection-lifecycle/activation-before-failure'] = async (transform) => {
  const { host, trace, state } = hostFixture(transform)
  const failure = new Error('fixture admission failure')
  state.onAdmission = () => {
    throw failure
  }
  await capture(host.rediarizeTranscription('media', 2), trace, 'rediarize', failure)
  await capture(host.upgradeAndRetranscribe('missing', 'balanced'), trace, 'upgrade missing parent')
  state.active = undefined
  const head = { ...state.heads[0], id: 'caption', sourceKind: 'captions', language: 'es' }
  const transcript = {
    ...head,
    segments: [{ startMs: 0, endMs: 1000, text: 'captions', speakerId: null }],
    speakers: []
  }
  state.heads = [head]
  state.additionalRecord = transcript
  // The store's latest read returns the persisted record with its segment body.
  state.heads[0] = transcript
  await capture(
    host.selectTranscriptSource('media', 'captions:es'),
    trace,
    'caption overlay',
    failure
  )
  return observe(trace)
}

sourceCases['subtitle-publication/executor-commit'] = (transform) =>
  subtitleExecutor(transform, false)

sourceCases['subtitle-publication/cancel-after-rename'] = (transform) =>
  subtitleExecutor(transform, true)

async function subtitleExecutor(transform, cancellation) {
  const trace = []
  const cleanupFailure = new Error('fixture cleanup failure')
  let mode
  let runner
  const cleanupStarted = deferred()
  const renameStarted = deferred()
  const releaseRename = deferred()
  const SubtitleDownloadExecutor = subtitleCandidate(transform).makeExecutor({
    commit: (input) => {
      trace.push(['commit', input])
      if (mode === 'store-fails') {
        throw new Error('fixture store failure')
      }
      return { id: 'transcript' }
    },
    remove: async (file, options) => {
      trace.push(['cleanup', file, options])
      if (mode === 'finish-and-cleanup-fail') {
        cleanupStarted.resolve()
        await Promise.resolve()
        throw cleanupFailure
      }
    },
    fetch: async (url, options, signal) => {
      trace.push(['extract', url, options.format, signal.aborted])
      options.onProcess({ pid: 7 })
      return {
        path: '/fixture/published.srt',
        bytes: 41,
        format: options.format,
        title: '  proposed title  ',
        language: 'en',
        segmentCount: 1,
        snapshot: {
          duration: 0.526,
          segments: [{ start: 0.0015, end: 0.5255, text: 'caption' }],
          cookieSources: [{ type: 'file' }]
        }
      }
    },
    rename: async (...args) => {
      trace.push(['rename', ...args])
      if (cancellation) {
        renameStarted.resolve()
        await releaseRename.promise
        trace.push(['rename finished'])
      }
    }
  })
  const modes = cancellation ? ['cancel'] : ['success', 'store-fails', 'finish-and-cleanup-fail']
  for (mode of modes) {
    trace.push(['begin', mode])
    const finished = deferred()
    runner = new SubtitleDownloadExecutor().run(
      {
        taskId: 'task',
        attemptId: 'attempt',
        input: { url: 'https://video.invalid/fixture' }
      },
      {
        onSpawn: (event) => trace.push(['journal', event]),
        onFinish: (event) => {
          trace.push(['finish', event])
          if (mode === 'finish-and-cleanup-fail') {
            throw new Error('fixture callback failure')
          }
          finished.resolve()
        }
      }
    )
    if (cancellation) {
      await renameStarted.promise
      const reply = capture(runner.cancel(), trace, 'cancel reply')
      trace.push(['cancel returned before rename'])
      releaseRename.resolve()
      await reply
    } else if (mode === 'finish-and-cleanup-fail') {
      await cleanupStarted.promise
      await capture(runner.cancel(), trace, 'cleanup outcome', cleanupFailure)
    } else {
      await finished.promise
    }
  }
  return observe(trace)
}

sourceCases['read-projectors/paging-and-ties'] = (transform) => {
  const { host, trace, state } = hostFixture(transform)
  const [parent, child] = state.tasks
  const second = { ...parent, id: 'secondary' }
  const peer = { ...child, id: 'tie-second', status: 'processing', createdAt: 5 }
  const first = { ...child, id: 'tie-first', createdAt: 5 }
  const newer = { ...child, id: 'newest', status: 'queued', createdAt: 9 }
  const secondaryChild = { ...child, id: 'second-child', parentId: second.id, status: 'failed' }
  const [head] = state.heads
  state.heads = [
    { ...head, id: 'orphan-z', downloadTaskId: 'z-retained' },
    { ...head, id: 'orphan-a', downloadTaskId: 'a-retained' },
    { ...head, id: 'superseded', downloadTaskId: 'excluded', supersededAt: 9 },
    { ...head, transcriptionTaskId: first.id }
  ]
  state.tasks = [parent, second, first, newer, peer, secondaryChild]
  state.pages = {
    first: { tasks: [secondaryChild, first, parent], nextCursor: 'second' },
    second: { tasks: [newer, peer, second], nextCursor: null }
  }
  trace.push(['map', host.getTranscriptStatusMap()])
  return observe(trace)
}

sourceCases['read-projectors/sql-restoration'] = (transform) => {
  const Database = createRequire(path.join(root, 'apps/desktop/package.json'))('better-sqlite3')
  const trace = []
  const db = new Database(':memory:', { verbose: (sql) => trace.push(sql) })
  try {
    const load = sourceLoader({
      $transform: transform,
      $Date: class extends Date {
        static now() {
          return 17
        }
      },
      '../database': { getDatabaseConnection: () => ({ sqlite: db }) }
    })
    const store = transform?.useAcquiredStore
      ? load(`${main}lib/legacy/TranscriptStore.entry.ts`).getTranscriptStore()
      : new (load('packages/transcription-legacy/src/transcript-store.ts').TranscriptStore)({
          db,
          clock: () => 17
        })
    const result = {
      resultKind: 'transcript',
      modelVersion: 'fixture',
      asrTier: null,
      language: 'en',
      sourceKind: 'asr',
      speakers: [],
      segments: [
        {
          startMs: 25,
          endMs: 90,
          text: 'speech',
          speakerKey: null,
          words: [{ text: 'speech', startMs: 25, endMs: 90 }],
          confidence: 0.5
        }
      ]
    }
    store.commit({
      transcriptId: 'old',
      downloadTaskId: 'media',
      transcriptionTaskId: 'task-old',
      result
    })
    store.commit({
      transcriptId: 'current',
      downloadTaskId: 'media',
      transcriptionTaskId: 'task-current',
      result
    })
    db.prepare("UPDATE transcript_segments SET id = 'cue-' || transcript_id").run()
    db.prepare(
      "UPDATE transcripts SET result_kind = 'future-kind', source_kind = 'future-source', asr_tier = 'future-tier' WHERE id = 'current'"
    ).run()
    trace.length = 0
    trace.push(['heads', store.listHeadsForDownload('media')])
    trace.push(['latest', store.getLatestForDownload('media')])
    trace.push(['cues', store.listPlaybackCues('current')])
    trace.push(['absent', store.getById('missing')])
    return observe(trace)
  } finally {
    db.close()
  }
}

sourceCases['selection-lifecycle/empty-asr-view'] = async (transform) => {
  const { host, trace, state } = hostFixture(transform)
  const [head] = state.heads
  state.heads = [{ ...head, resultKind: 'no-speech' }]
  await capture(host.selectTranscriptSource('media', 'asr'), trace, 'select empty ASR')
  state.active = undefined
  state.tasks = [state.tasks[0]]
  state.heads = [
    {
      ...head,
      id: 'subtitle-row',
      transcriptionTaskId: null,
      sourceKind: 'captions',
      language: 'es'
    },
    ...state.heads
  ]
  trace.push(['after ASR stops and captions arrive', host.readTranscriptDetail('media')])
  return observe(trace)
}

sourceCases['model-tasks/reentrant-subscribe'] = async (transform) => {
  const trace = []
  let task = { status: 'running' }
  let listener
  const queue = {
    get(id) {
      trace.push(['get', id, task?.status])
      return task
    },
    subscribe(callback) {
      trace.push(['subscribe'])
      listener = callback
      task = { status: 'completed' }
      callback()
      trace.push(['subscribe returned'])
      return () => {
        trace.push(['unsubscribe'])
        listener = undefined
      }
    }
  }
  const {
    tasks: { waitForAsrModelTask },
    close
  } = loadModelQueueFixture(queue, () => 'unused', transform)
  try {
    const done = capture(waitForAsrModelTask('model'), trace, 'reply')
    trace.push(['wait returned', Boolean(listener)])
    task = undefined
    listener?.()
    await done
    return observe(trace)
  } finally {
    close()
  }
}

sourceCases['model-tasks/executor-outcomes'] = async (transform) => {
  const trace = []
  const load = sourceLoader({ $transform: transform, $Date: FixtureDate })
  const Executor = transform?.useAcquiredModels
    ? load(`${main}lib/legacy/AsrModelExecutor.entry.ts`).DesktopAsrModelExecutor
    : load(`${main}lib/asr-model-executor.ts`).AsrModelExecutor
  for (const scenario of [
    'invalid',
    'load error',
    'ready',
    'missing',
    'transfer error',
    'cancel',
    'pause'
  ]) {
    trace.push(['begin', scenario])
    const ready = deferred()
    const loaded = deferred()
    const finished = deferred()
    const models = {
      subscribe(listener) {
        trace.push(['subscribe'])
        listener({
          downloads: [
            { tier: 'minimal', received: 5, total: 10 },
            { tier: 'minimal', received: 9, total: null },
            { tier: 'balanced', received: 30, total: 90 }
          ]
        })
        return () => trace.push(['unsubscribe'])
      },
      ensureReady(input) {
        trace.push(['ensure', input])
        return ready.promise
      },
      status(...args) {
        trace.push(['status', ...args])
        return {
          ready: true,
          bytes: 20,
          files: [{ path: '/fixture/model', present: true, bytes: scenario === 'missing' ? 0 : 5 }]
        }
      },
      cancelDownload(tier) {
        trace.push(['cancel model', tier])
      }
    }
    const executor = new Executor(() => {
      trace.push(['load'])
      return loaded.promise
    })
    const run = executor.run(
      {
        taskId: 'model',
        attemptId: 'attempt',
        input: { options: { asrTier: scenario === 'invalid' ? 'future-tier' : 'minimal' } }
      },
      {
        onStd: (event) => trace.push(['std', event]),
        onProgress: (event) => trace.push(['progress', event]),
        onFinish(event) {
          trace.push(['finish', event])
          finished.resolve()
        }
      }
    )
    trace.push(['run returned'])
    if (scenario === 'load error') {
      loaded.reject(new Error('fixture load error'))
    } else if (scenario !== 'invalid') {
      loaded.resolve(models)
      await turnsUntil(() => trace.at(-1)[0] === 'ensure')
      if (scenario === 'transfer error') {
        ready.reject(new Error('fixture transfer error'))
      } else if (scenario === 'cancel' || scenario === 'pause') {
        const reply = run[scenario]().then(() => trace.push(['cancel reply']))
        await Promise.resolve()
        trace.push(['before transfer cleanup', trace.at(-1)[0]])
        ready.resolve()
        await reply
      } else {
        ready.resolve()
      }
    }
    await finished.promise
  }
  return observe(trace)
}

sourceCases['auto-fill/pending-and-removal'] = async (transform) => {
  const trace = []
  const held = deferred()
  const work = await mkdtemp(path.join(process.env.TMPDIR, 'auto-fill-'))
  const sourceFile = path.join(work, 'media.wav')
  await writeFile(sourceFile, 'fixture')
  const ids = ['queued-z', 'queued-a', 'removed']
  const tasks = new Map(
    ids.map((id) => [id, { id, kind: 'audio', input: { title: id }, status: 'completed' }])
  )
  let ready = false
  let subscriber
  const load = sourceLoader({
    $transform: (source, file) =>
      (transform ? transform(source, file) : source).replaceAll(
        'import.meta.url',
        JSON.stringify(pathToFileURL(path.join(root, file)).href)
      )
  })
  const { AutoTranscriptionCoordinator } = load('packages/transcription-legacy/src/coordinator.ts')
  const coordinator = new AutoTranscriptionCoordinator({
    queue: {
      get(id) {
        trace.push(['get', id, tasks.has(id)])
        return tasks.get(id)
      },
      list(query) {
        trace.push(['list', query.parentId])
        return { tasks: [], nextCursor: null }
      },
      async add(input) {
        trace.push(['admit', input.parentId, input.priority, input.maxAttempts])
        return { id: input.parentId }
      },
      subscribe(listener) {
        subscriber = listener
        return () => {
          subscriber = undefined
        }
      }
    },
    store: {
      getLatestForDownload(id) {
        trace.push(['head', id])
        return null
      }
    },
    isEnabled: () => true,
    isModelsReady() {
      trace.push(['models', ready])
      return ready
    },
    resolveSourceFile: () => sourceFile,
    tryImportCaptions({ downloadTaskId }) {
      trace.push(['captions', downloadTaskId])
      return downloadTaskId === 'removed' ? held.promise : Promise.resolve(false)
    }
  })
  const complete = (id) => subscriber({ type: 'transition', to: 'completed', taskId: id })
  try {
    coordinator.start()
    let checks = 0
    for (const id of ['queued-z', 'queued-a', 'queued-z']) {
      complete(id)
      checks += 1
      await turnsUntil(() => trace.filter(([kind]) => kind === 'models').length === checks)
    }
    complete('removed')
    await turnsUntil(() => trace.at(-1)[1] === 'removed' && trace.at(-1)[0] === 'captions')
    tasks.delete('removed')
    held.resolve(false)
    await turnsUntil(() =>
      trace.some(([kind, id, exists]) => kind === 'get' && id === 'removed' && !exists)
    )
    trace.push(['flush'])
    ready = true
    await coordinator.flushPending()
    trace.push(['flush again'])
    await coordinator.flushPending()
    return observe(trace)
  } finally {
    coordinator.stop()
    await rm(work, { recursive: true, force: true })
  }
}

sourceCases['external/extension-job-lifecycle'] = async (transform) => {
  const trace = []
  const extracts = []
  let tokenCount = 0
  const load = sourceLoader({
    $transform: transform,
    $Date: FixtureDate,
    'node:crypto': {
      ...createRequire(import.meta.url)('node:crypto'),
      randomBytes: () => Buffer.alloc(32, ++tokenCount)
    },
    './remote-captions': {
      emptyCaptionSnapshot: (status = 'running') => ({ status, updatedAt: 1234 }),
      extractRemoteCaptions: (url, options) => {
        trace.push(['extract', url, options.language])
        const result = deferred()
        extracts.push(result)
        options.onProcess({ kill: () => trace.push(['kill', url]) })
        return result.promise
      }
    }
  })
  const { clearExtensionTranscripts, handleExtensionTranscript } = load(
    `${main}lib/extension-transcript.ts`
  )
  const origin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  load(`${main}lib/extension-origin.ts`).configureDevelopmentExtensionOrigins(false, origin)
  const prefix = '/extension/v1/transcript'
  const input = {
    sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    requestId: '00000000-0000-4000-8000-000000000001',
    language: ' en '
  }
  async function request(method, pathname, token, payload) {
    let body
    await handleExtensionTranscript(
      {
        method,
        headers: { origin, authorization: `Bearer ${token}` },
        async *[Symbol.asyncIterator]() {
          trace.push(['read body'])
          yield JSON.stringify(payload)
        }
      },
      {
        setHeader() {},
        writeHead(status) {
          trace.push(['status', status])
        },
        end(value) {
          body = JSON.parse(value)
          trace.push(['body', body])
        }
      },
      pathname,
      (value, requestOrigin) => {
        trace.push(['consume start token', value, requestOrigin])
        return value === 'start-token'
      }
    )
    return body
  }
  const first = await request('POST', prefix, 'start-token', input)
  const job = `${prefix}/${first.id}`
  await request('POST', prefix, 'start-token', input)
  await request('GET', job, first.token)
  await request('GET', job, 'invalid')
  await request('POST', `${job}/cancel`, first.token)
  await request('GET', job, first.token)
  extracts[0].resolve({ status: 'ready', updatedAt: 5678, cues: [{ text: 'late cue' }] })
  await Promise.resolve()
  await request('GET', job, first.token)
  const refreshed = await request('POST', prefix, 'start-token', { ...input, refresh: true })
  await request('GET', job, first.token)
  await request('GET', job, refreshed.token)
  clearExtensionTranscripts()
  await request('GET', job, refreshed.token)
  return observe(trace)
}

sourceCases['auto-fill/retry-schedule'] = async (transform) => {
  const trace = []
  const timers = []
  const attempts = []
  const nativeRequire = createRequire(
    new URL('../../../../../packages/transcription-legacy/src/init-models.ts', import.meta.url)
  )
  const { startMinimalModelFill } = sourceLoader({
    $transform: transform,
    './model-manager': nativeRequire('./model-manager.ts')
  })('packages/transcription-legacy/src/init-models.ts')
  const fill = startMinimalModelFill({
    models: {
      ensureReady(options) {
        trace.push(['ensure', options])
        const attempt = deferred()
        attempts.push(attempt)
        return attempt.promise
      }
    },
    schedule(callback, delay) {
      timers.push(callback)
      trace.push(['scheduled', delay, timers.length])
      return timers.length
    },
    logger: {
      warn: (message, error) => trace.push(['warning', message, error.message]),
      info: (message) => trace.push(['info', message])
    },
    onReady: () => trace.push(['ready'])
  })
  for (let attempt = 0; attempt < 8; attempt++) {
    timers[attempt]()
    await turnsUntil(() => attempts.length === attempt + 1)
    if (attempt === 7) {
      attempts[attempt].resolve()
    } else {
      attempts[attempt].reject(new Error('fixture transfer failure'))
      await turnsUntil(() => timers.length === attempt + 2)
    }
  }
  await turnsUntil(() => trace.at(-1)[0] === 'ready')
  fill.stop()
  timers.at(-1)()
  await Promise.resolve()
  return observe(trace)
}

sourceCases['remote-captions/node-timer-lifetime'] = async (transform) => {
  const { EventEmitter } = await import('node:events')
  const nativeTimers = []
  const trace = []
  const bound = deferred()
  const child = new EventEmitter()
  child.ytDlpProcess = { kill: (signal) => trace.push(['signal', signal]) }
  const controller = new AbortController()
  const reason = new Error('fixture abort')
  const load = sourceLoader({
    $transform: transform,
    $Date: FixtureDate,
    $setTimeout(callback, ms) {
      const timer = setTimeout(callback, ms)
      nativeTimers.push({ timer, ms })
      return timer
    },
    'node:fs/promises': {
      mkdtemp: async () => '/fixture/extractor',
      rm: async (file) => trace.push(['rm', file])
    },
    '../settings.compatibility': { settingsManager: { getAll: () => ({}) } },
    './extension-cookies': { applyExtensionCookieSettings: async () => null },
    './command-utils': { buildCaptionExtractArgs: () => [] },
    '@vidbee/task-queue-legacy/process': { lowerChildPriority() {} },
    './ytdlp-manager': { ytdlpManager: { getInstance: () => ({ exec: () => child }) } }
  })
  const { extractRemoteCaptions } = load(`${main}lib/remote-captions.ts`)
  try {
    const outcome = capture(
      extractRemoteCaptions('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
        signal: controller.signal,
        onProcess: () => bound.resolve()
      }),
      trace,
      'outcome',
      reason
    )
    await bound.promise
    trace.push(['before abort', nativeTimers.map(({ timer, ms }) => [ms, timer.hasRef()])])
    controller.abort(reason)
    trace.push(['after abort', nativeTimers.map(({ timer, ms }) => [ms, timer.hasRef()])])
    child.emit('close', null)
    await outcome
    return observe(trace)
  } finally {
    for (const { timer } of nativeTimers) {
      clearTimeout(timer)
    }
  }
}

async function spanCollector() {
  const [Layer, ManagedRuntime, Tracer] = await Promise.all([
    import('effect/Layer'),
    import('effect/ManagedRuntime'),
    import('effect/Tracer')
  ])
  const spans = []
  const runtimes = []
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    }
  })
  return {
    overrides: {
      'effect/ManagedRuntime': {
        ...ManagedRuntime,
        make(layer) {
          const runtime = ManagedRuntime.make(
            Layer.merge(layer, Layer.succeed(Tracer.Tracer, tracer))
          )
          runtimes.push(runtime)
          return runtime
        }
      }
    },
    read: () =>
      spans
        // Pipe reads can coalesce or split bytes differently between native runs.
        .filter((span, index) => {
          const previous = spans[index - 1]
          return (
            span.name !== 'Audio.processEvent' ||
            previous?.name !== span.name ||
            previous.parent !== span.parent ||
            previous.status.exit?._tag !== span.status.exit?._tag
          )
        })
        .map(({ name, parent, status }) => [
          name,
          parent._tag === 'Some' ? parent.value.name : null,
          status._tag === 'Ended' ? status.exit._tag : status._tag
        ]),
    dispose: () => Promise.all(runtimes.map((runtime) => runtime.dispose()))
  }
}

sourceCases['remote-captions/sidecar-selection'] = async (transform) => {
  const { EventEmitter } = await import('node:events')
  const work = await mkdtemp(path.join(process.env.TMPDIR, 'caption-sidecars-'))
  const trace = []
  const started = deferred()
  const child = new EventEmitter()
  const load = sourceLoader({
    $transform: transform,
    $Date: FixtureDate,
    'node:os': { tmpdir: () => work },
    'node:fs/promises': {
      mkdtemp,
      readFile,
      readdir: async (directory) => (await readdir(directory)).sort(),
      rm
    },
    '../settings.compatibility': { settingsManager: { getAll: () => ({}) } },
    './extension-cookies': { applyExtensionCookieSettings: async () => null },
    './command-utils': { buildCaptionExtractArgs: (_url, output) => [output] },
    '@vidbee/task-queue-legacy/process': { lowerChildPriority() {} },
    './ytdlp-manager': {
      ytdlpManager: {
        getInstance: () => ({
          exec([output]) {
            started.resolve(path.dirname(output))
            return child
          }
        })
      }
    }
  })
  const { extractRemoteCaptions } = load(`${main}lib/remote-captions.ts`)
  try {
    const outcome = extractRemoteCaptions('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
      language: 'es'
    })
    const directory = await started.promise
    await writeFile(
      path.join(directory, 'sample.info.json'),
      JSON.stringify({ title: 'Fixture caption video', uploader: 'Fixture author', duration: 4 })
    )
    await writeFile(
      path.join(directory, 'sample.es.srt'),
      '1\n00:00:00,005 --> 00:00:01,015\nEspañol\n\n2\n00:00:02,000 --> 00:00:02,000\nEmpty window\n'
    )
    await writeFile(
      path.join(directory, 'sample.en.vtt'),
      'WEBVTT\n\n00:00:00.123 --> 00:00:01.456\nEnglish\n'
    )
    child.emit('close', 0)
    const result = await outcome
    trace.push(['snapshot', result])
    trace.push(['after cleanup', await readdir(work)])
    return observe(trace)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

sourceCases['event-reply-trace/queue-and-model-subscribers'] = async (transform) => {
  const { host, trace, state } = hostFixture(transform)
  state.onFill = ({ onReady }) => {
    trace.push(['fill started'])
    state.fillReady = onReady
  }
  host.subscribeTranscriptBroadcasts()
  for (const event of [
    { type: 'other' },
    { type: 'transition', taskId: 'gone' },
    { type: 'snapshot-changed', task: { id: 'media' } },
    { type: 'snapshot-changed', task: { id: 'child' } },
    { type: 'transition', taskId: 'media' }
  ]) {
    trace.push(['event', event])
    state.queueListener(event)
  }
  host.startIdleMinimalModelFill()
  host.startIdleMinimalModelFill()
  trace.push(['model progress'])
  state.modelReadiness = []
  // The model manager hands its status to every listener.
  state.modelListener({ ready: false, files: [], downloads: [], tiers: [] })
  trace.push(['model ready'])
  state.modelReadiness = ['minimal']
  state.fillReady()
  await turnsUntil(() => trace.filter((entry) => entry[1] === 'transcript:models').length >= 6)
  if (transform?.useAcquiredHost) {
    assert.equal(state.nativeEnsure, 1)
  }
  return observe(trace)
}

sourceCases['external/library-path-promise'] = async (transform) => {
  const trace = []
  const mkdir = deferred()
  let next = 0
  const { libraryExportPath } = sourceLoader({
    $transform: transform,
    'node:fs/promises': {
      mkdir: async (dir, options) => {
        trace.push(['mkdir', dir, options])
        await mkdir.promise
      }
    },
    'node:crypto': {
      randomUUID: () => {
        trace.push(['uuid'])
        return `fixture-${++next}`
      }
    },
    '../settings.compatibility': {
      settingsManager: {
        get: (key) => {
          trace.push(['setting', key])
          return '/fixture/downloads'
        }
      }
    }
  })(`${main}lib/library-export.ts`)
  const pending = capture(libraryExportPath('../bad*name\t... ', 'vtt'), trace, 'default')
  trace.push(['returned'])
  for (let turn = 0; turn < 3; turn++) {
    await Promise.resolve()
  }
  trace.push(['release mkdir'])
  mkdir.resolve()
  await pending
  await capture(libraryExportPath('..', 'srt', '/fixture/explicit'), trace, 'fallback')
  await capture(libraryExportPath('字'.repeat(84), 'mkv', undefined), trace, 'length')
  return observe(trace)
}
