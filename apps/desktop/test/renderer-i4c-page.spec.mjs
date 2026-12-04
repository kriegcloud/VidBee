// @vitest-environment happy-dom
import { EventEmitter } from 'node:events'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Stream from 'effect/Stream'
import { act, createElement, StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { makeCaptureRendererBinding } from '../src/renderer/src/legacy/RendererBinding.entry.ts'
import { buildShareCaptureReady } from '../src/renderer/src/pages/ShareCapture.program.ts'
import { ShareCapturePage } from '../src/renderer/src/pages/ShareCapture.tsx'
import { MERMAID_EXPORT_CHANNEL } from '../src/shared/types/mermaid-export.ts'
import {
  SHARE_CAPTURE_READY_CHANNEL,
  SHARE_CAPTURE_RENDER_CHANNEL
} from '../src/shared/types/share-card.ts'
import { makeMergedTransport } from './RendererI4MergedTransportTest.entry.js'
import { loadBase, nextTask, renderer, waitFor } from './renderer-i4c-capture-prep.driver.mjs'

const host = vi.hoisted(() => ({
  paints: [],
  ipc: undefined,
  geometry: [],
  document: undefined,
  mermaidImport: undefined,
  mermaidHold: undefined,
  images: undefined,
  thumbnailPorts: [],
  liveLayout: false
}))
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
// The selected page borrows the document the fixture owns, exactly as production borrows main.tsx's.
vi.mock('../src/renderer/src/legacy/document.ts', () => ({
  getDesktopDocument: () => {
    expect(host.document).toBeDefined()
    return host.document
  }
}))
// The raw legacy proxy and the selected visible view are distinct recorders.
vi.mock('@renderer/lib/ipc', () => ({
  ipcServices: { thumbnail: { getThumbnailPath: (url) => host.images.lookup('ipcServices', url) } },
  visibleLegacyPorts: () => ({
    hiddenThumbnail: (url) => host.images.lookup('rawLegacy', url)
  })
}))
vi.mock('@renderer/components/transcript/AgentResponseShareCard', async () => {
  const { RemoteImage: Shared } = await import('@vidbee/ui/components/ui/remote-image')
  const { RemoteImage: Direct } = await import('@renderer/components/ui/remote-image')
  return {
    AgentResponseShareCard: ({ cardRef, payload }) =>
      host.images === undefined
        ? createElement('div', { ref: cardRef }, payload.promptTitle)
        : createElement(
            'div',
            { ref: cardRef },
            payload.promptTitle,
            createElement(Shared, {
              alt: 'provider image',
              src: host.images.provider,
              onError: () => host.images.errors.push('provider')
            }),
            createElement(Direct, { alt: 'direct image', src: host.images.direct })
          )
  }
})
vi.mock('@renderer/components/transcript/TranscriptShareCardChrome', () => ({
  SHARE_CARD_WASH: '#d09468'
}))
vi.mock('@renderer/components/ui/remote-image', async (load) => {
  const actual = await load()
  return {
    ...actual,
    RemoteImageProvider: (props) =>
      host.images === undefined ? props.children : createElement(actual.RemoteImageProvider, props),
    // Record the port each mounted provider carries; StrictMode replays the effect once.
    HiddenThumbnailProvider: (props) => {
      useEffect(() => {
        host.thumbnailPorts.push(props.port)
        return () => {
          host.thumbnailPorts.splice(host.thumbnailPorts.indexOf(props.port), 1)
        }
      }, [props.port])
      return createElement(actual.HiddenThumbnailProvider, props)
    }
  }
})
vi.mock('next-themes', () => ({ ThemeProvider: ({ children }) => children }))
vi.mock('@renderer/lib/capture-prompt-share', () => ({
  waitForShareCard: (node) => new Promise((resolve) => host.paints.push({ node, resolve }))
}))
// Layout is undefined unless a case asks for the real measurement of the painted card.
vi.mock('@renderer/lib/share-image-layout', async (load) => {
  const actual = await load()
  return {
    measureShareImageLayout: (node) => {
      host.geometry.push(node.textContent)
      return host.liveLayout ? actual.measureShareImageLayout(node) : undefined
    }
  }
})
vi.mock('@renderer/lib/mermaid-export', () => {
  if (host.mermaidImport !== undefined) {
    throw host.mermaidImport
  }
  return {
    renderMermaidExport: (payload) => {
      host.geometry.push(payload.source)
      if (host.mermaidHold !== undefined) {
        return host.mermaidHold.promise
      }
      if (payload.source === 'throw') {
        throw new Error('diagram render failed')
      }
      return { width: 10, height: 11, data: new Uint8Array([1, 2]) }
    }
  }
})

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
  const paint = async (index = 0) => {
    expect(host.paints.length).toBeGreaterThan(index)
    await act(async () => host.paints[index].resolve())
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

function requestTag(fixture, packet) {
  if (packet.message._tag !== 'Chunk' && packet.message._tag !== 'Exit') {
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

// Count every live page callback per family and the app-visible prefix after each one.
function instrument(binding, prefixes) {
  const calls = { card: 0, mermaid: 0 }
  for (const [family, listeners] of [
    ['card', binding.cards],
    ['mermaid', binding.mermaids]
  ]) {
    const on = listeners.on
    listeners.on = (channel, callback) =>
      on(channel, (message) => {
        calls[family]++
        callback(message)
        prefixes.push([channel, message.requestId])
      })
  }
  return calls
}

// A legacy window API that only records: the selected page must never reach it.
function recordingLegacyApi(legacy) {
  return {
    on: (...args) => {
      legacy.push(['on', ...args])
      return () => {}
    },
    removeListener: (...args) => legacy.push(['removeListener', ...args]),
    send: (...args) => legacy.push(['send', ...args])
  }
}

async function baseRun() {
  const { ShareCapturePage: BasePage } = await loadBase(`${renderer}/pages/ShareCapture.tsx`)
  const baseline = []
  host.ipc = new EventEmitter()
  host.ipc.on('send', (channel, message) => {
    expect(channel).toBe(SHARE_CAPTURE_READY_CHANNEL)
    baseline.push(message)
  })
  await loadBase('apps/desktop/src/preload/index.ts')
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
  const departed = {
    card: host.ipc.listenerCount(SHARE_CAPTURE_RENDER_CHANNEL),
    mermaid: host.ipc.listenerCount(MERMAID_EXPORT_CHANNEL)
  }
  expect(departed).toEqual({ card: 2, mermaid: 0 })
  return { baseline, departed }
}

/** Mount the git-base page on the legacy channel and run one scenario against its Ready log. */
async function baseScenario(body) {
  const { ShareCapturePage: BasePage } = await loadBase(`${renderer}/pages/ShareCapture.tsx`)
  const baseline = []
  host.ipc = new EventEmitter()
  host.ipc.on('send', (channel, message) => {
    expect(channel).toBe(SHARE_CAPTURE_READY_CHANNEL)
    baseline.push(message)
  })
  await loadBase('apps/desktop/src/preload/index.ts')
  const page = mountControls(BasePage)
  const state = { open: true }
  try {
    await page.mount()
    expect(baseline).toEqual([zero, zero])
    await body({ page, baseline, state })
  } finally {
    if (state.open) {
      await page.close()
    }
  }
  return baseline
}

/** Run one scoped selected-page scenario on a fresh merged transport. */
const selected = (body) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const originalApi = window.api
        const fixture = yield* makeMergedTransport('capture')
        host.document = fixture.document
        const legacy = []
        window.api = recordingLegacyApi(legacy)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            window.api = originalApi
            host.document = undefined
            host.mermaidImport = undefined
          })
        )
        const binding = yield* Effect.promise(() => makeCaptureRendererBinding(fixture.document))
        const prefixes = []
        const calls = instrument(binding, prefixes)
        yield* body({ fixture, binding, legacy, prefixes, calls })
      })
    )
  )

it('reports a rejected Mermaid import through the same bound sender with zero dimensions', async () => {
  await selected(({ fixture, legacy }) =>
    Effect.gen(function* () {
      // First in the file, so this is the module's first import and its factory rejects it.
      host.mermaidImport = new Error('chunk load failed')
      const page = mountControls(ShareCapturePage)
      try {
        yield* Effect.promise(page.mount)
        yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 2))
        fixture.emit.mermaid(mermaid(4, 'graph TD; A-->B'))
        yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 3))
        const [, , failure] = applicationReadies(fixture)
        expect(failure).toMatchObject({ requestId: 4, width: 0, height: 0 })
        // The page reports the rejection's own message, whatever wraps the failed chunk.
        const rejection = yield* Effect.promise(() =>
          import('@renderer/lib/mermaid-export').then(
            () => undefined,
            (error) => error
          )
        )
        expect(rejection).toBeInstanceOf(Error)
        expect(failure.error).toBe(rejection.message)
        expect(readies(fixture)).toHaveLength(3)
        expect(legacy).toEqual([])
      } finally {
        yield* Effect.promise(page.close)
      }
    })
  )
})

it('selects the capture route: git-base StrictMode replay, card/Mermaid outputs, watermark and cleanup asymmetry', async () => {
  const { baseline, departed } = await baseRun()
  for (const first of watchTags) {
    await selected(({ fixture, legacy, prefixes, calls }) =>
      Effect.gen(function* () {
        const finishHolding = holdRegistrations(fixture)
        const page = mountControls(ShareCapturePage)
        let open = true
        try {
          yield* Effect.promise(page.mount)
          const deliver = yield* Effect.promise(finishHolding)
          const delivery = fixture.graph.foundation.transport.delivery
          const registrations = []
          for (const tag of [first, watchTags.find((tag) => tag !== first)]) {
            yield* Effect.promise(nextTask)
            // Neither Ready-0 leaves before both families are Registered and applied through zero.
            expect(readies(fixture)).toEqual([])
            registrations.push(deliver(tag))
          }
          const cardRegistered = registrations.find(({ token }) => token.family === 'capture-card')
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
          yield* Effect.promise(nextTask)
          // The cut is released once both card setters ran, while paint is still held.
          expect(watermark.pollUnsafe()).toBeDefined()
          expect(yield* Fiber.join(watermark)).toEqual([
            [SHARE_CAPTURE_RENDER_CHANNEL, 7],
            [SHARE_CAPTURE_RENDER_CHANNEL, 7]
          ])
          expect(page.stage.textContent).toBe(payload.promptTitle)
          expect(host.paints).toHaveLength(1)
          expect(host.geometry).toEqual([])
          expect(applicationReadies(fixture)).toEqual(baseline.slice(0, 2))
          yield* Effect.promise(() => page.paint())
          yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 3))
          expect(applicationReadies(fixture)[2]).toEqual(baseline[2])
          fixture.emit.mermaid(mermaid(8, 'graph TD; A-->B'))
          yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 4))
          fixture.emit.mermaid(mermaid(9, 'throw'))
          yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 5))
          expect(applicationReadies(fixture)).toEqual(baseline)
          expect(readies(fixture)).toHaveLength(baseline.length)
          for (const { tokens } of readies(fixture)) {
            expect(tokens).toEqual(pair)
          }
          open = false
          yield* Effect.promise(page.close)
          // Cleanup asymmetry: both raw card callbacks stay live, the Mermaid wrapper is gone.
          calls.card = 0
          calls.mermaid = 0
          fixture.emit.card({ requestId: 11, payload })
          fixture.emit.mermaid(mermaid(12, 'graph TD; C-->D'))
          for (let turn = 0; turn < 5; turn++) {
            yield* Effect.promise(nextTask)
          }
          expect(calls).toEqual(departed)
          expect(applicationReadies(fixture)).toHaveLength(baseline.length)
          expect(readies(fixture)).toHaveLength(baseline.length)
          // The leaked card callback keeps both registrations until the document departs.
          expect(fixture.trace.filter(([action]) => action === 'release')).toEqual([])
          expect(legacy).toEqual([])
        } finally {
          if (open) {
            yield* Effect.promise(page.close)
          }
        }
      })
    )
  }
})

it('cancels an older measurement when a newer card replaces it', async () => {
  await selected(({ fixture, legacy }) =>
    Effect.gen(function* () {
      const page = mountControls(ShareCapturePage)
      try {
        yield* Effect.promise(page.mount)
        yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 2))
        yield* Effect.promise(() => act(async () => fixture.emit.card(card)))
        yield* Effect.promise(() => waitFor(() => host.paints.length === 1))
        const newer = { requestId: 8, payload: { ...payload, promptTitle: 'Newer card' } }
        yield* Effect.promise(() => act(async () => fixture.emit.card(newer)))
        yield* Effect.promise(() => waitFor(() => host.paints.length === 2))
        // The older paint settles after its effect was cleaned up and reports nothing.
        yield* Effect.promise(() => page.paint(0))
        yield* Effect.promise(() => page.paint(1))
        yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 3))
        for (let turn = 0; turn < 5; turn++) {
          yield* Effect.promise(nextTask)
        }
        expect(applicationReadies(fixture)).toEqual([
          zero,
          zero,
          { requestId: 8, width: 181, height: 97 }
        ])
        expect(host.geometry).toEqual(['Newer card'])
        expect(legacy).toEqual([])
      } finally {
        yield* Effect.promise(page.close)
      }
    })
  )
})

for (const family of ['card', 'mermaid']) {
  it(`a failed ${family} installation sends no Ready, no legacy fallback and no error`, async () => {
    await selected(({ fixture, legacy }) =>
      Effect.gen(function* () {
        fixture.fail(family)
        const rejections = []
        // Node-level rejections never reach happy-dom's window event; record them on the process.
        const onRejection = (reason) => rejections.push(reason)
        process.on('unhandledRejection', onRejection)
        const page = mountControls(ShareCapturePage)
        try {
          yield* Effect.promise(page.mount)
          yield* Effect.promise(() =>
            waitFor(() =>
              fixture.trace.some(([action, name]) => action === 'install' && name === family)
            )
          )
          for (let turn = 0; turn < 10; turn++) {
            yield* Effect.promise(nextTask)
          }
          expect(readies(fixture)).toEqual([])
          expect(applicationReadies(fixture)).toEqual([])
          expect(legacy).toEqual([])
          expect(rejections).toEqual([])
        } finally {
          process.off('unhandledRejection', onRejection)
          yield* Effect.promise(page.close)
        }
      })
    )
  })
}

// Ruling 1 on the selected route: a Registered family retires while its partner's
// Registered frame is still held; the late partner frame must not release a stale Ready.
for (const first of watchTags) {
  it(`a Registered ${first} retiring while its partner is held sends no stale Ready`, async () => {
    await selected(({ fixture, binding, legacy }) =>
      Effect.gen(function* () {
        const finishHolding = holdRegistrations(fixture)
        const page = mountControls(ShareCapturePage)
        try {
          yield* Effect.promise(page.mount)
          const deliver = yield* Effect.promise(finishHolding)
          deliver(first)
          yield* Effect.promise(nextTask)
          // A second Watch of the same family on the same client replaces the first
          // registration at main, which ends the page's Registered stream.
          const replacement = yield* Stream.runHead(
            fixture.graph.capabilities.client[first]()
          ).pipe(Effect.forkScoped)
          yield* Effect.promise(() =>
            waitFor(
              () => fixture.inputs.filter(({ message }) => message.tag === first).length === 2
            )
          )
          for (let turn = 0; turn < 10; turn++) {
            yield* Effect.promise(nextTask)
          }
          const partner = watchTags.find((tag) => tag !== first)
          deliver(partner)
          for (let turn = 0; turn < 10; turn++) {
            yield* Effect.promise(nextTask)
          }
          expect(readies(fixture)).toEqual([])
          expect(applicationReadies(fixture)).toEqual([])
          expect(legacy).toEqual([])
          yield* Fiber.interrupt(replacement)
          expect(binding.cards.hasListeners()).toBe(true)
        } finally {
          yield* Effect.promise(page.close)
        }
      })
    )
  })
}

// A Mermaid export still rendering when the page unmounts keeps its Ready on the setup's original pair.
it('a Mermaid export settling after unmount still sends its Ready on the original token pair', async () => {
  await selected(({ fixture, legacy }) =>
    Effect.gen(function* () {
      let settle
      host.mermaidHold = {
        promise: new Promise((resolve) => {
          settle = resolve
        })
      }
      const page = mountControls(ShareCapturePage)
      let open = true
      try {
        yield* Effect.promise(page.mount)
        yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 2))
        const [{ tokens: pair }] = readies(fixture)
        expect(readies(fixture).map(({ tokens }) => tokens)).toEqual([pair, pair])
        fixture.emit.mermaid(mermaid(8, 'graph TD; A-->B'))
        yield* Effect.promise(() => waitFor(() => host.geometry.includes('graph TD; A-->B')))
        open = false
        yield* Effect.promise(page.close)
        expect(readies(fixture)).toHaveLength(2)
        settle({ width: 10, height: 11, data: new Uint8Array([1, 2]) })
        yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 3))
        expect(applicationReadies(fixture)[2]).toMatchObject({
          requestId: 8,
          width: 10,
          height: 11
        })
        const late = readies(fixture)
        expect(late).toHaveLength(3)
        expect(late[2].tokens).toEqual(pair)
        expect(legacy).toEqual([])
      } finally {
        host.mermaidHold = undefined
        if (open) {
          yield* Effect.promise(page.close)
        }
      }
    })
  )
})

// Both hidden image entry paths inside the mounted capture page use the one raw legacy method.
for (const result of ['path', null, 'rejection']) {
  it(`hidden capture images resolve only through the raw legacy thumbnail method (${result})`, async () => {
    const source = 'https://fixture.test'
    host.images = {
      provider: `${source}/provider`,
      direct: `${source}/direct`,
      errors: [],
      calls: [],
      lookup: (owner, url) => {
        host.images.calls.push([owner, url])
        if (result === 'rejection') {
          return Promise.reject(new Error('cache unavailable'))
        }
        return Promise.resolve(
          result === null ? null : `file:///cache/${url.slice(source.length + 1)}.png`
        )
      }
    }
    try {
      await selected(({ fixture, legacy }) =>
        Effect.gen(function* () {
          const page = mountControls(ShareCapturePage)
          try {
            yield* Effect.promise(page.mount)
            yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 2))
            yield* Effect.promise(() => act(async () => fixture.emit.card(card)))
            yield* Effect.promise(() => waitFor(() => host.images.calls.length >= 2))
            for (let turn = 0; turn < 5; turn++) {
              yield* Effect.promise(() => act(nextTask))
            }
            const { calls, errors, provider, direct } = host.images
            expect(calls.every(([owner]) => owner === 'rawLegacy')).toBe(true)
            // Exactly one hidden provider is mounted inside the page, and its port is the raw method.
            expect(host.thumbnailPorts).toHaveLength(1)
            const [port] = host.thumbnailPorts
            const probe = `${source}/port`
            const before = calls.length
            const resolved = yield* Effect.promise(() =>
              port.getThumbnailPath(probe).then(
                (path) => ({ path }),
                (error) => ({ error: error.message })
              )
            )
            expect(calls.slice(before)).toEqual([['rawLegacy', probe]])
            expect(resolved).toEqual(
              result === 'rejection'
                ? { error: 'cache unavailable' }
                : { path: result === null ? null : 'file:///cache/port.png' }
            )
            calls.splice(before)
            // StrictMode replays each image's lookup effect; every lookup names one of the two URLs.
            expect(calls.filter(([, url]) => url === provider).length).toBeGreaterThan(0)
            expect(calls.filter(([, url]) => url === direct).length).toBeGreaterThan(0)
            expect(calls.every(([, url]) => url === provider || url === direct)).toBe(true)
            const srcs = Array.from(page.stage.querySelectorAll('img'), (img) =>
              img.getAttribute('src')
            )
            if (result === 'path') {
              expect(srcs).toEqual(
                expect.arrayContaining(['file:///cache/provider.png', 'file:///cache/direct.png'])
              )
              expect(errors).toEqual([])
            } else {
              expect(srcs).not.toContain(provider)
              expect(srcs).not.toContain(direct)
              expect(errors).toEqual(['provider'])
            }
            // No Thumbnail RPC reached main from the hidden document.
            expect(
              fixture.inputs.filter(({ message }) => String(message.tag).startsWith('Thumbnail.'))
            ).toEqual([])
            expect(legacy).toEqual([])
          } finally {
            yield* Effect.promise(page.close)
          }
        })
      )
    } finally {
      host.images = undefined
    }
  })
}

// The selected page's card Ready carries the real measured layout, value for value with git base.
it('a painted card Ready carries the live measured layout exactly as git base sends it', async () => {
  host.liveLayout = true
  try {
    const baseline = await baseScenario(async ({ page, baseline: sent }) => {
      await act(async () => host.ipc.emit(SHARE_CAPTURE_RENDER_CHANNEL, {}, card))
      await page.paint()
      await waitFor(() => sent.length === 3)
    })
    expect(baseline).toHaveLength(3)
    const expected = baseline[2]
    expect(expected).toMatchObject(
      buildShareCaptureReady({ requestId: 7, width: 180.8, height: 96.3 })
    )
    expect(expected.layout).toBeDefined()
    expect(expected.layout.width).toBe(180.8)
    expect(expected.layout.padding).toBe((36 / 540) * 180.8)
    expect(Array.isArray(expected.layout.safeBreaks)).toBe(true)
    await selected(({ fixture, legacy }) =>
      Effect.gen(function* () {
        const page = mountControls(ShareCapturePage)
        try {
          yield* Effect.promise(page.mount)
          yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 2))
          const [{ tokens: pair }] = readies(fixture)
          yield* Effect.promise(() => act(async () => fixture.emit.card(card)))
          yield* Effect.promise(() => page.paint())
          yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 3))
          expect(applicationReadies(fixture)).toEqual(baseline)
          expect(readies(fixture).map(({ tokens }) => tokens)).toEqual([pair, pair, pair])
          expect(host.geometry).toEqual([payload.promptTitle])
          expect(legacy).toEqual([])
        } finally {
          yield* Effect.promise(page.close)
        }
      })
    )
  } finally {
    host.liveLayout = false
  }
})

// A card paint that settles after the page unmounts sends no Ready, as at git base.
it('a card paint settling after unmount sends no late Ready, as at git base', async () => {
  const unmounted = async (paint, close) => {
    await close()
    await paint()
    for (let turn = 0; turn < 5; turn++) {
      await nextTask()
    }
  }
  const baseline = await baseScenario(async ({ page, state }) => {
    await act(async () => host.ipc.emit(SHARE_CAPTURE_RENDER_CHANNEL, {}, card))
    expect(host.paints).toHaveLength(1)
    state.open = false
    await unmounted(page.paint, page.close)
  })
  expect(baseline).toEqual([zero, zero])
  expect(host.geometry).toEqual([])
  await selected(({ fixture, legacy }) =>
    Effect.gen(function* () {
      const page = mountControls(ShareCapturePage)
      let open = true
      try {
        yield* Effect.promise(page.mount)
        yield* Effect.promise(() => waitFor(() => applicationReadies(fixture).length === 2))
        yield* Effect.promise(() => act(async () => fixture.emit.card(card)))
        yield* Effect.promise(() => waitFor(() => host.paints.length === 1))
        open = false
        yield* Effect.promise(() => unmounted(page.paint, page.close))
        expect(applicationReadies(fixture)).toEqual(baseline)
        expect(readies(fixture)).toHaveLength(baseline.length)
        expect(host.geometry).toEqual([])
        expect(legacy).toEqual([])
      } finally {
        if (open) {
          yield* Effect.promise(page.close)
        }
      }
    })
  )
})
