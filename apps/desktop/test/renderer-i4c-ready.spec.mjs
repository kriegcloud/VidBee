import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Stream from 'effect/Stream'
import { vi } from 'vitest'
import { CaptureDelivery } from '../src/main/ipc/CapabilityDelivery.service.js'
import { createShareCaptureHost } from '../src/main/lib/share-capture-window.ts'
import { makeCaptureRendererBinding } from '../src/renderer/src/legacy/RendererBinding.entry.ts'
import { MERMAID_EXPORT_CHANNEL } from '../src/shared/types/mermaid-export.ts'
import { SHARE_CAPTURE_READY_CHANNEL } from '../src/shared/types/share-card.ts'
import { makeMergedTransport } from './RendererI4MergedTransportTest.entry.js'
import { loadBase, main, nextTask, waitFor } from './renderer-i4c-capture-prep.driver.mjs'

const hostBoundary = vi.hoisted(() => ({ onReady: undefined }))
vi.mock('electron', () => ({
  BrowserWindow: class {},
  clipboard: {},
  ipcMain: {},
  nativeImage: {}
}))
vi.mock('../src/main/legacy/foundation-windows', () => ({ registerFoundationWindow() {} }))
vi.mock('../src/main/utils/logger', () => ({ scopedLoggers: { window: { warn() {} } } }))
vi.mock('../src/main/lib/share-image-split', () => ({
  splitShareImage() {
    throw new Error('Unexpected PNG split during Mermaid export')
  }
}))
vi.mock('../src/main/ipc/CapabilityRpc.layer.js', async (load) => {
  const { makeCapabilityHandlers } = await load()
  return {
    makeCapabilityHandlers: (streams) =>
      makeCapabilityHandlers(streams).pipe(
        Layer.provide(
          Layer.effect(CaptureDelivery)(
            Effect.map(CaptureDelivery, (delivery) => ({
              ...delivery,
              ready: (session, message) =>
                delivery
                  .ready(session, message)
                  .pipe(Effect.tap(() => Effect.sync(() => hostBoundary.onReady?.(message))))
            }))
          )
        )
      )
  }
})

const zero = { requestId: 0, width: 0, height: 0 }
const mermaid = { source: 'graph TD; A-->B', format: 'svg', theme: 'dark' }
const diagram = (width) => ({
  data: new Uint8Array([width]),
  width,
  height: 20
})
const ready = (requestId, width) => ({ requestId, width, height: 20, diagram: diagram(width) })

function nativeCapture(createHost, onDestroy = () => {}) {
  const sends = []
  const listeners = []
  let current
  class CaptureWindow {
    destroyed = false
    webContents = {
      send: (channel, message) => sends.push({ channel, message }),
      isDestroyed: () => this.destroyed,
      setBackgroundThrottling() {}
    }
    constructor() {
      current = this
    }
    loadURL() {
      return Promise.resolve()
    }
    on(event, handler) {
      expect(event).toBe('closed')
      this.closed = handler
    }
    isDestroyed() {
      return this.destroyed
    }
    destroy() {
      expect(this.destroyed).toBe(false)
      this.destroyed = true
      this.closed()
      onDestroy()
    }
  }
  const host = createHost({
    BrowserWindow: CaptureWindow,
    clipboard: {},
    nativeImage: {},
    ipcMain: {
      on(channel, listener) {
        expect(channel).toBe(SHARE_CAPTURE_READY_CHANNEL)
        listeners.push(listener)
      }
    }
  })
  return {
    host,
    sends,
    current: () => current,
    legacy: (message, sender = current.webContents) => {
      expect(listeners).toHaveLength(1)
      listeners[0]({ sender }, message)
    }
  }
}

/** Fire and observe exactly one selected request. The renderer may depart before it settles. */
function notifyReady(lease, message, settlements) {
  void lease.ready(message).then(
    (result) => settlements.push(['success', result]),
    (error) => settlements.push(['failure', error])
  )
}

it('old and new Ready share one native pending owner, in both winner orders', async () => {
  const { createShareCaptureHost: baseHost } = await loadBase(`${main}/lib/share-capture-window.ts`)
  for (const legacyWins of [true, false]) {
    const native = nativeCapture(baseHost)
    const exporting = native.host.exportMermaidDiagram(mermaid, new AbortController().signal)
    await waitFor(() => native.current() !== undefined)
    try {
      const sender = native.current().webContents
      const rpc = (message, contents = sender) => native.host.rpcDelivery.ready(contents, message)
      native.legacy(zero, {})
      rpc(zero, {})
      await nextTask()
      expect(native.sends).toEqual([])
      if (legacyWins) {
        native.legacy(zero)
      } else {
        rpc(zero)
      }
      await waitFor(() => native.sends.length === 1)
      const [{ channel, message }] = native.sends
      expect(channel).toBe(MERMAID_EXPORT_CHANNEL)
      expect(message.payload).toEqual(mermaid)
      const { requestId } = message
      rpc(ready(requestId + 1, 13))
      native.legacy(ready(requestId, 14), {})
      expect(native.current().isDestroyed()).toBe(false)
      if (legacyWins) {
        native.legacy(ready(requestId, 31))
        rpc(ready(requestId, 32))
      } else {
        rpc(ready(requestId, 31))
        native.legacy(ready(requestId, 32))
      }
      await expect(exporting).resolves.toEqual(diagram(31))
      expect(native.current().isDestroyed()).toBe(true)
    } finally {
      native.host.destroyShareCaptureWindow()
      await exporting.catch(() => {})
    }
  }
})

it.effect(
  'requires the exact two authenticated families and denies visible capture before the owner',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const hidden = yield* makeMergedTransport('capture')
        const visible = yield* makeMergedTransport('visible')
        const { client, startCapture } = hidden.graph.capabilities
        const { card, mermaid: token } = yield* startCapture(hidden.ports)
        const call = (tokens) => client['ShareCapture.Ready']({ message: zero, tokens })
        for (const invalid of [
          [],
          [card],
          [card, card],
          [card, token, token],
          [card, { ...token, family: 'downloads' }],
          [card, { ...token, document: 'wrong-document' }],
          [card, { ...token, client: `${token.client}-wrong` }],
          [card, { ...token, generation: token.generation + 1 }],
          [card, { ...token, serial: token.serial + 1 }]
        ]) {
          expect(Exit.isFailure(yield* Effect.exit(call(invalid))), invalid).toBe(true)
        }
        expect(hidden.trace.filter((row) => row[1] === 'ready')).toEqual([])
        const visibleClient = visible.graph.capabilities.client
        for (const tag of ['ShareCapture.Watch', 'ShareCapture.WatchMermaid']) {
          expect(Exit.isFailure(yield* Effect.exit(Stream.runHead(visibleClient[tag]())))).toBe(
            true
          )
        }
        const refused = yield* Effect.exit(
          visibleClient['ShareCapture.Ready']({ message: zero, tokens: [card, token] })
        )
        expect(Exit.isFailure(refused)).toBe(true)
        expect(visible.trace).toEqual([])
        expect((yield* call([card, token])).cuts).toEqual([])
        expect(hidden.trace.filter((row) => row[1] === 'ready')).toEqual([
          ['host', 'ready', hidden.session, zero]
        ])
        yield* hidden.graph.capabilities.stopCapture
        const replacement = yield* startCapture(hidden.ports)
        expect(replacement.card).not.toEqual(card)
        expect(Exit.isFailure(yield* Effect.exit(call([card, token])))).toBe(true)
        expect((yield* call([replacement.card, replacement.mermaid])).cuts).toEqual([])
        expect(hidden.trace.filter((row) => row[1] === 'ready')).toHaveLength(2)
      })
    )
)

it.effect(
  'native Ready destroys the renderer before held reply delivery, with no second send or retained owner',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeMergedTransport('capture')
        const { document } = fixture
        const settlements = []
        const order = []
        let close
        const native = nativeCapture(createShareCaptureHost, () => {
          order.push('destroy')
          close = document.close()
        })
        const exporting = native.host.exportMermaidDiagram(mermaid, new AbortController().signal)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            hostBoundary.onReady = undefined
            native.host.destroyShareCaptureWindow()
          })
        )
        const observed = exporting.catch((error) => error)
        yield* Effect.promise(() => waitFor(() => native.current() !== undefined))
        hostBoundary.onReady = (message) => {
          order.push(`ready:${message.requestId}`)
          native.host.rpcDelivery.ready(native.current().webContents, message)
        }
        const binding = yield* Effect.promise(() => makeCaptureRendererBinding(document))
        const lease = binding.acquireCaptureBinding(fixture.ports)
        yield* Effect.promise(() => lease.ready(zero))
        yield* Effect.promise(() => waitFor(() => native.sends.length === 1))
        const { requestId } = native.sends[0].message
        const readies = () =>
          fixture.inputs.filter(
            ({ message }) => message._tag === 'Request' && message.tag === 'ShareCapture.Ready'
          )
        fixture.hold(({ message }) => {
          const exportReady = readies()[1]?.message
          const requestId =
            message._tag === 'Exit' ? message.requestId : message.response?.requestId
          if (requestId === undefined || String(requestId) !== String(exportReady?.id)) {
            return false
          }
          order.push('reply-at-wire')
          return true
        })
        notifyReady(lease, ready(requestId, 31), settlements)
        expect(yield* Effect.promise(() => observed)).toEqual(diagram(31))
        yield* Effect.promise(() => Promise.resolve(close))
        expect(readies()).toHaveLength(2)
        expect(order).toEqual(['ready:0', `ready:${requestId}`, 'reply-at-wire', 'destroy'])
        expect(fixture.held).toHaveLength(1)
        expect(settlements).toEqual([])
        expect(native.current().isDestroyed()).toBe(true)
        expect(fixture.counters()).toMatchObject({ connections: 1, disconnects: 1 })
        const releases = () => fixture.trace.filter(([action]) => action === 'release')
        yield* Effect.promise(() => waitFor(() => releases().length === 2))
        expect(releases().sort((left, right) => left[1].localeCompare(right[1]))).toEqual([
          ['release', 'card'],
          ['release', 'mermaid']
        ])
        expect(document.owner.pending()).toBe(0)
        expect(document.retentionStats()).toMatchObject({ data: 0, control: 0, leases: 0 })
        expect(fixture.graph.foundation.transport.delivery.stats()).toEqual({
          tokens: 0,
          pending: 0
        })
        for (const { deliver } of fixture.held) {
          deliver()
        }
        yield* Effect.promise(nextTask)
        expect(readies()).toHaveLength(2)
        expect(settlements).toEqual([])
      })
    )
)
