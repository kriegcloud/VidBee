// @vitest-environment happy-dom
import { EventEmitter } from 'node:events'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { act, createElement, StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { makeCaptureRendererBinding } from '../src/renderer/src/legacy/RendererBinding.entry.ts'
import { ShareCapturePage } from '../src/renderer/src/pages/ShareCapture.tsx'
import { MERMAID_EXPORT_CHANNEL } from '../src/shared/types/mermaid-export.ts'
import {
  SHARE_CAPTURE_READY_CHANNEL,
  SHARE_CAPTURE_RENDER_CHANNEL
} from '../src/shared/types/share-card.ts'
import { makeMergedTransport } from './RendererI4MergedTransportTest.entry.js'
import { loadBase, nextTask, renderer, waitFor } from './renderer-i4c-capture-prep.driver.mjs'

const host = vi.hoisted(() => ({ paints: [], ipc: undefined, geometry: [] }))
vi.mock('electron', () => ({
  ipcRenderer: {
    on: (...args) => host.ipc.on(...args),
    removeListener: (...args) => host.ipc.removeListener(...args),
    send: (...args) => host.ipc.emit('send', ...args)
  },
  contextBridge: {},
  webUtils: {}
}))
vi.mock('@better-auth/electron/preload', () => ({ setupRenderer() {} }))
vi.mock('@electron-toolkit/preload', () => ({ electronAPI: {} }))
vi.mock('@vidbee/logger/legacy/client', () => ({ logger: {} }))
vi.mock('electron-ipc-decorator/client', () => ({ createIpcProxy: () => ({}) }))
vi.mock('@renderer/components/transcript/AgentResponseShareCard', () => ({
  AgentResponseShareCard: ({ cardRef, payload }) =>
    createElement('div', { ref: cardRef }, payload.promptTitle)
}))
vi.mock('@renderer/components/transcript/TranscriptShareCardChrome', () => ({
  SHARE_CARD_WASH: '#d09468'
}))
vi.mock('@renderer/components/ui/remote-image', () => ({
  RemoteImageProvider: ({ children }) => children
}))
vi.mock('next-themes', () => ({ ThemeProvider: ({ children }) => children }))
vi.mock('@renderer/lib/capture-prompt-share', () => ({
  waitForShareCard: (node) => new Promise((resolve) => host.paints.push({ node, resolve }))
}))
vi.mock('@renderer/lib/share-image-layout', () => ({
  measureShareImageLayout: (node) => {
    host.geometry.push(node.textContent)
    return undefined
  }
}))
vi.mock('@renderer/lib/mermaid-export', () => ({
  renderMermaidExport: (payload) => {
    host.geometry.push(payload.source)
    if (payload.source === 'throw') {
      throw new Error('diagram render failed')
    }
    return { width: 10, height: 11, data: new Uint8Array([1, 2]) }
  }
}))

const zero = { requestId: 0, width: 0, height: 0 }
const payload = { kind: 'prompt', promptTitle: 'A captured card', tagline: 'tag', markdown: 'body' }
const card = { requestId: 7, payload }
const mermaid = (requestId, source) => ({
  requestId,
  payload: { source, format: 'svg', theme: 'dark' }
})
const measured = { requestId: 7, width: 181, height: 97 }
const watchTags = ['ShareCapture.Watch', 'ShareCapture.WatchMermaid']

function mountControls(Page) {
  host.paints.length = 0
  host.geometry.length = 0
  const stage = document.createElement('main')
  document.body.append(stage)
  const root = createRoot(stage)
  const replay = []
  function Witness() {
    useEffect(() => {
      replay.push('setup')
      return () => replay.push('cleanup')
    }, [])
    return createElement(Page)
  }
  const rectangle = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    height: 96.3,
    width: 180.8
  })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const paint = async () => {
    expect(host.paints).toHaveLength(1)
    await act(async () => host.paints[0].resolve())
  }
  return {
    stage,
    replay,
    paint,
    mount: async () => {
      await act(async () => root.render(createElement(StrictMode, null, createElement(Witness))))
      expect(replay).toEqual(['setup', 'cleanup', 'setup'])
    },
    close: async () => {
      try {
        await act(async () => root.unmount())
        expect(replay).toEqual(['setup', 'cleanup', 'setup', 'cleanup'])
      } finally {
        stage.remove()
        rectangle.mockRestore()
        vi.unstubAllGlobals()
      }
    }
  }
}

const readies = (fixture) =>
  fixture.inputs
    .filter(({ message }) => message._tag === 'Request' && message.tag === 'ShareCapture.Ready')
    .map(({ message }) => message.payload)
const applicationReadies = (fixture) =>
  fixture.trace
    .filter(([action, method]) => action === 'host' && method === 'ready')
    .map((row) => row[3])

// Install the fixture behind the dormant page's old API. The selected composition will
// hand these callback registrations and Ready intents to the binding in its existing effects.
function captureApi(binding, prefixes, failures) {
  let lease
  const listenersFor = (channel) =>
    channel === SHARE_CAPTURE_RENDER_CHANNEL ? binding.cards : binding.mermaids
  return {
    on: (channel, callback) =>
      listenersFor(channel).on(channel, (value) => {
        callback(value)
        prefixes.push([channel, value.requestId])
      }),
    removeListener: (channel, callback) => {
      listenersFor(channel).removeListener(channel, callback)
      if (channel === MERMAID_EXPORT_CHANNEL) {
        lease.release()
        lease = undefined
      }
    },
    send: (channel, value) => {
      expect(channel).toBe(SHARE_CAPTURE_READY_CHANNEL)
      if (value.requestId === 0) {
        lease = binding.acquireCaptureBinding({ card() {}, mermaid() {} })
      }
      void lease.ready(value).catch((error) => failures.push(error))
    }
  }
}

function requestTag(fixture, packet) {
  if (packet.message._tag !== 'Chunk') {
    return undefined
  }
  return fixture.inputs.find(
    ({ client, message }) =>
      packet.client === client &&
      message._tag === 'Request' &&
      String(message.id) === String(packet.message.requestId)
  )?.message.tag
}

function holdRegistrations(fixture) {
  fixture.hold((packet) => watchTags.includes(requestTag(fixture, packet)))
  return async () => {
    await waitFor(() => fixture.held.length === 2)
    fixture.hold(() => false)
    return (tag) => {
      const held = fixture.held.find(({ packet }) => requestTag(fixture, packet) === tag)
      expect(held).toBeDefined()
      const [registration] = held.packet.message.values
      held.deliver()
      return registration
    }
  }
}

it('preserves git-base StrictMode replay and card/Mermaid outputs while watermark follows the synchronous prefix', async () => {
  const { ShareCapturePage: BasePage } = await loadBase(`${renderer}/pages/ShareCapture.tsx`)
  const baseline = []
  host.ipc = new EventEmitter()
  host.ipc.on('send', (channel, message) => {
    expect(channel).toBe(SHARE_CAPTURE_READY_CHANNEL)
    baseline.push(message)
  })
  await loadBase('apps/desktop/src/preload/index.ts')
  const originalApi = window.api
  const original = mountControls(BasePage)
  try {
    await original.mount()
    expect(baseline).toEqual([zero, zero])
    expect(host.ipc.listenerCount(SHARE_CAPTURE_RENDER_CHANNEL)).toBe(2)
    expect(host.ipc.listenerCount(MERMAID_EXPORT_CHANNEL)).toBe(1)
    await act(async () => host.ipc.emit(SHARE_CAPTURE_RENDER_CHANNEL, {}, card))
    expect(original.stage.textContent).toBe(card.payload.promptTitle)
    expect(host.paints).toHaveLength(1)
    expect(baseline).toEqual([zero, zero])
    await original.paint()
    expect(baseline[2]).toMatchObject(measured)
    await act(async () => host.ipc.emit(MERMAID_EXPORT_CHANNEL, {}, mermaid(8, 'graph TD; A-->B')))
    await waitFor(() => baseline.length === 4)
    await act(async () => host.ipc.emit(MERMAID_EXPORT_CHANNEL, {}, mermaid(9, 'throw')))
    await waitFor(() => baseline.length === 5)
    expect(baseline[3]).toMatchObject({ requestId: 8, width: 10, height: 11 })
    expect(baseline[4]).toEqual({
      requestId: 9,
      width: 0,
      height: 0,
      error: 'diagram render failed'
    })
  } finally {
    await original.close()
  }
  expect(host.ipc.listenerCount(SHARE_CAPTURE_RENDER_CHANNEL)).toBe(2)
  expect(host.ipc.listenerCount(MERMAID_EXPORT_CHANNEL)).toBe(0)

  for (const first of watchTags) {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fixture = yield* makeMergedTransport('capture')
          const binding = yield* Effect.promise(() => makeCaptureRendererBinding(fixture.document))
          const finishHolding = holdRegistrations(fixture)
          const failures = []
          const prefixes = []
          window.api = captureApi(binding, prefixes, failures)
          const proposed = mountControls(ShareCapturePage)
          try {
            yield* Effect.promise(proposed.mount)
            const deliver = yield* Effect.promise(finishHolding)
            const delivery = fixture.graph.foundation.transport.delivery
            const registrations = []
            for (const tag of [first, watchTags.find((tag) => tag !== first)]) {
              expect(readies(fixture)).toEqual([])
              registrations.push(deliver(tag))
              yield* Effect.promise(nextTask)
            }
            const cardRegistered = registrations.find(
              ({ token }) => token.family === 'capture-card'
            )
            const mermaidRegistered = registrations.find(
              ({ token }) => token.family === 'capture-mermaid'
            )
            const pair = [cardRegistered.token, mermaidRegistered.token]
            yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 2))
            expect(readies(fixture)).toEqual(
              baseline.slice(0, 2).map((message) => ({ message, tokens: pair }))
            )
            expect(fixture.trace.filter(([action]) => action === 'install')).toEqual([
              ['install', 'card'],
              ['install', 'mermaid']
            ])
            const watermark = yield* Effect.forkScoped(
              delivery
                .awaitCuts([{ ...cardRegistered, through: 1 }])
                .pipe(Effect.map(() => prefixes.slice()))
            )
            yield* Effect.promise(nextTask)
            expect(watermark.pollUnsafe()).toBeUndefined()
            yield* Effect.promise(() => act(async () => fixture.emit.card(card)))
            expect(prefixes).toHaveLength(2)
            yield* Effect.promise(nextTask)
            expect(watermark.pollUnsafe()).toBeDefined()
            expect(yield* Fiber.join(watermark)).toEqual([
              [SHARE_CAPTURE_RENDER_CHANNEL, 7],
              [SHARE_CAPTURE_RENDER_CHANNEL, 7]
            ])
            expect(proposed.stage.textContent).toBe(payload.promptTitle)
            expect(host.paints).toHaveLength(1)
            expect(host.geometry).toEqual([])
            expect(applicationReadies(fixture)).toEqual(baseline.slice(0, 2))
            yield* Effect.promise(proposed.paint)
            yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 3))
            fixture.emit.mermaid(mermaid(8, 'graph TD; A-->B'))
            yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 4))
            fixture.emit.mermaid(mermaid(9, 'throw'))
            yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 5))
            expect(applicationReadies(fixture)).toEqual(baseline)
            expect(readies(fixture)).toHaveLength(baseline.length)
            for (const { tokens } of readies(fixture)) {
              expect(tokens).toEqual(pair)
            }
            expect(failures).toEqual([])
          } finally {
            yield* Effect.promise(proposed.close)
            window.api = originalApi
          }
        })
      )
    )
  }
})
