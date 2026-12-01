import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { expect, it } from '@effect/vitest'
import { layer as taskEventsLayer } from '@vidbee/task-queue/TaskEvents.layer'
import { TaskEvents } from '@vidbee/task-queue/TaskEvents.service'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as RpcGroup from 'effect/rpc/RpcGroup'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as RpcServer from 'effect/rpc/RpcServer'
import * as Scheduler from 'effect/Scheduler'
import * as S from 'effect/Schema'
import { transformSync } from 'esbuild'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service.ts'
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
import { Input, Output } from '../src/renderer/src/transport/ElectronRpc.model.ts'
import { DownloadsRpcs } from '../src/shared/Downloads.rpc.ts'

const index = 'apps/desktop/src/main/index.ts'
const transcript = 'apps/desktop/src/main/lib/transcript-host.ts'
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
  const host = source(transcript, base)
  const broadcast = evaluate(
    host.slice(host.indexOf('const sendToWindows ='), host.indexOf('// Each partial carries')),
    'sendToWindows',
    {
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
      setup()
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

const transition = async (fixture, base) => {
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
    const host = source(transcript, base)
    const subscribe = evaluate(
      host
        .slice(host.indexOf('export const subscribeTranscriptBroadcasts ='))
        .replace('export const', 'const'),
      'subscribeTranscriptBroadcasts',
      {
        getDesktopTaskQueueRef: () => ({
          get: () => task,
          subscribe: (listener) => runtime.runSync(events.subscribe(listener))
        }),
        broadcastTranscriptForDownload: (id) => fixture.broadcast('transcript:updated', id)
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

it('keeps every positional send synchronous and byte-identical for a window without Watch', async () => {
  const run = async (base) => {
    const fixture = windowEvents(base)
    await transition(fixture, base)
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
  expect(await run(false)).toEqual(baseline)
})

it('sends Started before the real wildcard transcript broadcast on the same task transition', async () => {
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
    await transition(candidate, false)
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
})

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

it('preserves both Error sends to the recreated window and none to the retired window', async () => {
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
    expect(fixture.raw).toEqual(baseline.raw)
    client.ack('72/2')
    await expect.poll(() => observations(fixture).length).toBeGreaterThan(0)
    client.ack('72/2')
    await new Promise((resolve) => setImmediate(resolve))
    const error = { _tag: 'Error', id: 'task', error: 'failed' }
    expect(observations(fixture)).toEqual([
      ['72/2', error],
      ['72/2', error]
    ])
  } finally {
    await client.stop()
  }
})
