// The legacy facade passes unchecked card data. Base ignored tagline and timed out
// on a missing card, so exercise both behaviors through the selected RPC delivery.
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'

const page = vi.hoisted(() => ({
  windows: [],
  legacy: [],
  frameColor: 0,
  height: 1,
  copied: [],
  encoded: [],
  decoded: 0
}))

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
          // One fresh frame, 3 wide, carrying the requested marker at the end of its first row.
          queueMicrotask(() => {
            const bitmap = Buffer.alloc(12 * page.height)
            bitmap.writeUIntLE(page.frameColor, 8, 3)
            const frame = {
              getSize: () => ({ width: 3, height: page.height }),
              toBitmap: () => bitmap,
              isEmpty: () => false,
              crop: (rect) => ({
                isEmpty: () => false,
                getSize: () => ({ width: rect.width, height: rect.height }),
                toBitmap: () => page.cardBitmap,
                toPNG: () => {
                  page.encoded.push('card')
                  return Buffer.from(`png:${rect.width}x${rect.height}`)
                }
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
  // A stand-in PNG: the size in eight bytes, then the pixels.
  const image = (bitmap, { width, height }) => ({
    getSize: () => ({ width, height }),
    isEmpty: () => bitmap.length === 0,
    toBitmap: () => bitmap,
    toPNG: () => {
      page.encoded.push('page')
      const head = Buffer.alloc(8)
      head.writeUInt32LE(width, 0)
      head.writeUInt32LE(height, 4)
      return Buffer.concat([head, bitmap])
    }
  })
  return {
    BrowserWindow,
    clipboard: { writeImage: (value) => page.copied.push(value) },
    ipcMain: { on() {} },
    nativeImage: {
      createFromBitmap: image,
      createFromBuffer: (png) => {
        page.decoded += 1
        return image(png.subarray(8), {
          width: png.readUInt32LE(0),
          height: png.readUInt32LE(4)
        })
      }
    }
  }
})
vi.mock('../src/main/legacy/foundation-windows', () => ({ registerFoundationWindow() {} }))
vi.mock('../src/main/utils/logger', () => ({ scopedLoggers: { window: { warn() {} } } }))
vi.mock('../src/main/lib/app-icon-menu', () => ({ listenPlayerRpcCommands: () => () => {} }))

const withSelectedCapture = async (test) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  page.legacy.length = 0
  let release
  try {
    const { captureShareCardPages, captureShareCardPng } = await import(
      '../src/main/lib/share-capture-window.ts'
    )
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
      queueMicrotask(() =>
        page.ready({
          requestId: command.requestId,
          width: 2,
          height: page.height,
          ...(page.layout ? { layout: page.layout } : {})
        })
      )
    })
    await test({ captureShareCardPages, captureShareCardPng, cards })
  } finally {
    release?.()
    page.ready = undefined
    page.height = 1
    page.layout = undefined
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

it.each([undefined, 1, 2, 3])(
  'cuts the captured pixels into %s pages without a PNG in between',
  async (count) => {
    page.height = 12
    page.layout = {
      footerTop: 11,
      height: 12,
      padding: 1,
      preferredBreaks: [4, 8],
      safeBreaks: [2, 4, 6, 8],
      width: 2
    }
    page.cardBitmap = Buffer.from({ length: 12 * 2 * 4 }, (_, index) => (index * 37) % 256)
    const layout = page.layout
    const head = Buffer.alloc(8)
    head.writeUInt32LE(2, 0)
    head.writeUInt32LE(12, 4)
    await withSelectedCapture(async ({ captureShareCardPages }) => {
      page.encoded.length = 0
      page.decoded = 0
      const pages = captureShareCardPages(caption, count)
      await vi.advanceTimersByTimeAsync(20_000)
      const images = await pages
      // The Effect port still splits a decoded PNG, as this code did before.
      const { splitShareImage } = await import('../src/main/lib/ShareImage.model.ts')
      const { nativeImage } = await import('electron')
      const wrap = (image) => ({
        empty: image.isEmpty(),
        ...image.getSize(),
        toBitmap: image.toBitmap,
        toPng: image.toPNG
      })
      const counted = { decoded: page.decoded, encoded: [...page.encoded] }
      const expected = splitShareImage(
        Buffer.concat([head, page.cardBitmap]),
        layout,
        {
          fromBitmap: (bitmap, width, height) =>
            wrap(nativeImage.createFromBitmap(Buffer.from(bitmap), { width, height })),
          fromPng: (png) => wrap(nativeImage.createFromBuffer(png))
        },
        count
      )
      if (count === 1) {
        // One page is the captured picture itself, encoded once.
        expect(images.map(String)).toEqual(['png:2x12'])
        expect(expected).toHaveLength(1)
        expect(counted).toEqual({ decoded: 0, encoded: ['card'] })
        return
      }
      expect(images.length).toBeGreaterThan(1)
      expect(images).toEqual(expected)
      expect(counted).toEqual({ decoded: 0, encoded: images.map(() => 'page') })
    })
  }
)

it('copies a share picture without encoding it again', async () => {
  const { writeShareImagePng } = await import('../src/main/lib/share-capture-window.ts')
  const head = Buffer.alloc(8)
  head.writeUInt32LE(1, 0)
  head.writeUInt32LE(1, 4)
  page.encoded.length = 0
  page.copied.length = 0
  page.decoded = 0
  writeShareImagePng(Buffer.concat([head, Buffer.from([1, 2, 3, 255])]))
  expect(page.copied.map((image) => [...image.toBitmap()])).toEqual([[1, 2, 3, 255]])
  expect({ decoded: page.decoded, encoded: page.encoded }).toEqual({ decoded: 1, encoded: [] })
})
