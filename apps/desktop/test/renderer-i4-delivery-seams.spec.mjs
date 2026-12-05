// Fix round 3 (rulings H2, H4): the main-side delivery seams the lane specs did not reach, the
// production publish route from the old send point, and the design's subscription capacity.
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as HashMap from 'effect/HashMap'
import * as O from 'effect/Option'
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
import {
  createKeyedCoalescer,
  LOG_IPC_INTERVAL_MS,
  PROGRESS_IPC_INTERVAL_MS
} from '../src/main/lib/ipc-coalescer.ts'
import {
  Input,
  makeResourceBudget,
  makeRetentionLedger,
  Output
} from '../src/renderer/src/transport/ElectronRpc.model.ts'
import { DownloadsRpcs } from '../src/shared/Downloads.rpc.ts'
import { YtDlpKernelStatus } from '../src/shared/types/ytdlp-kernel.ts'

const evaluate = (code, result, bindings) =>
  new Function(
    ...Object.keys(bindings),
    `${transformSync(code, { loader: 'ts' }).code}\nreturn ${result}`
  )(...Object.values(bindings))
const host = readFileSync('apps/desktop/src/main/lib/legacy/transcript-host.ts', 'utf8')
const makeBroadcast = (windows, warn = () => {}) =>
  evaluate(
    host.slice(host.indexOf('const sendToWindows ='), host.indexOf('// Each partial carries')),
    'sendToWindows',
    {
      transcriptPublications: undefined,
      BrowserWindow: { getAllWindows: () => windows() },
      downloadRecipientDelivery,
      logger: { warn }
    }
  )
const makeWindow = (id) => {
  const raw = []
  return {
    raw,
    window: {
      isDestroyed: () => false,
      webContents: { id, send: (channel, payload) => raw.push([channel, payload]) }
    }
  }
}
const budget = (id) => makeResourceBudget(makeRetentionLedger().forWindow(id))
const cut = (resources) => O.getOrUndefined(HashMap.get(resources.stats(), 'cut'))
const listen = (recipient, resources = budget(recipient)) => {
  const received = []
  const subscription = downloadRecipientDelivery.listen(recipient, {
    resources,
    receive: (event) => received.push(event)
  })
  subscription.sent(1) // the Registered chunk
  return { received, ...subscription }
}
const started = (recipient, id = 'task') =>
  downloadRecipientDelivery.publish(recipient, 'download:started', id)

it('holds transcript sends on cut slots only, so a registration claim still succeeds after 1024 holds', () => {
  const resources = budget('961')
  const watcher = listen('961', resources)
  started('961')
  const window = makeWindow(961)
  const broadcast = makeBroadcast(() => [window.window])
  for (let index = 0; index < 1024; index++) {
    broadcast('transcript:updated', index)
  }
  expect(window.raw).toEqual([])
  expect(cut(resources)).toEqual({ count: 1024, bytes: 0 })
  const registration = resources.claim('registration', 4096)
  expect(registration).toBeDefined()
  registration?.release()
  watcher.release()
})

it('keeps transcript:updated synchronous for a fully acknowledged Watch, before and after an observation', () => {
  const resources = budget('962')
  const watcher = listen('962', resources)
  const window = makeWindow(962)
  const broadcast = makeBroadcast(() => [window.window])
  broadcast('transcript:updated', 'idle')
  expect(window.raw).toEqual([['transcript:updated', 'idle']])
  started('962')
  watcher.sent(1)
  broadcast('transcript:updated', 'after-ack')
  expect(window.raw).toEqual([
    ['transcript:updated', 'idle'],
    ['transcript:updated', 'after-ack']
  ])
  expect(cut(resources)).toBeUndefined()
  watcher.release()
})

it('routes a download channel from the shipping publishFoundationKernel to the recipient delivery by window id and leaves kernel status alone', () => {
  const text = readFileSync('apps/desktop/src/main/legacy/foundation-events.ts', 'utf8')
  const start = text.indexOf('export const publishFoundationKernel = (')
  const end = text.indexOf('\n}\n', start) + 3
  const kernelPublished = []
  const logged = []
  const publishFoundationKernel = evaluate(
    text.slice(start, end).replace('export const', 'const'),
    'publishFoundationKernel',
    {
      S,
      YtDlpKernelStatus,
      downloadRecipientDelivery,
      DesktopLogEntry: { make: (entry) => entry },
      foundationEvents: { kernel: { publish: (id, status) => kernelPublished.push([id, status]) } },
      foundationHosts: { logging: { emit: (entry) => logged.push(entry) } }
    }
  )
  const watcher = listen('963')
  publishFoundationKernel({ id: 963 }, 'task', 'download:started')
  publishFoundationKernel(
    { id: 963 },
    { id: 'task', progress: { percent: 5 } },
    'download:progress'
  )
  expect(watcher.received).toEqual([
    { _tag: 'Started', id: 'task' },
    { _tag: 'Progress', id: 'task', progress: { percent: 5 } }
  ])
  publishFoundationKernel({ id: 963 }, { not: 'a kernel status' })
  expect(kernelPublished).toEqual([])
  expect(logged).toEqual([])
  watcher.release()
})

it('flushes the held sends in order when the only Watch closes and leaves the recipient synchronous', () => {
  const resources = budget('953')
  const watcher = listen('953', resources)
  const window = makeWindow(953)
  const broadcast = makeBroadcast(() => [window.window])
  started('953')
  broadcast('transcript:updated', 'U1')
  broadcast('transcript:updated', 'U2')
  expect(window.raw).toEqual([])
  watcher.release()
  expect(window.raw).toEqual([
    ['transcript:updated', 'U1'],
    ['transcript:updated', 'U2']
  ])
  expect(cut(resources)).toBeUndefined()
  broadcast('transcript:updated', 'after')
  expect(window.raw).toHaveLength(3)
})

it('waits for every behind Watch of the recipient and sends when the slow one closes', () => {
  const resources = budget('944')
  const fast = listen('944', resources)
  const slow = listen('944', resources)
  const window = makeWindow(944)
  const broadcast = makeBroadcast(() => [window.window])
  started('944')
  broadcast('transcript:updated', 'T')
  fast.sent(1)
  expect(window.raw).toEqual([])
  slow.release()
  expect(window.raw).toEqual([['transcript:updated', 'T']])
  fast.release()
})

it('sends synchronously and rethrows a synchronous send failure for a window without any Watch', () => {
  const window = makeWindow(947)
  makeBroadcast(() => [window.window])('transcript:updated', 'sync')
  expect(window.raw).toEqual([['transcript:updated', 'sync']])
  const warned = []
  const thrower = {
    isDestroyed: () => false,
    webContents: {
      id: 948,
      send: () => {
        throw new Error('boom')
      }
    }
  }
  const broadcast = makeBroadcast(
    () => [thrower],
    (...args) => warned.push(args)
  )
  expect(() => broadcast('transcript:updated', 'x')).toThrow('boom')
  expect(() => broadcast('transcript:partial', 'x')).toThrow('boom')
  expect(warned).toEqual([])
})

// The real main producer: sendToRenderer and setupDownloadEvents from main/index.ts, the recipient
// delivery, and a Downloads.Watch served by makeDownloadsStreams over the Electron RPC protocol.
const index = readFileSync('apps/desktop/src/main/index.ts', 'utf8')
const windowEvents = () => {
  const engine = new EventEmitter()
  const raw = []
  const frames = []
  const window = {
    isDestroyed: () => false,
    webContents: { id: 71, send: (channel, payload) => raw.push([channel, payload]) }
  }
  const from = index.indexOf('const sendToRenderer =')
  const sendToRenderer = evaluate(
    index.slice(from, index.indexOf('\n}', from) + 2),
    'sendToRenderer',
    {
      getActiveMainWindow: () => window,
      publishFoundationKernel: ({ id }, payload, channel) => {
        if (channel !== undefined) {
          downloadRecipientDelivery.publish(String(id), channel, payload)
        }
      },
      log: {
        warn: (...args) => {
          throw args.at(-1)
        }
      }
    }
  )
  evaluate(
    index.slice(index.indexOf('const progressIpc ='), index.indexOf('const createDownloadId =')),
    'setupDownloadEvents',
    {
      createKeyedCoalescer,
      LOG_IPC_INTERVAL_MS,
      PROGRESS_IPC_INTERVAL_MS,
      downloadEngine: engine,
      sendToRenderer
    }
  )()
  return { engine, raw, frames }
}
const watchRpc = DownloadsRpcs.requests.get('Downloads.Watch')
const group = RpcGroup.make(watchRpc)
const watchPayload = S.encodeSync(RpcSerialization.json.codecFor(watchRpc.payloadSchema))(undefined)
const encode = S.encodeSync(S.fromJsonString(Input))
const decode = S.decodeUnknownSync(S.fromJsonString(Output))
const decodeChunk = S.decodeUnknownSync(
  RpcSerialization.json.codecFor(S.NonEmptyArray(watchRpc.successSchema.success))
)
const serveWatch = (fixture) => {
  let receive
  const wire = {
    listen: (onFrame) =>
      Effect.sync(() => {
        receive = onFrame
      }),
    authorize: () => Effect.succeed(true),
    account: (session) => Effect.succeed(session.split('/')[0]),
    send: (_session, frame) =>
      Effect.sync(() => {
        const { message } = decode(frame)
        if (message._tag === 'Chunk') {
          for (const value of decodeChunk(message.values)) {
            fixture.frames.push(value)
          }
        } else {
          fixture.frames.push(message)
        }
      })
  }
  const make = Effect.fnUntraced(function* () {
    const server = yield* makeServerProtocol({
      isStream: () => true,
      encodeFailure: () => Effect.die(new Error('unexpected'))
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
        Effect.provideService(ElectronRpcAdmission, makeAdmission())
      )
    ),
    { scheduler: new Scheduler.MixedScheduler('sync') }
  )
  fiber.currentDispatcher.flush()
  const input = (message) => {
    receive(encode({ version: 1, session: '71/1', client: 1, message }), '71/1', '71')
    fiber.currentDispatcher.flush()
  }
  return {
    open: async () => {
      input({
        _tag: 'Request',
        id: 'watch',
        tag: 'Downloads.Watch',
        payload: watchPayload,
        headers: []
      })
      await expect.poll(() => fixture.frames.at(-1)?._tag).toBe('Registered')
    },
    ack: () => input({ _tag: 'Ack', requestId: 'watch' }),
    flush: () => fiber.currentDispatcher.flush(),
    stop: () => Effect.runPromise(Fiber.interrupt(fiber))
  }
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 30))
const stall = async (total) => {
  const fixture = windowEvents()
  const watch = serveWatch(fixture)
  try {
    await watch.open()
    // The renderer never acknowledged Registered: every observation waits in the subscription queue.
    for (let task = 0; task < total; task++) {
      fixture.engine.emit('download-started', `t${task}`)
    }
    await pause()
    watch.flush()
    const observations = () => fixture.frames.filter((frame) => frame._tag === 'Observation')
    const exits = () => fixture.frames.filter((frame) => frame._tag === 'Exit')
    for (
      let round = 0;
      round < 2 * total && exits().length === 0 && observations().length < total;
      round++
    ) {
      watch.ack()
      if (round % 64 === 63) {
        await pause()
      }
    }
    await pause()
    watch.flush()
    return {
      positional: fixture.raw.length,
      ids: observations().map((frame) => frame.value.id),
      exits: exits()
    }
  } finally {
    await watch.stop()
  }
}

it('holds 1024 pending observations of a stalled Watch and delivers all of them in order after the acks', async () => {
  const result = await stall(1024)
  expect(result.positional).toBe(1024)
  expect(result.exits).toEqual([])
  expect(result.ids).toEqual(Array.from({ length: 1024 }, (_, task) => `t${task}`))
}, 30_000)

it('ends a stalled Watch with StreamOverflow at the 1025th pending observation', async () => {
  const result = await stall(1025)
  expect(result.positional).toBe(1025)
  expect(result.ids).toEqual([])
  expect(result.exits).toHaveLength(1)
  expect(JSON.stringify(result.exits[0])).toContain('StreamOverflow')
}, 30_000)
