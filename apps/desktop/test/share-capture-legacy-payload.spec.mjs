// The legacy facade passes unchecked card data. Base ignored tagline and timed out
// on a missing card, so exercise both behaviors through the selected RPC delivery.
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'

const page = vi.hoisted(() => ({ windows: [], legacy: [], frameColor: 0 }))

vi.mock('electron', () => {
  class BrowserWindow {
    static getAllWindows() {
      return page.windows
    }
    constructor() {
      const listeners = new Set()
      this.webContents = {
        id: 41,
        executeJavaScript: async (script) => {
          const marker = /background:#([0-9a-f]{6})/.exec(script)
          if (marker) {
            page.frameColor = Number.parseInt(marker[1], 16)
          }
          return script === 'window.devicePixelRatio' ? 1 : undefined
        },
        invalidate: () => {
          // One fresh 3x1 frame carrying the requested marker in its last pixel.
          queueMicrotask(() => {
            const bitmap = Buffer.alloc(12)
            bitmap.writeUIntLE(page.frameColor, 8, 3)
            const frame = {
              getSize: () => ({ width: 3, height: 1 }),
              toBitmap: () => bitmap,
              isEmpty: () => false,
              crop: (rect) => ({
                isEmpty: () => false,
                getSize: () => ({ width: rect.width, height: rect.height }),
                toPNG: () => Buffer.from(`png:${rect.width}x${rect.height}`)
              })
            }
            for (const listener of [...listeners]) {
              listener({}, {}, frame)
            }
          })
        },
        isDestroyed: () => false,
        on: (_event, listener) => listeners.add(listener),
        removeListener: (_event, listener) => listeners.delete(listener),
        send: (channel, message) => page.legacy.push([channel, message]),
        setBackgroundThrottling() {}
      }
      page.windows.push(this)
    }
    destroy() {
      page.windows.splice(page.windows.indexOf(this), 1)
    }
    isDestroyed() {
      return false
    }
    loadURL() {
      // The selected page announces itself over RPC only.
      queueMicrotask(() => page.ready?.({ requestId: 0, width: 0, height: 0 }))
      return Promise.resolve()
    }
    on() {}
    setContentSize() {}
  }
  return { BrowserWindow, clipboard: {}, ipcMain: { on() {} }, nativeImage: {} }
})
vi.mock('../src/main/legacy/foundation-windows', () => ({ registerFoundationWindow() {} }))
vi.mock('../src/main/utils/logger', () => ({ scopedLoggers: { window: { warn() {} } } }))
vi.mock('../src/main/lib/app-icon-menu', () => ({ listenPlayerRpcCommands: () => () => {} }))

const withSelectedCapture = async (test) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  page.legacy.length = 0
  let release
  try {
    const { captureShareCardPng } = await import('../src/main/lib/share-capture-window.ts')
    const { capabilityDeliveryLayer } = await import(
      '../src/main/ipc/legacy/CapabilityDelivery.entry.ts'
    )
    const { CaptureDelivery } = await import('../src/main/ipc/CapabilityDelivery.service.ts')
    const delivery = Effect.runSync(
      Effect.provide(
        Effect.gen(function* () {
          return yield* CaptureDelivery
        }),
        capabilityDeliveryLayer
      )
    )
    const document = '41/share-capture'
    const cards = []
    page.ready = (message) => Effect.runSync(delivery.ready(document, message))
    release = delivery.listenCard(document, (command) => {
      cards.push(command)
      // The selected page paints the card and reports its box over RPC.
      queueMicrotask(() => page.ready({ requestId: command.requestId, width: 2, height: 1 }))
    })
    await test({ captureShareCardPng, cards })
  } finally {
    release?.()
    page.ready = undefined
    vi.useRealTimers()
  }
}

const caption = {
  kind: 'caption',
  sourceTitle: 'Fixture',
  quote: { quote: 'Synthetic offline caption', before: '', after: '', startMs: 0, endMs: 1000 }
}

it.each([
  ['missing tagline', caption, ''],
  ['string tagline', { ...caption, tagline: 'Made with VidBee' }, 'Made with VidBee'],
  ['numeric tagline', { ...caption, tagline: 17 }, ''],
  ['boolean tagline', { ...caption, tagline: false }, ''],
  ['NaN tagline', { ...caption, tagline: Number.NaN }, '']
])('paints a legacy caption with %s through RPC', async (_label, payload, tagline) => {
  await withSelectedCapture(async ({ captureShareCardPng, cards }) => {
    const outcome = captureShareCardPng(payload).then(
      (png) => ({ png: png.toString() }),
      (error) => ({ error: error.message })
    )
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await outcome).toEqual({ png: 'png:2x1' })
    expect(cards).toEqual([{ payload: { ...payload, tagline }, requestId: expect.any(Number) }])
    expect(page.legacy).toEqual([
      ['share-capture:render', { payload, requestId: cards[0].requestId }]
    ])
    expect(page.legacy[0][1].payload).toBe(payload)
  })
})

it.each([null, undefined])('times out once for legacy payload %s', async (payload) => {
  await withSelectedCapture(async ({ captureShareCardPng, cards }) => {
    const unhandled = []
    const onRejection = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', onRejection)
    try {
      let outcome
      const settled = captureShareCardPng(payload).then(
        (png) => {
          outcome = png
        },
        (error) => {
          outcome = error
        }
      )
      await vi.advanceTimersByTimeAsync(19_999)
      const beforeTimeout = outcome
      await vi.advanceTimersByTimeAsync(1)
      await settled
      await new Promise((resolve) => setImmediate(resolve))
      expect({ beforeTimeout, outcome, unhandled }).toEqual({
        beforeTimeout: undefined,
        outcome: new Error('Share card layout timed out'),
        unhandled: []
      })
      expect(cards).toEqual([])
      expect(page.legacy).toEqual([
        ['share-capture:render', { payload, requestId: expect.any(Number) }]
      ])
      expect(page.windows).toEqual([])
    } finally {
      process.off('unhandledRejection', onRejection)
    }
  })
})
