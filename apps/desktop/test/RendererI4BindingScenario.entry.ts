import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { MessageChannel as NativeMessageChannel } from 'node:worker_threads'
import * as S from 'effect/Schema'
import * as Tracer from 'effect/Tracer'
import type { IpcRenderer } from 'electron'
import { Window } from 'happy-dom'
import { observe, ScenarioOutput } from './RendererI4BindingOutput.model.js'

const scenario = process.argv[2]
const outputPath = process.argv[3]
assert(outputPath)
assert.equal(process.env.NODE_ENV, 'development')
assert.equal(import.meta.env.MODE, 'development')
assert.equal(import.meta.env.DEV, true)
assert.equal(import.meta.env.PROD, false)

const rootModuleUrl = new URL(import.meta.url)
const dist = rootModuleUrl.href.slice(0, rootModuleUrl.href.lastIndexOf('/') + 1)
const browser = new Window({
  url: 'https://renderer.invalid/#/',
  settings: {
    device: { prefersReducedMotion: 'reduce' },
    enableCSSFileLoading: true,
    disableJavaScriptEvaluation: true,
    fetch: {
      interceptor: {
        beforeAsyncRequest: ({ request, window }) => {
          const asset = new URL(request.url)
          assert(asset.href.startsWith(dist), `Unexpected browser request ${asset.href}`)
          return Promise.resolve(
            new window.Response(readFileSync(fileURLToPath(asset), 'utf8'), {
              headers: { 'content-type': 'text/css' }
            })
          )
        }
      }
    }
  }
})
const hostDocument = browser.document
// Happy DOM has no compositor. Expose the browser library's JS frame path.
Reflect.deleteProperty(browser.Element.prototype, 'animate')
let frameNow = 0
let frameId = 0
const frameTasks: Array<{ readonly id: number; readonly callback: FrameRequestCallback }> = []
const requestFrame = (callback: FrameRequestCallback) => {
  const id = ++frameId
  frameTasks.push({ id, callback })
  return id
}
const cancelFrame = (id: number) => {
  const index = frameTasks.findIndex((frame) => frame.id === id)
  if (index >= 0) {
    frameTasks.splice(index, 1)
  }
}
Object.defineProperty(globalThis.performance, 'now', { value: () => frameNow })
let intervalNow = 0
let intervalId = 0
const intervals: Array<{
  readonly id: number
  readonly period: number
  readonly run: () => void
  next: number
}> = []
const setBrowserInterval = (
  callback: (...args: unknown[]) => void,
  delay = 0,
  ...args: unknown[]
) => {
  const id = ++intervalId
  const period = Math.max(1, delay)
  intervals.push({ id, period, next: intervalNow + period, run: () => callback(...args) })
  return id
}
const clearBrowserInterval = (id: number) => {
  const index = intervals.findIndex((interval) => interval.id === id)
  if (index >= 0) {
    intervals.splice(index, 1)
  }
}
const advanceBrowserIntervals = (elapsed: number) => {
  const end = intervalNow + elapsed
  while (true) {
    const interval = intervals.toSorted((left, right) => left.next - right.next)[0]
    if (interval === undefined || interval.next > end) {
      break
    }
    intervalNow = interval.next
    interval.next += interval.period
    interval.run()
  }
  intervalNow = end
}
Object.assign(browser, {
  requestAnimationFrame: requestFrame,
  cancelAnimationFrame: cancelFrame,
  setInterval: setBrowserInterval,
  clearInterval: clearBrowserInterval
})
// React's browser act implementation allocates MessageChannels for its turns.
// The child owns their Node handles independently of document-owned resources.
const channelsForTurns: NativeMessageChannel[] = []
class BrowserMessageChannel extends NativeMessageChannel {
  constructor() {
    super()
    channelsForTurns.push(this)
  }
}
Object.assign(browser, { MessageChannel: BrowserMessageChannel })
const dimensions = { width: 1024, height: 768 }
Object.defineProperties(browser.HTMLElement.prototype, {
  offsetWidth: { configurable: true, get: () => dimensions.width },
  offsetHeight: { configurable: true, get: () => dimensions.height },
  clientWidth: { configurable: true, get: () => dimensions.width },
  clientHeight: { configurable: true, get: () => dimensions.height },
  getBoundingClientRect: {
    configurable: true,
    value: () => new browser.DOMRect(0, 0, dimensions.width, dimensions.height)
  }
})
hostDocument.body.innerHTML = '<div id="root"></div>'

for (const key of [
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLDivElement',
  'HTMLImageElement',
  'HTMLFormElement',
  'HTMLLabelElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'HTMLOptionElement',
  'DOMException',
  'SVGElement',
  'Node',
  'NodeFilter',
  'Event',
  'EventTarget',
  'CustomEvent',
  'MouseEvent',
  'KeyboardEvent',
  'PointerEvent',
  'MutationObserver',
  'ResizeObserver',
  'IntersectionObserver',
  'DOMParser',
  'DOMRect',
  'CSS',
  'Document',
  'DocumentFragment',
  'Range',
  'Text'
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(browser, key) })
}
Object.assign(globalThis, {
  window: browser,
  self: browser,
  IS_REACT_ACT_ENVIRONMENT: true,
  MessageChannel: BrowserMessageChannel,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: requestFrame,
  cancelAnimationFrame: cancelFrame,
  matchMedia: browser.matchMedia.bind(browser),
  addEventListener: browser.addEventListener.bind(browser),
  removeEventListener: browser.removeEventListener.bind(browser),
  dispatchEvent: browser.dispatchEvent.bind(browser),
  scrollTo: browser.scrollTo.bind(browser),
  fetch: (url: unknown) => Promise.reject(new Error(`Unexpected renderer fetch: ${String(url)}`))
})

const document = globalThis.document
let seed = 134_329
const random = () => {
  seed = (seed * 48_271) % 2_147_483_647
  return seed / 2_147_483_647
}
const milliseconds = 1_761_234_567_000
const NativeDate = Date
globalThis.Date = new Proxy(NativeDate, {
  apply: () => new NativeDate(milliseconds).toString(),
  construct: (dateClass, args) =>
    Reflect.construct(dateClass, args.length === 0 ? [milliseconds] : args),
  get: (target, key) => (key === 'now' ? () => milliseconds : Reflect.get(target, key))
})
browser.Date = Date
Math.random = random
process.hrtime.bigint = () => BigInt(milliseconds) * 1_000_000n

const trace: S.Json[] = []
const record = (label: string, ...items: readonly unknown[]) => {
  trace.push([label, ...items.map((item) => observe(item))])
}

const makeSpan = Tracer.nativeTracer.span.bind(Tracer.nativeTracer)
const spans: Tracer.Span[] = []
Tracer.nativeTracer.span = (options) => {
  const span = makeSpan(options)
  spans.push(span)
  return span
}

const native = new EventEmitter()
const ids = new WeakMap<object, number>()
const callbackId = (callback: object) => {
  const existing = ids.get(callback)
  if (existing !== undefined) {
    return existing
  }
  const id = nextCallback++
  ids.set(callback, id)
  return id
}
let nextCallback = 1
const subscribe = (channel: string, callback: (...args: unknown[]) => void) => {
  record('listen', channel, callbackId(callback))
  return native.on(channel, callback)
}
const unsubscribe = (channel: string, callback: (...args: unknown[]) => void) => {
  record('remove', channel, callbackId(callback))
  return native.removeListener(channel, callback)
}
const emit = (channel: string, ...args: readonly unknown[]) => {
  record('deliver', channel, native.listenerCount(channel), args)
  native.emit(channel, undefined, ...args)
}

const historyRequests: ReturnType<typeof Promise.withResolvers<readonly unknown[]>>[] = []
const playlistRequests: ReturnType<typeof Promise.withResolvers<unknown>>[] = []
const hydrationRequests: ReturnType<typeof Promise.withResolvers<unknown>>[] = []
const activity = {
  id: 'observed-download',
  title: 'Queued from native',
  url: 'https://www.youtube.com/watch?v=fixture',
  type: 'video' as const,
  status: 'pending' as const,
  createdAt: milliseconds
}
const transcriptFixture = {
  downloadTaskId: activity.id,
  error: null,
  listState: 'running',
  record: null,
  sourceFilePath: null,
  stage: null,
  transcriptId: null,
  transcriptionTaskId: 'transcribing',
  updatedAt: 3
}
const transcriptSegment = {
  id: 'fixture-segment',
  startMs: 0,
  endMs: 1000,
  text: 'One committed caption',
  speakerId: null,
  sortIndex: 0
}
const historyRow = (id: string) => ({
  ...activity,
  id,
  title: id,
  status: 'completed',
  downloadedAt: milliseconds,
  completedAt: milliseconds
})
const legacyTranscriptImports: unknown[] = []
const transcriptImportResult = { imported: [], rejected: [] }
let cookieConnectionReads = 0
const legacyInvoke = (channel: string, ...args: readonly unknown[]): Promise<unknown> => {
  record('invoke', channel, args)
  const result = (() => {
    if (channel === 'history.getHistory') {
      const pending = Promise.withResolvers<readonly unknown[]>()
      historyRequests.push(pending)
      return pending.promise
    }
    if (channel === 'download.getPlaylistInfo') {
      const pending = Promise.withResolvers<unknown>()
      playlistRequests.push(pending)
      return pending.promise
    }
    if (channel === 'transcript.getStatusMap') {
      return Promise.resolve({})
    }
    if (channel === 'transcript.importLocal') {
      legacyTranscriptImports.push(...args)
      return Promise.resolve(transcriptImportResult)
    }
    if (channel === 'transcript.getForDownload') {
      return Promise.resolve(transcriptFixture)
    }
    if (channel === 'transcript.getPartials' || channel === 'ai.listAgentThreads') {
      return Promise.resolve([])
    }
    if (channel === 'transcript.getModelPrepStatus') {
      return Promise.resolve({ ready: true, downloading: false, percent: 100 })
    }
    if (channel === 'ai.takeAgentNotificationTarget') {
      return Promise.resolve(null)
    }
    if (channel === 'ai.listAgentHistory') {
      return Promise.resolve([])
    }
    if (channel === 'ai.getSnapshot') {
      return Promise.resolve({ providers: [], prompts: [] })
    }
    if (channel === 'browserCookies.getExtensionConnection') {
      cookieConnectionReads++
      return Promise.resolve({ connected: false, sites: [], sources: [] })
    }
    if (channel === 'subscriptions.list' || channel === 'download.getActiveDownloads') {
      return Promise.resolve([])
    }
    if (
      channel === 'download.listSocialProfiles' ||
      channel === 'download.listOnlyFansProfiles' ||
      channel === 'download.listInstagramProfiles' ||
      channel === 'download.listFanslyProfiles'
    ) {
      return Promise.resolve([])
    }
    if (channel === 'history.getHistoryById') {
      if (args[0] !== activity.id || hydrationRequests.length >= 2) {
        return Promise.resolve(null)
      }
      const pending = Promise.withResolvers<unknown>()
      hydrationRequests.push(pending)
      return pending.promise
    }
    if (channel === 'player.detach' || channel === 'player.syncIconMenu') {
      return Promise.resolve(undefined)
    }
    if (channel === 'thumbnail.getThumbnailPath') {
      return Promise.resolve(null)
    }
    if (channel === 'fs.fileExists') {
      return Promise.resolve(false)
    }
    if (channel === 'window.isMaximized') {
      return Promise.resolve(false)
    }
    if (channel === 'fs.readClipboardFilePaths') {
      return Promise.resolve([])
    }
    throw new Error(`Unexpected legacy invoke ${channel}`)
  })()
  return result.then(
    (value) => {
      record('resolve', channel, value)
      return value
    },
    (error: unknown) => {
      record('reject', channel, error)
      throw error
    }
  )
}

const api = {
  on: (channel: string, original: (...args: unknown[]) => void) => {
    const wrapper = (_event: unknown, ...args: unknown[]) => original(...args)
    subscribe(channel, wrapper)
    return wrapper
  },
  removeListener: unsubscribe,
  send: (channel: string, ...args: readonly unknown[]) => record('send', channel, args),
  getPathForFile: () => null
}

const { channels, Input, Output, ResponseExit } = await import(
  '../src/renderer/src/transport/ElectronRpc.model.js'
)
const { makePreloadBridge } = await import('../src/preload/DesktopRpcBridge.driver.js')
const { DesktopRpcs } = await import('../src/shared/Desktop.rpc.js')
const playlistUrl = 'https://www.youtube.com/playlist?list=PLFixture'
Object.defineProperty(browser.navigator.clipboard, 'readText', {
  value: () => {
    record('clipboard-read', playlistUrl)
    return Promise.resolve(playlistUrl)
  }
})
const { defaultSettings } = await import('../src/shared/types/index.js')
const { Rpc, RpcSchema, RpcSerialization } = await import('effect/rpc')
const Exit = await import('effect/Exit')

const decodeInput = S.decodeUnknownSync(S.fromJsonString(Input))
const encodeOutput = S.encodeSync(S.fromJsonString(Output))
type Request = Extract<typeof Input.Type.message, { readonly _tag: 'Request' }>
interface Incoming {
  readonly client: number
  readonly message: Request
}
interface Stream {
  readonly request: Incoming
  readonly token: {
    document: string
    client: string
    generation: number
    family: string
    serial: number
  }
  readonly epoch: string
}
const session = 'fixture-document'
const streams: Stream[] = []
const retiredStreams = new WeakSet<Stream>()
const requests: Incoming[] = []
const activeRequests: Incoming[] = []
const boundHistoryRequests: Incoming[] = []
let kernelReady = true
let kernelSequence = 0
const kernel = () => ({
  error: null,
  nodeVersion: null,
  preparationStep: kernelReady ? null : 'copying',
  progress: kernelReady ? 100 : 0,
  ready: kernelReady,
  source: null,
  state: kernelReady ? 'up-to-date' : 'preparing',
  ytDlpVersion: null
})
const reply = (request: Incoming, message: typeof Output.Type.message) => {
  emit(channels.message, encodeOutput({ session, version: 1, client: request.client, message }))
}
const exitFrame = (request: Incoming, outcome: unknown) => {
  const procedure = DesktopRpcs.requests.get(request.message.tag)
  assert(procedure, request.message.tag)
  const exit = S.encodeUnknownSync(RpcSerialization.json.codecFor(Rpc.exitSchema(procedure)))(
    outcome
  )
  reply(
    request,
    S.decodeUnknownSync(ResponseExit)({ _tag: 'Exit', requestId: request.message.id, exit })
  )
}
const finish = (request: Incoming, value: unknown) =>
  exitFrame(request, Exit.succeed({ exit: { _tag: 'Success', value }, cuts: [] }))
const chunk = (stream: Stream, value: unknown) => {
  const procedure = DesktopRpcs.requests.get(stream.request.message.tag)
  assert(procedure, stream.request.message.tag)
  const streamSchemas = procedure.successSchema
  assert(RpcSchema.isStreamSchema(streamSchemas), stream.request.message.tag)
  const encoded = S.encodeUnknownSync(
    RpcSerialization.json.codecFor(S.NonEmptyArray(streamSchemas.success))
  )([value])
  const values = S.decodeUnknownSync(S.NonEmptyArray(S.Unknown))(encoded)
  reply(stream.request, { _tag: 'Chunk', requestId: stream.request.message.id, values })
}
const register = (stream: Stream) =>
  chunk(stream, { _tag: 'Registered', token: stream.token, epoch: stream.epoch })

const setKernel = (ready: boolean) => {
  const stream = streams.find(({ request }) => request.message.tag === 'App.WatchYtDlpKernelStatus')
  assert(stream, 'Actual kernel stream registered')
  kernelReady = ready
  chunk(stream, {
    _tag: 'Observation',
    token: stream.token,
    epoch: stream.epoch,
    sequence: ++kernelSequence,
    value: kernel()
  })
}

const family = (tag: string) => {
  if (tag === 'ShareCapture.Watch') {
    return 'capture-card'
  }
  if (tag === 'ShareCapture.WatchMermaid') {
    return 'capture-mermaid'
  }
  if (tag === 'Player.WatchIconMenu') {
    return 'icon-menu'
  }
  if (tag.startsWith('Downloads.')) {
    return 'downloads'
  }
  return tag
}
const wire = (raw: unknown) => {
  const packet = decodeInput(raw)
  record('client-frame', raw, packet)
  assert.equal(packet.session, session)
  if (packet.message._tag === 'Interrupt') {
    const requestId = packet.message.requestId
    const stream = streams.find(
      ({ request }) => request.client === packet.client && request.message.id === requestId
    )
    if (stream !== undefined && !retiredStreams.has(stream)) {
      retiredStreams.add(stream)
      queueMicrotask(() => exitFrame(stream.request, Exit.void))
    }
    return
  }
  if (packet.message._tag !== 'Request') {
    return
  }
  const request = { client: packet.client, message: packet.message }
  requests.push(request)
  const tag = request.message.tag
  if (tag.includes('.Watch')) {
    const serial = streams.length + 1
    const stream = {
      request,
      token: {
        document: session,
        client: String(packet.client),
        generation: 1,
        family: family(tag),
        serial
      },
      epoch: `epoch-${serial}`
    }
    streams.push(stream)
    if (
      !(
        tag.startsWith('ShareCapture.') ||
        tag.startsWith('Downloads.') ||
        tag.startsWith('Player.')
      )
    ) {
      register(stream)
    }
    return
  }
  if (tag === 'App.GetYtDlpKernelStatus') {
    finish(request, kernel())
  } else if (tag === 'App.GetVersion') {
    finish(request, '9.1.0')
  } else if (tag === 'App.GetOsVersion') {
    finish(request, 'Fixture Linux')
  } else if (tag === 'App.GetPlatform') {
    finish(request, 'linux')
  } else if (tag === 'Window.IsMaximized' || tag === 'Settings.ShouldPromptWhatsNew') {
    finish(request, false)
  } else if (tag === 'Settings.GetAll') {
    finish(request, defaultSettings)
  } else if (tag === 'App.GetSiteIcon') {
    finish(request, null)
  } else if (tag === 'ShareCapture.Ready') {
    finish(request, undefined)
  } else if (tag === 'Downloads.GetActiveDownloads') {
    activeRequests.push(request)
  } else if (tag === 'History.GetHistory') {
    boundHistoryRequests.push(request)
  } else {
    throw new Error(`Unexpected RPC ${tag}`)
  }
}
const unsupportedIpc = () => {
  throw new Error('Unexpected native IPC method')
}
native.on('newListener', (channel: string, callback: object) => {
  if (channel === channels.message) {
    record('listen', channel, callbackId(callback))
  }
})
native.on('removeListener', (channel: string, callback: object) => {
  if (channel === channels.message) {
    record('remove', channel, callbackId(callback))
  }
})
const ipc: IpcRenderer = Object.assign(native, {
  invoke: (channel: string, ...args: readonly unknown[]) => {
    if (channel === channels.connect) {
      record('connect', channel)
      return Promise.resolve({ session, generation: 1, version: 1 })
    }
    return legacyInvoke(channel, ...args)
  },
  send: (channel: string, ...args: readonly unknown[]) => {
    if (channel === channels.message) {
      try {
        wire(args[0])
      } catch (error) {
        process.stderr.write(`${String(error)}\n`)
        throw error
      }
    } else {
      api.send(channel, ...args)
    }
  },
  sendSync: unsupportedIpc,
  sendToHost: unsupportedIpc,
  postMessage: unsupportedIpc
})
Object.assign(browser, {
  api,
  electron: { ipcRenderer: ipc, process: { platform: 'linux', versions: {} } },
  vidbeeRpc: makePreloadBridge(ipc)
})

const consoleMethods = {
  log: console.log,
  info: console.info,
  warn: console.warn,
  error: console.error
}
for (const method of ['log', 'info', 'warn', 'error'] as const) {
  console[method] = (...items: readonly unknown[]) => {
    record('console', method, items)
    if (process.env.VIDBEE_I4_DEBUG === '1') {
      consoleMethods[method](...items)
    }
  }
}

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { createElement: h, act, StrictMode, useEffect } = React
assert.equal(typeof act, 'function')
const target = document.getElementById('root')
assert(target)
const root = createRoot(target)
const replay: string[] = []
function Replay() {
  useEffect(() => {
    replay.push('setup')
    return () => {
      replay.push('cleanup')
    }
  }, [])
  return null
}
await act(async () => root.render(h(StrictMode, null, h(Replay))))
assert.deepEqual(replay, ['setup', 'cleanup', 'setup'])
await act(async () => root.render(null))
assert.deepEqual(replay, ['setup', 'cleanup', 'setup', 'cleanup'])
record('strict-replay', replay)

const turns = async (count: number) => {
  for (let index = 0; index < count; index++) {
    await setImmediate()
    frameNow += 16
    for (const { callback } of frameTasks.splice(0)) {
      callback(frameNow)
    }
  }
}
const flush = async (action: () => void = () => {}) => {
  await act(async () => {
    action()
    await turns(12)
  })
  await act(() => turns(12))
}
const snapshot = (name: string) => record('dom', name, document.body.outerHTML)
const getStream = (tag: string) => {
  const stream = streams.findLast(({ request }) => request.message.tag === tag)
  assert(stream, `Expected stream ${tag}`)
  return stream
}
const notify = (stream: Stream, sequence: number, value: unknown) =>
  chunk(stream, { _tag: 'Observation', token: stream.token, epoch: stream.epoch, sequence, value })
const count = (tag: string) => requests.filter(({ message }) => message.tag === tag).length
const assertEnded = async (
  document: ReturnType<typeof import('../src/renderer/src/legacy/document.js').getDesktopDocument>,
  stream: Stream,
  through: number
) => {
  await assert.rejects(
    document.runtime.runPromise(
      document.owner.delivery.awaitCuts([{ token: stream.token, epoch: stream.epoch, through }])
    ),
    /DeliveryLost/
  )
}

const bindings = import.meta.glob<
  typeof import('../src/renderer/src/legacy/RendererBinding.entry.js')
>('../src/renderer/src/legacy/RendererBinding.entry.ts')
const loadBindings = () => {
  const load = bindings['../src/renderer/src/legacy/RendererBinding.entry.ts']
  assert(load, 'Candidate did not bundle the existing binding entry')
  return load()
}
const boundFacade = import.meta.glob<
  typeof import('../src/renderer/src/runtime/RendererCapabilities.entry.js')
>('../src/renderer/src/runtime/RendererCapabilities.entry.ts')
const loadFacade = () => {
  const load = boundFacade['../src/renderer/src/runtime/RendererCapabilities.entry.ts']
  assert(load, 'Candidate did not bundle the existing facade')
  return load()
}

const completeCard = {
  requestId: 41,
  payload: {
    kind: 'caption' as const,
    tagline: 'Binding caption',
    quote: { before: '', quote: 'Measured card', after: '', startMs: 0, endMs: 100 }
  }
}

const runCaptureBinding = async (caseName: string) => {
  const { getDesktopDocument } = await import('../src/renderer/src/legacy/document.js')
  const owner = getDesktopDocument()
  const { makeCaptureRendererBinding } = await loadBindings()
  const binding = await makeCaptureRendererBinding(owner)
  const readyOutcomes: string[] = []
  const captureSetup: string[] = []
  const Capture = () => {
    const [card, setCard] = React.useState('')
    const [readiness, setReadiness] = React.useState('waiting')
    useEffect(() => {
      captureSetup.push('setup')
      const lease = binding.acquireCaptureBinding({
        card: (message) => {
          record('card-prefix', message)
          setCard(message.payload.tagline)
        },
        mermaid: (message) => record('mermaid-prefix', message)
      })
      void lease.ready({ requestId: 0, width: 0, height: 0 }).then(
        () => {
          readyOutcomes.push('fulfilled')
          setReadiness('ready')
        },
        (error: unknown) => {
          record('ready-failure', error)
          readyOutcomes.push('rejected')
          setReadiness('rejected')
        }
      )
      return () => {
        captureSetup.push('cleanup')
        lease.release()
      }
    }, [])
    return h('output', { 'data-capture': true, 'data-readiness': readiness }, card)
  }
  await flush(() => root.render(h(StrictMode, null, h(Capture))))
  assert.deepEqual(captureSetup, ['setup', 'cleanup', 'setup'])
  assert.equal(count('ShareCapture.Watch'), 1)
  assert.equal(count('ShareCapture.WatchMermaid'), 1)
  const card = getStream('ShareCapture.Watch')
  const mermaid = getStream('ShareCapture.WatchMermaid')
  const first = caseName.endsWith('-mermaid-first') ? mermaid : card
  const second = first === card ? mermaid : card
  await flush(() => register(first))
  assert.equal(count('ShareCapture.Ready'), 0, 'One registration cannot authorize Ready')
  assert.deepEqual(readyOutcomes, [])
  assert(target.querySelector('[data-readiness=waiting]'))
  snapshot('only-first-registration')
  if (caseName.startsWith('capture-ended-')) {
    await flush(() => exitFrame(first.request, Exit.void))
    const beforeLateRegistration = {
      outcomes: [...readyOutcomes],
      rejected: target.querySelector('[data-readiness=rejected]') !== null,
      siblingInterrupted: retiredStreams.has(second),
      delivery: owner.owner.delivery.stats()
    }
    snapshot('registered-family-ended-before-late-registration')
    await flush(() => register(second))
    assert.equal(
      count('ShareCapture.Ready'),
      0,
      'Ended capture family cannot authorize a pending Ready'
    )
    assert.deepEqual(
      beforeLateRegistration,
      {
        outcomes: ['rejected', 'rejected'],
        rejected: true,
        siblingInterrupted: true,
        delivery: { tokens: 1, pending: 0 }
      },
      'An ended Registered family aborts acquisition while the other registration is still pending'
    )
    assert.deepEqual(
      readyOutcomes,
      ['rejected', 'rejected'],
      'Ended family fails pending Ready continuations'
    )
    assert(target.querySelector('[data-readiness=rejected]'))
    assert(retiredStreams.has(second), 'Failed acquisition interrupts the other capture watch')
    await assertEnded(owner, first, 1)
    assert.deepEqual(
      owner.owner.delivery.stats(),
      { tokens: 1, pending: 0 },
      'Only the ended watermark remains after the late registration'
    )
    snapshot('registered-family-ended')
  } else if (caseName === 'capture-card-first' || caseName === 'capture-mermaid-first') {
    await flush(() => exitFrame(second.request, Exit.void))
    assert.deepEqual(
      readyOutcomes,
      ['rejected', 'rejected'],
      'Partial startup rejects both live Ready waiters'
    )
    assert.equal(count('ShareCapture.Ready'), 0, 'Failed capture registration sends no Ready')
    await assertEnded(owner, first, 1)
    assert.equal(owner.owner.delivery.stats().pending, 0)
    assert(target.querySelector('[data-readiness=rejected]'))
    snapshot('partial-acquisition-failed')
  } else if (caseName === 'capture-disposal') {
    // Production permanent-root teardown closes admission before effect cleanup.
    const closing = owner.close()
    await flush(() => root.unmount())
    await closing
    await flush(() => register(second))
    assert.deepEqual(
      readyOutcomes,
      [],
      'Document disposal abandons both replayed Ready invocations'
    )
    assert.equal(count('ShareCapture.Ready'), 0)
    assert.equal(native.listenerCount(channels.message), 0)
    const retained = owner.retentionStats()
    assert.equal(retained.leases, 0, 'All document leases released')
    assert.equal(retained.documents, 0, 'Document budget released')
    record('retention', retained)
    return
  } else {
    await flush(() => register(second))
    assert.deepEqual(
      readyOutcomes,
      ['fulfilled', 'fulfilled'],
      'Both dormant Ready continuations settle'
    )
    assert(target.querySelector('[data-readiness=ready]'))
    const startup = requests.filter(({ message }) => message.tag === 'ShareCapture.Ready')
    assert.equal(startup.length, 2, 'Replay retains both startup Ready-0 sends')
    const procedure = DesktopRpcs.requests.get('ShareCapture.Ready')
    assert(procedure)
    for (const request of startup) {
      assert.equal(request.client, card.request.client)
      const value = S.decodeUnknownSync(RpcSerialization.json.codecFor(procedure.payloadSchema))(
        request.message.payload
      )
      assert.deepEqual(value, {
        message: { requestId: 0, width: 0, height: 0 },
        tokens: [card.token, mermaid.token]
      })
    }
    await flush(() => notify(card, 1, completeCard))
    assert.equal(target.textContent, 'Binding caption')
    snapshot('card-prefix')
    await flush(() => exitFrame(card.request, Exit.void))
    assert.deepEqual(
      readyOutcomes,
      ['fulfilled', 'fulfilled'],
      'Retirement preserves earlier completed Ready calls'
    )
    assert.equal(count('ShareCapture.Ready'), 2, 'Retirement never replays completed Ready calls')
    assert(target.querySelector('[data-readiness=ready]'))
    await assertEnded(owner, card, 2)
    assert.equal(owner.owner.delivery.stats().pending, 0)
    snapshot('completed-ready-after-retirement')
  }
  await flush(() => root.unmount())
  assert.deepEqual(captureSetup, ['setup', 'cleanup', 'setup', 'cleanup'])
  await owner.close()
  assert.equal(native.listenerCount(channels.message), 0)
  assert.deepEqual(owner.owner.delivery.stats(), { tokens: 0, pending: 0 })
  const retained = owner.retentionStats()
  assert.equal(retained.leases, 0, 'All document leases released')
  assert.equal(retained.documents, 0, 'Document budget released')
  record('retention', retained)
}

const runVisibleBinding = async (caseName: string) => {
  const { getDesktopDocument } = await import('../src/renderer/src/legacy/document.js')
  const { getDefaultStore, useAtomValue } = await import('jotai')
  const { addDownloadAtom, downloadRecordsAtom } = await import(
    '../src/renderer/src/store/downloads.js'
  )
  const { ipcServices } = await import('../src/renderer/src/lib/ipc.js')
  const { makeVisibleRendererBinding } = await loadBindings()
  const { makeCapabilityFacade } = await loadFacade()
  const owner = getDesktopDocument()
  const store = getDefaultStore()
  const binding = await makeVisibleRendererBinding(owner, store)
  const facade = makeCapabilityFacade({
    document: owner.owner,
    services: binding.capabilities,
    legacy: {
      openExternal: ipcServices.fs.openExternal,
      inspectCookieHealth: ipcServices.browserCookies.inspectCookieHealth,
      hiddenThumbnail: ipcServices.thumbnail.getThumbnailPath
    }
  })
  const ready: string[] = []
  const linkCalls: string[] = []
  const callback = (generation: string) => (url: string) => {
    linkCalls.push(`${generation}:${url}`)
    record('deeplink-callback', generation, url)
  }
  const observeReady = (value: Promise<void>, generation: string) => {
    void value.then(
      () => {
        ready.push(generation)
        record('visible-ready', generation)
      },
      (error: unknown) => {
        ready.push(`${generation}:failed`)
        record('visible-rejected', generation, error)
      }
    )
  }
  const Visible = ({ generation }: { readonly generation: string }) => {
    const state = useAtomValue(downloadRecordsAtom)
    useEffect(() => {
      const original = callback(generation)
      binding.links.on('download:deeplink', original)
      const lease = binding.acquireVisibleBinding({
        prefix: (event) => {
          record('visible-prefix', event)
          if (event._tag === 'Queued') {
            // This composition reads the same projected records as the application.
            const item = event.item
            if (
              typeof item.title === 'string' &&
              (typeof item.description === 'string' || item.description === undefined)
            ) {
              store.set(addDownloadAtom, {
                id: item.id,
                url: item.url,
                title: item.title,
                type: item.type,
                status: item.status,
                createdAt: item.createdAt,
                description: item.description
              })
            }
          }
        },
        deeplink: () => {},
        iconMenu: () => {}
      })
      observeReady(lease.ready, generation)
      return () => {
        binding.links.removeListener('download:deeplink', original)
        lease.release()
      }
    }, [generation])
    return h(
      'output',
      { 'data-bound-downloads': generation },
      Array.from(state.values(), (item) => item.title).join('|')
    )
  }
  const show = (generation: string) => root.render(h(Visible, { key: generation, generation }))
  await flush(() => show('first'))
  const downloads = getStream('Downloads.Watch')
  const links = getStream('Downloads.WatchDeeplink')
  const menu = getStream('Player.WatchIconMenu')
  assert.notEqual(links.request.client, downloads.request.client)
  const read = facade.download.getActiveDownloads()
  void read.catch((error: unknown) => record('active-read-failure', error))
  await flush()
  assert.equal(activeRequests.length, 0, 'Held registration blocks actual facade read')
  await flush(() => register(downloads))
  const pending = activeRequests[0]
  assert(pending, 'Registered active stream starts the held facade read')
  assert.equal(pending.client, downloads.request.client)
  if (caseName === 'visible-partial') {
    await flush(() => exitFrame(menu.request, Exit.void))
    assert.deepEqual(ready, ['first:failed'])
    finish(pending, [])
    await read
    snapshot('visible-partial-failure')
  } else if (caseName.startsWith('visible-ended-')) {
    const ended = caseName === 'visible-ended-menu' ? menu : links
    const waiting = ended === menu ? links : menu
    await flush(() => register(ended))
    assert.deepEqual(ready, [], 'Visible startup still awaits its third registration')
    await flush(() => exitFrame(ended.request, Exit.void))
    assert.deepEqual(
      ready,
      ['first:failed'],
      'Registered visible observer retirement aborts startup'
    )
    assert(retiredStreams.has(waiting), 'Visible rollback interrupts the unregistered observer')
    assert(
      retiredStreams.has(downloads),
      'Visible rollback interrupts the Registered Downloads watch'
    )
    await flush(() => register(waiting))
    assert.deepEqual(ready, ['first:failed'], 'Late registration cannot reopen the visible join')
    await assertEnded(owner, ended, 1)
    await assertEnded(owner, downloads, 1)
    assert.deepEqual(owner.owner.delivery.stats(), { tokens: 2, pending: 0 })
    finish(pending, [])
    assert.deepEqual(await read, [], 'Accepted active read survives visible startup rollback')
    snapshot('visible-registered-observer-ended')
  } else {
    await flush(() => {
      register(links)
      register(menu)
    })
    assert.deepEqual(ready, ['first'])
    await flush(() => notify(downloads, 1, { _tag: 'Queued', item: activity }))
    assert.equal(target.textContent, activity.title)
    const retainedPrefix = binding.prefixes.on('Removed', () => {})
    await flush(() => root.render(null))
    assert.equal(target.textContent, '')
    await flush(() => {
      notify(downloads, 2, {
        _tag: 'Queued',
        item: { ...activity, id: 'zero', title: 'Lost zero-port frame' }
      })
      notify(links, 1, { url: 'hidden', type: 'single' })
    })
    await owner.runtime.runPromise(
      owner.owner.delivery.awaitCuts([
        { token: downloads.token, epoch: downloads.epoch, through: 2 }
      ])
    )
    assert(
      !Array.from(store.get(downloadRecordsAtom).values()).some(({ id }) => id === 'zero'),
      'Live stream with no Queued port applies the cut without publishing state'
    )
    await flush(() => binding.prefixes.removeListener('Removed', retainedPrefix))
    await flush(() =>
      notify(downloads, 3, {
        _tag: 'Queued',
        item: { ...activity, id: 'old', title: 'Lost old frame' }
      })
    )
    assert.deepEqual(linkCalls, ['first:hidden'], 'Leaked original receives hidden delivery')
    await flush(() => show('second'))
    const replacement = getStream('Downloads.Watch')
    assert.notEqual(replacement.request.message.id, downloads.request.message.id)
    assert.equal(replacement.request.client, downloads.request.client)
    await flush(() => {
      register(replacement)
      register(getStream('Player.WatchIconMenu'))
    })
    assert.deepEqual(ready, ['first', 'second'])
    assert.equal(
      target.textContent,
      activity.title,
      'Remount retains ledger without replaying obsolete frame'
    )
    await flush(() => notify(links, 2, { url: 'remounted', type: 'single' }))
    assert.deepEqual(linkCalls, ['first:hidden', 'first:remounted', 'second:remounted'])
    finish(pending, [])
    assert.deepEqual(await read, [], 'Accepted old read can still settle after remount')
    snapshot('visible-remount')
  }
  await flush(() => root.unmount())
  await owner.close()
  assert.equal(native.listenerCount(channels.message), 0)
  assert.deepEqual(owner.owner.delivery.stats(), { tokens: 0, pending: 0 })
  const retained = owner.retentionStats()
  assert.equal(retained.leases, 0, 'All document leases released')
  assert.equal(retained.documents, 0, 'Document budget released')
  record('retention', retained)
}

const runVisibleSuppliers = async () => {
  const { getDesktopDocument } = await import('../src/renderer/src/legacy/document.js')
  const { createStore, useAtomValue } = await import('jotai')
  const { historyDownloadsArrayAtom } = await import('../src/renderer/src/store/downloads.js')
  const { ipcServices } = await import('../src/renderer/src/lib/ipc.js')
  const { makeVisibleRendererBinding } = await loadBindings()
  const owner = getDesktopDocument()
  const store = createStore()
  const binding = await makeVisibleRendererBinding(owner, store)
  // This required scenario also bundles against the pre-integration checkpoint.
  assert(
    'makeSuppliers' in binding && typeof binding.makeSuppliers === 'function',
    'Composed visible witness requires the integrated makeSuppliers entry'
  )
  const suppliers: unknown = binding.makeSuppliers({
    openExternal: ipcServices.fs.openExternal,
    inspectCookieHealth: ipcServices.browserCookies.inspectCookieHealth,
    hiddenThumbnail: ipcServices.thumbnail.getThumbnailPath,
    importLocal: ipcServices.transcript.importLocal
  })
  assert(suppliers && typeof suppliers === 'object')
  assert('syncHistory' in suppliers && typeof suppliers.syncHistory === 'function')
  assert('hookClients' in suppliers && suppliers.hookClients)
  const { hookClients, syncHistory } = suppliers
  assert(typeof hookClients === 'object')
  assert('importLocal' in hookClients && typeof hookClients.importLocal === 'function')
  const { importLocal } = hookClients

  const lifecycle: string[] = []
  const imports: unknown[] = []
  const settlements: string[] = []
  const VisibleHistory = ({ generation }: { readonly generation: string }) => {
    const history = useAtomValue(historyDownloadsArrayAtom, { store })
    useEffect(() => {
      lifecycle.push(`setup:${generation}`)
      const lease = binding.acquireVisibleBinding({
        prefix: (event) => record('history-binding-prefix', generation, event),
        deeplink: () => {},
        iconMenu: () => {}
      })
      void lease.ready.then(
        () => record('history-binding-ready', generation),
        (error: unknown) => record('history-binding-rejected', generation, error)
      )
      if (generation === 'first') {
        const pending: Promise<void> = syncHistory()
        void pending.then(
          () => {
            settlements.push('resolved')
            record('history-sync-resolved')
          },
          (error: unknown) => {
            settlements.push('rejected')
            record('history-sync-rejected', error)
          }
        )
      }
      return () => {
        lifecycle.push(`cleanup:${generation}`)
        lease.release()
      }
    }, [generation])
    return h(
      'output',
      { 'data-bound-history': generation },
      history.map(({ title }) => title).join('|')
    )
  }
  const show = (generation: string) =>
    root.render(h(VisibleHistory, { key: generation, generation }))

  await flush(() => show('first'))
  const downloads = getStream('Downloads.Watch')
  await flush(() => {
    register(getStream('Downloads.WatchDeeplink'))
    register(getStream('Player.WatchIconMenu'))
  })
  assert.equal(boundHistoryRequests.length, 0, 'Held Downloads Registered blocks supplier history')
  assert.equal(historyRequests.length, 0, 'Supplier history stays off the legacy history channel')
  assert.deepEqual(settlements, [])
  await flush(() => register(downloads))
  assert.equal(
    boundHistoryRequests.length,
    1,
    'Downloads Registered releases one supplier history read'
  )
  const pending = boundHistoryRequests[0]
  assert(pending)
  assert.equal(pending.client, downloads.request.client)
  assert.deepEqual(pending.message.payload, { token: downloads.token })
  snapshot('bound-history-pending')

  await flush(() => root.render(null))
  assert.equal(target.innerHTML, '')
  await flush(() => show('second'))
  const replacement = getStream('Downloads.Watch')
  assert.notEqual(replacement.request.message.id, downloads.request.message.id)
  await flush(() => {
    register(replacement)
    register(getStream('Downloads.WatchDeeplink'))
    register(getStream('Player.WatchIconMenu'))
  })
  assert.deepEqual(lifecycle, ['setup:first', 'cleanup:first', 'setup:second'])
  assert.deepEqual(settlements, [], 'History reply remains held across component remount')
  assert.equal(target.textContent, '')
  const older = {
    ...historyRow('bound-history-older'),
    createdAt: 10,
    downloadedAt: 20,
    completedAt: 20
  }
  const newer = {
    ...historyRow('bound-history-newer'),
    createdAt: 30,
    downloadedAt: 40,
    completedAt: 40
  }
  const publications: unknown[] = []
  const unsubscribe = store.sub(historyDownloadsArrayAtom, () => {
    publications.push(
      store.get(historyDownloadsArrayAtom).map(({ id, downloadedAt }) => ({ id, downloadedAt }))
    )
  })
  await flush(() => finish(pending, [older, newer]))
  unsubscribe()
  assert.deepEqual(settlements, ['resolved'])
  assert.deepEqual(publications, [
    [
      { id: newer.id, downloadedAt: 40 },
      { id: older.id, downloadedAt: 20 }
    ]
  ])
  assert.equal(target.textContent, 'bound-history-newer|bound-history-older')
  assert.equal(boundHistoryRequests.length, 1, 'Remount publishes the held reply without a retry')
  snapshot('bound-history-after-remount')

  const importPaths = ['/fixture/clip.mp4', '/fixture/audio.wav']
  const beforeImport = requests.length
  await flush(() => {
    const result: Promise<unknown> = importLocal(importPaths)
    void result.then(
      (value) => imports.push(value),
      (error: unknown) => record('legacy-transcript-import-rejected', error)
    )
  })
  assert.deepEqual(legacyTranscriptImports, [{ paths: importPaths }])
  assert.deepEqual(imports, [transcriptImportResult])
  assert.equal(
    requests.length,
    beforeImport,
    'Explicit legacy transcript port sends no RPC request'
  )

  await flush(() => root.unmount())
  assert.deepEqual(lifecycle, ['setup:first', 'cleanup:first', 'setup:second', 'cleanup:second'])
  await owner.close()
  assert.equal(native.listenerCount(channels.message), 0)
  assert.deepEqual(owner.owner.delivery.stats(), { tokens: 0, pending: 0 })
  const retained = owner.retentionStats()
  assert.equal(retained.leases, 0, 'Composed suppliers release every document lease')
  assert.equal(retained.documents, 0, 'Composed suppliers release the document budget')
  record('history-binding-lifecycle', lifecycle)
  record('retention', retained)
}

if (scenario === 'app' || scenario === 'capture') {
  await import('../src/renderer/src/assets/main.css')
  await import('../src/renderer/src/assets/global.css')
  const { getDesktopDocument } = await import('../src/renderer/src/legacy/document.js')
  const { DesktopAtomProvider } = await import('../src/renderer/src/runtime/DesktopAtomProvider.js')
  const i18n = (await import('../src/renderer/src/i18n.js')).default
  const owner = getDesktopDocument()
  const page =
    scenario === 'app'
      ? (await import('../src/renderer/src/App.js')).default
      : (await import('../src/renderer/src/pages/ShareCapture.js')).ShareCapturePage
  await flush(() =>
    root.render(
      h(
        StrictMode,
        null,
        h(
          DesktopAtomProvider,
          { document: owner, failureMessage: () => i18n.t('errors.desktopConnectionLost') },
          h(page)
        )
      )
    )
  )
  snapshot('mount')
  if (scenario === 'app') {
    const { downloadRecordsAtom } = await import('../src/renderer/src/store/downloads.js')
    const { transcriptMapAtom } = await import('../src/renderer/src/store/transcripts.js')
    const { getDefaultStore } = await import('jotai')
    const store = getDefaultStore()
    const downloadState = () => Array.from(store.get(downloadRecordsAtom))
    const stopDownloads = store.sub(downloadRecordsAtom, () =>
      record('download-records', downloadState())
    )
    const stopTranscripts = store.sub(transcriptMapAtom, () =>
      record('transcript-map', store.get(transcriptMapAtom))
    )
    record('download-records', downloadState())
    const button = (label: string) => {
      const element = Array.from(document.querySelectorAll('button')).find(
        (candidate) =>
          candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label
      )
      assert(
        element,
        'Expected a button labeled ' +
          label +
          ': ' +
          [...document.querySelectorAll('button')].map((item) => item.textContent).join(' | ')
      )
      return element
    }
    assert(historyRequests.length >= 2, 'StrictMode starts two actual history snapshots')
    await flush(() => {
      historyRequests[1]?.resolve([historyRow('initial-history')])
      record('continuation', 'initial history released')
    })
    assert(
      document.body.textContent.includes('initial-history'),
      `Initial actual list: ${document.body.textContent.slice(-800)}`
    )
    snapshot('initial-history')
    const initialCookieReads = cookieConnectionReads
    assert(initialCookieReads > 0, 'The App mounted the real cookie connection hook')
    await flush(() => advanceBrowserIntervals(2000))
    assert.equal(cookieConnectionReads, initialCookieReads + 1, 'One live cookie poll fired')

    await flush(() => button(i18n.t('download.pasteUrlButton')).click())
    const input = document.querySelector('textarea')
    assert(input, 'Real Add URL popover rendered its input')
    assert.equal(input.value, playlistUrl)
    assert(input.id, 'Real popover produced an input ID')
    snapshot('url-popover')

    await flush(() => button(i18n.t('download.fetch')).click())
    const pendingPlaylist = playlistRequests[0]
    assert(pendingPlaylist, 'Real dialog called the old playlist channel')
    snapshot('playlist-pending')
    const failure = new Error('Fixture playlist rejection')
    failure.stack = 'Error: Fixture playlist rejection (native fixture)'
    await flush(() => {
      record('continuation', 'playlist rejected')
      pendingPlaylist.reject(failure)
    })
    assert(
      document.body.textContent.includes(failure.message),
      'Real dialog rendered playlist rejection'
    )
    snapshot('playlist-rejection')

    await flush(() => {
      emit('download:queued', activity)
      emit('transcript:updated', {
        downloadTaskId: activity.id,
        listState: 'running',
        updatedAt: 1
      })
      emit('download:updated', { id: activity.id, updates: { title: 'Updated in ordered trace' } })
      emit('transcript:updated', {
        downloadTaskId: activity.id,
        listState: 'completed',
        updatedAt: 2
      })
      emit('download:completed', activity.id)
      assert.equal(hydrationRequests.length, 1, 'Completed starts detached history hydration')
      emit('download:error', { id: activity.id, error: 'Fixture terminal failure' })
      assert.equal(
        hydrationRequests.length,
        2,
        'Error independently starts detached history hydration'
      )
    })
    assert.equal(store.get(transcriptMapAtom)[activity.id]?.listState, 'completed')
    assert(downloadState().some(([, item]) => item.title === 'Updated in ordered trace'))
    assert(document.querySelector('[data-sonner-toast]'), 'Terminal event produces a real toast')
    snapshot('combined-events')

    const deeplinks = native.listenerCount('download:deeplink')
    assert(deeplinks >= 2)
    await flush(() => setKernel(false))
    assert.equal(native.listenerCount('download:queued'), 0, 'KernelGate really hid the layout')
    assert.equal(
      native.listenerCount('download:deeplink'),
      deeplinks,
      'Raw deeplink removal leaves its wrappers'
    )
    snapshot('kernel-hidden')
    await flush(() => {
      emit('download:queued', { ...activity, id: 'lost-while-hidden' })
      record('continuation', 'history released while hidden')
      historyRequests[0]?.resolve([historyRow('settled-before-remount')])
    })
    await flush(() => {
      record('continuation', 'terminal hydration released while hidden')
      hydrationRequests[0]?.resolve({
        ...historyRow(activity.id),
        title: 'Hydrated before remount'
      })
    })
    assert(downloadState().some(([, item]) => item.id === 'settled-before-remount'))
    assert(downloadState().some(([, item]) => item.title === 'Hydrated before remount'))
    assert(!downloadState().some(([, item]) => item.id === 'lost-while-hidden'))

    await flush(() => setKernel(true))
    assert.equal(
      native.listenerCount('download:queued'),
      1,
      'KernelGate really remounted the layout'
    )
    assert(native.listenerCount('download:deeplink') > deeplinks)
    assert(historyRequests.length >= 4, 'New mount starts its own history snapshots')
    assert(document.body.textContent.includes('settled-before-remount'))
    snapshot('kernel-remounted')
    await flush(() => {
      record('continuation', 'history released after remount')
      historyRequests[2]?.resolve([historyRow('settled-after-remount')])
    })
    await flush(() => {
      record('continuation', 'terminal hydration released after remount')
      hydrationRequests[1]?.resolve({ ...historyRow(activity.id), title: 'Hydrated after remount' })
    })
    assert(document.body.textContent.includes('settled-after-remount'))
    assert(document.body.textContent.includes('Hydrated after remount'))
    assert(!downloadState().some(([, item]) => item.id === 'lost-while-hidden'))
    snapshot('late-settlement')

    const { desktopRouter } = await import('../src/renderer/src/router.js')
    await act(async () => {
      await desktopRouter.navigate({
        to: '/downloads/$downloadId/transcript',
        params: { downloadId: activity.id }
      })
    })
    await flush()
    assert(native.listenerCount('transcript:partial') > 0, 'Actual lazy transcript route mounted')
    await flush(() => {
      emit('download:updated', { id: activity.id, updates: { title: 'Transcript route download' } })
      emit('transcript:partial', {
        downloadTaskId: activity.id,
        segments: [
          {
            startMs: 0,
            endMs: 1000,
            speakerKey: null,
            text: 'Partial caption'
          }
        ]
      })
    })
    assert(
      document.body.textContent.includes('Partial caption'),
      'Partial transcript renders real streamed text'
    )
    snapshot('transcript-partial')
    await flush(() => {
      emit('download:progress', { id: activity.id, progress: { percent: 0.8 } })
      emit('transcript:updated', {
        ...transcriptFixture,
        listState: 'completed',
        sourceKind: 'asr',
        transcriptId: 'fixture-transcript',
        updatedAt: 4,
        record: {
          id: 'fixture-transcript',
          resultKind: 'transcript',
          language: 'en',
          sourceKind: 'asr',
          segmentsLoaded: true,
          segments: [transcriptSegment],
          updatedAt: 4
        }
      })
    })
    assert(
      document.body.textContent.includes(transcriptSegment.text),
      'Full transcript renders replacement text'
    )
    await flush(() => button(i18n.t('transcript.export.action')).click())
    assert.equal(
      native.listenerCount('transcript:export-progress'),
      1,
      document.body.textContent.slice(-300)
    )
    await flush(() => {
      emit('download:updated', {
        id: activity.id,
        updates: { title: 'Download updated during export' }
      })
      emit('transcript:export-progress', { percent: 0.5 })
    })
    snapshot('transcript-export')
    stopDownloads()
    stopTranscripts()
  } else {
    const sends = trace.filter((item) => Array.isArray(item) && item[0] === 'send')
    assert.deepEqual(
      sends,
      Array.from({ length: 2 }, () => [
        'send',
        observe('share-capture:ready'),
        observe([{ requestId: 0, width: 0, height: 0 }])
      ]),
      'Two real capture-page Ready-0 sends'
    )
    assert.equal(native.listenerCount('share-capture:render'), 2)
  }
  await flush(() => root.unmount())
  assert.equal(target.innerHTML, '', 'The real renderer tree unmounted')
  assert.equal(intervals.length, 0, 'Unmount releases browser intervals')
  if (scenario === 'capture') {
    assert.equal(
      native.listenerCount('share-capture:render'),
      2,
      'Raw card callbacks remain after cleanup'
    )
    assert.equal(native.listenerCount('share-capture:mermaid'), 0, 'Mermaid wrapper is released')
  }
  await owner.close()
  assert.equal(native.listenerCount(channels.message), 0, 'Document released the preload wire')
  snapshot('unmounted')
  const retained = owner.retentionStats()
  assert.equal(retained.leases, 0, 'All document leases released')
  assert.equal(retained.documents, 0, 'Document budget released')
  record('retention', retained)
} else if (scenario?.startsWith('capture-')) {
  await runCaptureBinding(scenario)
} else if (scenario === 'visible-suppliers') {
  await runVisibleSuppliers()
} else if (scenario?.startsWith('visible-')) {
  await runVisibleBinding(scenario)
} else {
  throw new Error(`Unknown scenario ${scenario}`)
}

const spanIdentity = (span: Tracer.AnySpan) => ({
  tag: span._tag,
  spanId: span.spanId,
  traceId: span.traceId,
  sampled: span.sampled
})
for (const span of spans) {
  record(
    'span',
    span.name,
    spanIdentity(span),
    span.kind,
    span.parent._tag === 'Some' ? spanIdentity(span.parent.value) : undefined,
    Array.from(span.attributes),
    span.links.map(({ span, attributes }) => [spanIdentity(span), attributes]),
    span.status._tag === 'Started'
      ? span.status
      : {
          ...span.status,
          exit: Exit.isSuccess(span.status.exit) ? 'Success' : span.status.exit
        }
  )
}
writeFileSync(outputPath, S.encodeSync(ScenarioOutput)(trace))
await browser.happyDOM.close()
for (const channel of channelsForTurns) {
  channel.port1.close()
  channel.port2.close()
}
