import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { expect, it } from '@effect/vitest'
import { layer as taskEventsLayer } from '@vidbee/task-queue/TaskEvents.layer'
import { TaskEvents } from '@vidbee/task-queue/TaskEvents.service'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Rpc from 'effect/rpc/Rpc'
import * as RpcGroup from 'effect/rpc/RpcGroup'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as RpcServer from 'effect/rpc/RpcServer'
import * as Scheduler from 'effect/Scheduler'
import * as S from 'effect/Schema'
import { transformSync } from 'esbuild'
import { createStore } from 'jotai/vanilla'
import { vi } from 'vitest'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service.ts'
import { makeFoundationEvents } from '../src/main/FoundationEvents.service.ts'
import { downloadRecipientDelivery } from '../src/main/ipc/DownloadsDelivery.service.ts'
import {
  ElectronRpcAdmission,
  makeAdmission
} from '../src/main/ipc/ElectronRpcAdmission.service.ts'
import { ElectronRpcWire, makeServerProtocol } from '../src/main/ipc/ElectronRpcServer.layer.ts'
import '../src/main/legacy/IpcCoalescerActivation.entry.ts'
import { makeDownloadQueueHandlers } from '../src/main/lib/download-queue-events.ts'
import {
  createKeyedCoalescer,
  LOG_IPC_INTERVAL_MS,
  PROGRESS_IPC_INTERVAL_MS
} from '../src/main/lib/ipc-coalescer.ts'
import { makeTranscriptQueueSubscription } from '../src/main/lib/TranscriptHost.layer.ts'
import { makeVisibleRendererBinding } from '../src/renderer/src/legacy/RendererBinding.entry.ts'
import { makeDesktopDocument } from '../src/renderer/src/runtime/DesktopAtomRuntime.entry.ts'
import { failure } from '../src/renderer/src/transport/DocumentDelivery.errors.ts'
import { Registered } from '../src/renderer/src/transport/DocumentDelivery.model.ts'
import {
  Input,
  makeResourceBudget,
  makeRetentionLedger,
  Output
} from '../src/renderer/src/transport/ElectronRpc.model.ts'
import { DesktopRpcs } from '../src/shared/Desktop.rpc.ts'
import { DownloadsRpcs } from '../src/shared/Downloads.rpc.ts'

const index = 'apps/desktop/src/main/index.ts'
const transcriptSource = (base) =>
  source(
    base
      ? 'apps/desktop/src/main/lib/transcript-host.ts'
      : 'apps/desktop/src/main/lib/legacy/transcript-host.ts',
    base
  )
const source = (file, base) =>
  base
    ? execFileSync('git', ['show', `bc2af9bb:${file}`], { encoding: 'utf8' })
    : readFileSync(file, 'utf8')

const evaluate = (code, result, bindings) =>
  new Function(
    ...Object.keys(bindings),
    `${transformSync(code, { loader: 'ts' }).code}\nreturn ${result}`
  )(...Object.values(bindings))

const windowEvents = (base) => {
  const text = source(index, base)
  const engine = new EventEmitter()
  const raw = []
  const frames = []
  const makeWindow = (id) => ({
    isDestroyed: () => window?.webContents.id !== id,
    webContents: {
      id,
      send: (channel, payload) => {
        raw.push([id, channel, payload])
        if (channel === 'transcript:updated') {
          frames.push([`${id}/1`, { _tag: 'Transcript', id: payload }])
        }
      }
    }
  })
  let window = makeWindow(71)
  const sendToRenderer = evaluate(
    text.slice(
      text.indexOf('const sendToRenderer ='),
      text.indexOf('\n}', text.indexOf('const sendToRenderer =')) + 2
    ),
    'sendToRenderer',
    {
      getActiveMainWindow: () => window,
      publishFoundationKernel: ({ id }, payload, channel) => {
        downloadRecipientDelivery.publish(String(id), channel, payload)
      },
      log: {
        warn: (...args) => {
          throw args.at(-1)
        }
      }
    }
  )
  const setup = evaluate(
    text.slice(text.indexOf('const progressIpc ='), text.indexOf('const createDownloadId =')),
    'setupDownloadEvents',
    {
      createKeyedCoalescer,
      LOG_IPC_INTERVAL_MS,
      PROGRESS_IPC_INTERVAL_MS,
      downloadEngine: engine,
      sendToRenderer
    }
  )
  setup()
  const host = transcriptSource(base)
  const broadcast = evaluate(
    host.slice(host.indexOf('const sendToWindows ='), host.indexOf('// Each partial carries')),
    'sendToWindows',
    {
      transcriptPublications: undefined,
      BrowserWindow: { getAllWindows: () => (window ? [window] : []) },
      downloadRecipientDelivery,
      logger: {
        warn: (...args) => {
          throw args.at(-1)
        }
      }
    }
  )
  return {
    broadcast,
    engine,
    raw,
    frames,
    depart: () => {
      window = null
    },
    recreate: () => {
      window = makeWindow(72)
      // The base registered the app's listeners again for every created window.
      if (base) {
        setup()
      }
    }
  }
}

const watchRpc = DownloadsRpcs.requests.get('Downloads.Watch')
const group = RpcGroup.make(watchRpc)
const watchPayload = S.encodeSync(RpcSerialization.json.codecFor(watchRpc.payloadSchema))(undefined)
const encode = S.encodeSync(S.fromJsonString(Input))
const decode = S.decodeUnknownSync(S.fromJsonString(Output))
const decodeChunk = S.decodeUnknownSync(
  RpcSerialization.json.codecFor(S.NonEmptyArray(watchRpc.successSchema.success))
)

const watch = (fixture) => {
  let receive
  let close
  const admission = makeAdmission()
  const wire = {
    listen: (onFrame, onClose) =>
      Effect.sync(() => {
        receive = onFrame
        close = onClose
      }),
    authorize: () => Effect.succeed(true),
    account: (session) => Effect.succeed(session.split('/')[0]),
    send: (session, frame) =>
      Effect.sync(() => {
        const { message } = decode(frame)
        if (message._tag !== 'Chunk') {
          fixture.frames.push([session, message])
        }
        if (message._tag === 'Chunk') {
          for (const value of decodeChunk(message.values)) {
            fixture.frames.push([session, value])
          }
        }
      })
  }
  const make = Effect.fnUntraced(function* () {
    const server = yield* makeServerProtocol({
      isStream: () => true,
      encodeFailure: () => Effect.die(new Error('Unexpected transport termination'))
    })
    const streams = makeDownloadsStreams({
      server,
      epoch: 'test',
      coalesce: createKeyedCoalescer,
      recipientSource: true
    })
    const handlers = group.toLayer({
      'Downloads.Watch': (_payload, request) =>
        streams.watch(request.headers, (name, listener) => {
          fixture.engine.on(name, listener)
          return () => fixture.engine.off(name, listener)
        })
    })
    return yield* RpcServer.make(group, { onRequest: server.onRequest }).pipe(
      Effect.provide(handlers),
      Effect.provideService(RpcServer.Protocol, server.protocol)
    )
  })
  const fiber = Effect.runFork(
    Effect.scoped(
      make().pipe(
        Effect.provideService(ElectronRpcWire, wire),
        Effect.provideService(ElectronRpcAdmission, admission)
      )
    ),
    { scheduler: new Scheduler.MixedScheduler('sync') }
  )
  fiber.currentDispatcher.flush()
  const input = (session, message) => {
    receive(encode({ version: 1, session, client: 1, message }), session, session.split('/')[0])
    fiber.currentDispatcher.flush()
  }
  return {
    open: async (session) => {
      input(session, {
        _tag: 'Request',
        id: 'watch',
        tag: 'Downloads.Watch',
        payload: watchPayload,
        headers: []
      })
      await expect
        .poll(() => fixture.frames.at(-1))
        .toMatchObject([session, { _tag: 'Registered' }])
    },
    ack: (session) => input(session, { _tag: 'Ack', requestId: 'watch' }),
    close: (session) => {
      close(session)
      fiber.currentDispatcher.flush()
    },
    stop: () => Effect.runPromise(Fiber.interrupt(fiber))
  }
}

const transition = async (fixture, base, selected = !base) => {
  const runtime = ManagedRuntime.make(taskEventsLayer)
  try {
    const events = runtime.runSync(TaskEvents)
    const task = { id: 'task', kind: 'video', status: 'running' }
    const handlers = makeDownloadQueueHandlers({
      getTask: () => task,
      isLibrary: () => true,
      projectTask: ({ id }) => ({ id }),
      started: (id) => fixture.engine.emit('download-started', id)
    })
    runtime.runSync(events.on('transition', handlers.transition))
    const broadcast = (id) => fixture.broadcast('transcript:updated', id)
    const retainedTranscriptHost = selected
      ? {
          subscribeTranscriptBroadcasts: () =>
            runtime.runSync(
              makeTranscriptQueueSubscription({
                subscribe: (listener) =>
                  events.subscribe((event) => runtime.runSync(listener(event))).pipe(Effect.asVoid),
                get: () => Effect.succeed(task),
                broadcast: (id) => Effect.sync(() => broadcast(id))
              })
            )
        }
      : undefined
    const host = transcriptSource(base)
    const subscribe = evaluate(
      host
        .slice(
          host.indexOf('export const subscribeTranscriptBroadcasts ='),
          host.indexOf('\n}', host.indexOf('export const subscribeTranscriptBroadcasts =')) + 2
        )
        .replace('export const', 'const'),
      'subscribeTranscriptBroadcasts',
      {
        retainedTranscriptHost,
        getDesktopTaskQueueRef: () => ({
          get: () => task,
          subscribe: (listener) => runtime.runSync(events.subscribe(listener))
        }),
        broadcastTranscriptForDownload: broadcast
      }
    )
    subscribe()
    runtime.runSync(
      events.emit({ type: 'transition', taskId: task.id, from: 'queued', to: 'running' })
    )
  } finally {
    await runtime.dispose()
  }
}

const observations = (fixture) =>
  fixture.frames.flatMap(([session, frame]) =>
    frame._tag === 'Observation'
      ? [[session, frame.value]]
      : frame._tag === 'Transcript'
        ? [[session, frame]]
        : []
  )

it('keeps every positional send synchronous and sends each event once to a recreated window without Watch', async () => {
  const run = async (base, selected) => {
    const fixture = windowEvents(base)
    await transition(fixture, base, selected)
    fixture.engine.emit('download-log', 'task', 'A')
    fixture.engine.emit('download-progress', 'task', { percent: 37 })
    fixture.engine.emit('download-log', 'task', 'B')
    fixture.engine.emit('download-completed', 'task')
    fixture.broadcast('transcript:updated', 'task')
    fixture.depart()
    fixture.recreate()
    fixture.engine.emit('download-error', 'task', new Error('failed'))
    fixture.broadcast('transcript:updated', 'task')
    return fixture.raw
  }
  const baseline = await run(true)
  // The recreated window receives the base duplicate Error from both registrations.
  expect(baseline.filter(([, channel]) => channel === 'download:error')).toHaveLength(2)
  expect(baseline).toHaveLength(9)
  const duplicate = baseline.findIndex(([, channel]) => channel === 'download:error')
  const once = baseline.filter((_, index) => index !== duplicate)
  expect(await run(false, true)).toEqual(once)
  expect(await run(false, false)).toEqual(once)
})

it.each([true, false])(
  'sends Started before the real wildcard transcript broadcast with selected ownership %s',
  async (selected) => {
    const base = windowEvents(true)
    await transition(base, true)
    expect(base.raw).toEqual([
      [71, 'download:started', 'task'],
      [71, 'transcript:updated', 'task']
    ])
    const candidate = windowEvents(false)
    const client = watch(candidate)
    try {
      await client.open('71/1')
      await transition(candidate, false, selected)
      expect(candidate.raw).toEqual([[71, 'download:started', 'task']])
      expect(observations(candidate)).toEqual([])
      client.ack('71/1')
      await expect.poll(() => candidate.raw).toEqual(base.raw)
      expect(observations(candidate)).toEqual([
        ['71/1', { _tag: 'Started', id: 'task' }],
        ['71/1', { _tag: 'Transcript', id: 'task' }]
      ])
    } finally {
      await client.stop()
    }
  }
)

it('flushes pending progress and joined log at the terminal recipient across Watch installation', async () => {
  const fixture = windowEvents(false)
  const baseline = windowEvents(true)
  const progress = { percent: 37 }
  for (const { engine } of [fixture, baseline]) {
    engine.emit('download-log', 'task', 'A')
    engine.emit('download-progress', 'task', progress)
  }
  const client = watch(fixture)
  try {
    await client.open('71/1')
    for (const { engine } of [baseline, fixture]) {
      engine.emit('download-log', 'task', 'B')
      engine.emit('download-completed', 'task')
    }
    expect(fixture.raw).toEqual(baseline.raw)
    for (const size of [1, 2, 3]) {
      client.ack('71/1')
      await expect.poll(() => observations(fixture)).toHaveLength(size)
      if (observations(fixture).at(-1)?.[1]._tag === 'Completed') {
        break
      }
    }
    expect(observations(fixture)).toEqual([
      ['71/1', { _tag: 'Progress', id: 'task', progress }],
      ['71/1', { _tag: 'Log', id: 'task', chunk: 'AB' }],
      ['71/1', { _tag: 'Completed', id: 'task' }]
    ])
  } finally {
    await client.stop()
  }
})

it('sends one Error to the recreated window and none to the retired window', async () => {
  const fixture = windowEvents(false)
  const baseline = windowEvents(true)
  const client = watch(fixture)
  try {
    await client.open('71/1')
    client.close('71/1')
    for (const window of [baseline, fixture]) {
      window.depart()
      window.engine.emit('download-error', 'task', new Error('closed'))
      window.recreate()
    }
    await client.open('72/2')
    for (const window of [baseline, fixture]) {
      window.engine.emit('download-error', 'task', new Error('failed'))
    }
    expect(baseline.raw).toEqual([...fixture.raw, ...fixture.raw])
    client.ack('72/2')
    await expect.poll(() => observations(fixture).length).toBeGreaterThan(0)
    client.ack('72/2')
    await new Promise((resolve) => setImmediate(resolve))
    expect(observations(fixture)).toEqual([
      ['72/2', { _tag: 'Error', id: 'task', error: 'failed' }]
    ])
  } finally {
    await client.stop()
  }
})

// Fix round 2: transcript sends are held behind Watch acknowledgement by count
// only, and a renderer whose Watch ends returns to positional download sends.
const hostWindow = (id) => {
  const raw = []
  const warned = []
  let destroyed = false
  const window = {
    isDestroyed: () => destroyed,
    webContents: {
      id,
      send: (channel, payload) => {
        if (destroyed) {
          throw new Error('Object has been destroyed')
        }
        raw.push([channel, payload])
      }
    }
  }
  const host = transcriptSource(false)
  const broadcast = evaluate(
    host.slice(host.indexOf('const sendToWindows ='), host.indexOf('// Each partial carries')),
    'sendToWindows',
    {
      transcriptPublications: undefined,
      BrowserWindow: { getAllWindows: () => [window] },
      downloadRecipientDelivery,
      logger: { warn: (...args) => warned.push(args) }
    }
  )
  return {
    raw,
    warned,
    broadcast,
    destroy: () => {
      destroyed = true
    }
  }
}

const heldWatch = (recipient) => {
  const received = []
  const subscription = downloadRecipientDelivery.listen(recipient, {
    resources: makeResourceBudget(makeRetentionLedger().forWindow(recipient)),
    receive: (event) => received.push(event)
  })
  // The Registered chunk, then one unacknowledged Started observation.
  subscription.sent(1)
  downloadRecipientDelivery.publish(recipient, 'download:started', 'held')
  return {
    received,
    ...subscription,
    alive: () => {
      const before = received.length
      downloadRecipientDelivery.publish(recipient, 'download:started', 'alive')
      return received.length === before + 1
    }
  }
}

// Larger than the 4 MiB cut byte ceiling the old lease charged.
const oversized = { downloadTaskId: 'task', text: 'x'.repeat(5 * 1024 * 1024) }

it('holds a transcript:updated over 4 MiB behind one unacked observation without ending the Watch', () => {
  const watcher = heldWatch('931')
  const window = hostWindow(931)
  try {
    window.broadcast('transcript:updated', oversized)
    expect(window.raw).toEqual([])
    expect(watcher.alive()).toBe(true)
    watcher.sent(1)
    expect(window.raw).toEqual([['transcript:updated', oversized]])
    expect(watcher.received.map(({ id }) => id)).toEqual(['held', 'alive'])
  } finally {
    watcher.release()
  }
})

it('sends a transcript:partial over 4 MiB at once while an observation is unacked and keeps the Watch', () => {
  const watcher = heldWatch('932')
  const window = hostWindow(932)
  try {
    window.broadcast('transcript:partial', oversized)
    expect(window.raw).toEqual([['transcript:partial', oversized]])
    expect(watcher.alive()).toBe(true)
  } finally {
    watcher.release()
  }
})

it('sends partial captions and chat events once: typed to a watching window, raw to any other', () => {
  const events = makeFoundationEvents()
  const raw = []
  const typed = []
  const windows = [951, 952].map((id) => ({
    isDestroyed: () => false,
    webContents: { id, send: (channel, payload) => raw.push([id, channel, payload]) }
  }))
  const BrowserWindow = { getAllWindows: () => windows }
  const publish = (source) => (id, value) => source.publishObserved(String(id), () => value)
  const host = transcriptSource(false)
  const change = publish(events.transcriptChanges)
  const sendTranscript = evaluate(
    host.slice(host.indexOf('const sendToWindows ='), host.indexOf('// Each partial carries')),
    'sendToWindows',
    {
      transcriptPublications: { change: (id, channel, payload) => change(id, [channel, payload]) },
      BrowserWindow,
      downloadRecipientDelivery,
      logger: { warn: vi.fn() }
    }
  )
  const runner = source('apps/desktop/src/main/lib/agent-chat-runner.ts', false)
  const inProcess = vi.fn()
  const sendAgentEvent = evaluate(
    runner.slice(
      runner.indexOf('function broadcast(event'),
      runner.indexOf('/** Keep the thinking clock')
    ),
    'broadcast',
    {
      publishAgentEvent: inProcess,
      publishRecipientAgentEvent: publish(events.agentEvents),
      BrowserWindow
    }
  )
  const releases = [events.transcriptChanges, events.agentEvents].map((source) =>
    source.listen('951', (value) => typed.push(value))
  )
  sendTranscript('transcript:partial', 'p1')
  sendAgentEvent('e1')
  expect(typed.splice(0)).toEqual([['transcript:partial', 'p1'], 'e1'])
  expect(raw.splice(0)).toEqual([
    [952, 'transcript:partial', 'p1'],
    [952, 'ai:agent-event', 'e1']
  ])
  sendTranscript('transcript:updated', 'u1')
  expect(typed.splice(0)).toEqual([['transcript:updated', 'u1']])
  expect(raw.splice(0)).toEqual([
    [951, 'transcript:updated', 'u1'],
    [952, 'transcript:updated', 'u1']
  ])
  for (const release of releases) {
    release()
  }
  sendTranscript('transcript:partial', 'p2')
  sendAgentEvent('e2')
  expect(typed).toEqual([])
  expect(raw.map(([id, , payload]) => [id, payload])).toEqual([
    [951, 'p2'],
    [952, 'p2'],
    [951, 'e2'],
    [952, 'e2']
  ])
  expect(inProcess.mock.calls).toEqual([['e1'], ['e2']])
})

it('sends every held transcript update in order before the one that exceeds the 1024 held sends', () => {
  const watcher = heldWatch('933')
  const window = hostWindow(933)
  try {
    for (let held = 0; held < 1024; held++) {
      window.broadcast('transcript:updated', held)
    }
    expect(window.raw).toEqual([])
    window.broadcast('transcript:updated', 1024)
    expect(window.raw).toEqual(
      Array.from({ length: 1025 }, (_, held) => ['transcript:updated', held])
    )
    expect(watcher.alive()).toBe(true)
    watcher.sent(2)
    expect(window.raw).toHaveLength(1025)
  } finally {
    watcher.release()
  }
})

it('skips a held transcript update to a window destroyed before release, with no send and no warning', () => {
  const watcher = heldWatch('934')
  const window = hostWindow(934)
  try {
    window.broadcast('transcript:updated', 'held')
    window.destroy()
    watcher.sent(1)
    expect(window.raw).toEqual([])
    expect(window.warned).toEqual([])
  } finally {
    watcher.release()
  }
})

it('returns the renderer to positional download sends when its registered Watch ends', async () => {
  const session = 'fallback-document'
  const invoked = []
  const positional = []
  vi.stubGlobal('window', {
    electron: {
      ipcRenderer: {
        invoke: async (channel, ...args) => {
          invoked.push([channel, ...args])
          return [{ id: 'active' }]
        }
      }
    },
    api: {
      on: (channel, callback) => {
        positional.push([channel, callback])
        return callback
      },
      removeListener: (channel, callback) => {
        const index = positional.findIndex((entry) => entry[0] === channel && entry[1] === callback)
        if (index !== -1) {
          positional.splice(index, 1)
        }
      }
    }
  })
  let receive
  let endWatch
  const watchRpc = DesktopRpcs.requests.get('Downloads.Watch')
  const decodeInput = S.decodeUnknownSync(S.fromJsonString(Input))
  const encodeOutput = S.encodeUnknownSync(S.fromJsonString(Output))
  const document = makeDesktopDocument({
    sendLog: () => {},
    bridge: {
      connect: () => Promise.resolve({ version: 1, session, generation: 1 }),
      subscribe: (next) => {
        receive = next
        return () => {
          receive = undefined
        }
      },
      disconnect: () => {},
      send: (raw) => {
        const { client, message } = decodeInput(raw)
        if (message._tag !== 'Request') {
          return
        }
        const menu = message.tag === 'Player.WatchIconMenu'
        const registered = Registered.make({
          token: {
            document: session,
            client: String(client),
            generation: 1,
            family: menu ? 'player' : 'downloads',
            serial: client + (menu ? 100 : 0)
          },
          epoch: 'fallback-epoch'
        })
        receive?.(
          encodeOutput({
            session,
            client,
            message: {
              _tag: 'Chunk',
              requestId: message.id,
              values: [S.encodeSync(Registered)(registered)]
            }
          })
        )
        if (message.tag === 'Downloads.Watch') {
          endWatch = () =>
            receive?.(
              encodeOutput({
                session,
                client,
                message: {
                  _tag: 'Exit',
                  requestId: message.id,
                  exit: S.encodeSync(RpcSerialization.json.codecFor(Rpc.exitSchema(watchRpc)))(
                    Exit.fail(failure('StreamOverflow'))
                  )
                }
              })
            )
        }
      }
    }
  })
  try {
    const { ipcEvents, ipcServices, publishVisibleIpc, visibleLegacyPorts } = await import(
      '../src/renderer/src/lib/ipc.ts'
    )
    const binding = await makeVisibleRendererBinding(document, createStore())
    const { facade } = binding.makeSuppliers(visibleLegacyPorts())
    const releaseIpc = publishVisibleIpc(facade, binding.events, binding.downloadsReady)
    const started = []
    const handler = ipcEvents.on('download:started', (id) => started.push(id))
    const lease = binding.acquireVisibleBinding()
    await lease.ready
    expect(positional).toEqual([])
    endWatch()
    await expect.poll(() => positional.map(([channel]) => channel)).toContain('download:started')
    for (const [channel, callback] of positional) {
      if (channel === 'download:started') {
        callback('task')
      }
    }
    expect(started).toEqual(['task'])
    await expect(binding.downloadsReady()).resolves.toBeUndefined()
    await expect(ipcServices.download.getActiveDownloads()).resolves.toEqual([{ id: 'active' }])
    expect(invoked.map(([channel]) => channel)).toEqual([
      expect.stringContaining('getActiveDownloads')
    ])
    ipcEvents.removeListener('download:started', handler)
    lease.release()
    releaseIpc()
  } finally {
    await document.close()
    vi.unstubAllGlobals()
  }
  expect(positional).toEqual([])
})
