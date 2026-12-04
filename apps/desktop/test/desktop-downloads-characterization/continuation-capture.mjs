import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { lib, loader, mutation, outcome, turns } from './continuation-harness.mjs'
import { recordConsumerError, rememberOriginalError } from './fix1-errors.mjs'
export const captureCases = {
  async 'C/capture-timeouts-layout-paint-capacity-errors'(mutant) {
    const rows = []
    for (const mode of [
      'success',
      'initial-timeout',
      'layout-timeout',
      'paint-timeout',
      'empty-rect',
      'missing-crop',
      'empty-frame',
      'empty-crop',
      'missing-png',
      'missing-layout',
      'pages',
      'capacity',
      'close',
      'mermaid-error',
      'mermaid-empty',
      'mermaid-success',
      'mermaid-abort'
    ]) {
      const trace = [],
        timers = [],
        windows = []
      let receive,
        paint,
        color = 0,
        invalidations = 0
      const image = {
        isEmpty: () => mode === 'empty-crop',
        getSize: () => ({ width: 2, height: 2 }),
        toBitmap: () => Buffer.alloc(16, 7),
        ...(mode === 'missing-png' ? {} : { toPNG: () => Buffer.from([137, 80, 78, 71, 1]) })
      }
      class Window extends EventEmitter {
        destroyed = false
        width = 0
        height = 0
        constructor(options) {
          super()
          windows.push(this)
          trace.push(['window', options])
        }
        webContents = {
          isDestroyed: () => this.destroyed,
          setBackgroundThrottling: (value) => trace.push(['throttle', value]),
          send: (channel, message) => {
            this.message = message
            trace.push(['send', channel, message])
          },
          executeJavaScript: async (script) => {
            if (script === 'window.devicePixelRatio') {
              return 1
            }
            trace.push(['script', script])
            const m = script.match(/background:#([a-f0-9]{6})/)
            if (m) {
              color = Number.parseInt(m[1], 16)
            }
          },
          on: (event, fn) => {
            assert.equal(event, 'paint')
            assert.equal(paint, undefined)
            paint = fn
            trace.push(['paint-listen'])
          },
          removeListener: (_event, fn) => {
            assert.equal(paint, fn)
            paint = undefined
            trace.push(['paint-remove'])
          },
          invalidate: () => {
            invalidations++
            if (mode === 'paint-timeout') {
              return
            }
            assert(invalidations < 5, 'Fresh paint must finish without invalidation loop')
            const bitmap = Buffer.alloc(this.width * this.height * 4)
            bitmap.writeUIntLE(color, (this.width - 1) * 4, 3)
            paint?.(
              {},
              {},
              {
                isEmpty: () => mode === 'empty-frame',
                getSize: () => ({ width: this.width, height: this.height }),
                toBitmap: () => bitmap,
                ...(mode === 'missing-crop'
                  ? {}
                  : {
                      crop: (rect) => {
                        trace.push(['crop', rect])
                        return image
                      }
                    })
              }
            )
          }
        }
        loadURL = async (url) => {
          trace.push(['load', url])
          if (mode !== 'initial-timeout') {
            receive({ sender: this.webContents }, { requestId: 0 })
          }
        }
        setContentSize = (width, height) => {
          this.width = width
          this.height = height
          trace.push(['size', width, height])
        }
        isDestroyed = () => this.destroyed
        destroy = () => {
          this.destroyed = true
          trace.push(['destroy'])
          this.emit('closed')
        }
      }
      const deps = {
        BrowserWindow: Window,
        ipcMain: {
          on: (channel, fn) => {
            trace.push(['ipc-listen', channel])
            receive = fn
          }
        },
        nativeImage: { createFromBuffer: () => image },
        clipboard: { writeImage: () => trace.push(['clipboard']) }
      }
      const load = loader(
        {
          electron: deps,
          '../utils/logger': {
            scopedLoggers: { window: { warn: (...args) => trace.push(['warn', ...args]) } }
          },
          './share-image-split': {
            splitShareImage: (...args) => {
              trace.push(['split', ...args])
              return [Buffer.from('page')]
            }
          },
          $setTimeout: (fn, ms) => {
            const t = { fn, ms }
            timers.push(t)
            return t
          }
        },
        mutant
      )
      load.inRealm('(host=>{globalThis.clearTimeout=host})')((t) => {
        const i = timers.indexOf(t)
        if (i >= 0) {
          timers.splice(i, 1)
        }
      })
      const api = load(`${lib}share-capture-window.ts`).createShareCaptureHost(deps),
        controller = new AbortController(),
        mermaid = mode.startsWith('mermaid'),
        payload = {
          kind: 'caption',
          sourceTitle: 'fixture',
          quote: { quote: 'text', before: '', after: '', startMs: 0, endMs: 1 }
        }
      const promise = outcome(
        mermaid
          ? api.exportMermaidDiagram({ source: 'graph TD; A-->B' }, controller.signal)
          : ['pages', 'missing-layout'].includes(mode)
            ? api.captureShareCardPages(payload, 2)
            : api.captureShareCardPng(
                payload,
                mode === 'capacity'
                  ? {
                      reserve: (bytes) => {
                        trace.push(['reserve', bytes])
                        return false
                      }
                    }
                  : undefined
              )
      )
      await turns()
      const window = windows[0]
      assert(window)
      if (['initial-timeout', 'layout-timeout'].includes(mode)) {
        assert.equal(timers.length, 1)
        timers[0].fn()
      } else if (mode === 'close') {
        api.destroyShareCaptureWindow()
      } else if (mode === 'mermaid-abort') {
        controller.abort(rememberOriginalError(new Error('abort sentinel')))
      } else {
        assert(window.message)
        receive({ sender: {} }, { requestId: window.message.requestId, width: 1, height: 1 })
        receive({ sender: window.webContents }, { requestId: 999, width: 1, height: 1 })
        trace.push(['ignored-foreign-ready', Boolean(window.message)])
        receive(
          { sender: window.webContents },
          {
            requestId: window.message.requestId,
            width: mode === 'empty-rect' ? 0 : 2,
            height: 2,
            ...(mode === 'pages' ? { layout: { width: 2, height: 2 } } : {}),
            ...(mode === 'mermaid-error' ? { error: 'renderer sentinel' } : {}),
            ...(mode === 'mermaid-success'
              ? { diagram: { data: new Uint8Array([1, 2]).buffer, mimeType: 'image/png' } }
              : {})
          }
        )
        await turns()
        if (mode === 'paint-timeout') {
          assert.equal(timers.length, 1)
          timers[0].fn()
        }
      }
      const result = await promise
      api.destroyShareCaptureWindow()
      assert.equal(paint, undefined)
      assert(windows.every((w) => w.destroyed))
      rows.push({ mode, result, trace, invalidations })
    }
    return rows
  },
  'C/stitch-validation-exact-bitmap-order'(mutant) {
    const api = loader({ electron: {} }, mutant)(`${lib}share-capture-window.ts`),
      rows = []
    for (const mode of [
      'one',
      'missing-png',
      'two',
      'missing-create',
      'empty-strip',
      'width-mismatch',
      'empty-output',
      'missing-output-png'
    ]) {
      const trace = [],
        strip = (width, height, byte) => ({
          isEmpty: () => false,
          getSize: () => ({ width, height }),
          toBitmap: () =>
            mode === 'empty-strip' ? undefined : Buffer.alloc(width * height * 4, byte),
          ...(mode === 'missing-png' ? {} : { toPNG: () => Buffer.from([byte]) })
        }),
        strips =
          mode === 'one' || mode === 'missing-png'
            ? [strip(2, 1, 1)]
            : [strip(2, 1, 1), strip(mode === 'width-mismatch' ? 1 : 2, 2, 2)]
      try {
        rows.push({
          mode,
          value: api.stitchShareCaptureStrips(
            strips,
            mode === 'missing-create'
              ? {}
              : {
                  createFromBitmap: (bytes, size) => {
                    trace.push(['bitmap', bytes, size])
                    return {
                      isEmpty: () => mode === 'empty-output',
                      ...(mode === 'missing-output-png' ? {} : { toPNG: () => bytes })
                    }
                  }
                }
          ),
          trace
        })
      } catch (error) {
        recordConsumerError(error)
        rows.push({ mode, error: error.message, trace })
      }
    }
    return {
      rows,
      edges: [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1, 2, 3].map((scale) => [
        scale,
        api.shareCaptureMaxCssEdge(scale)
      ])
    }
  }
}
export const captureMutations = [
  mutation(
    'C/capture-timeouts-layout-paint-capacity-errors',
    `${lib}share-capture-window.ts`,
    "throw new Error('Share card capture rect is empty')",
    "throw new Error('different empty rectangle')",
    'change native capture error'
  ),
  mutation(
    'C/stitch-validation-exact-bitmap-order',
    `${lib}share-capture-window.ts`,
    'for (const size of sizes) {',
    'for (const size of [...sizes].reverse()) {',
    'reverse raster strips'
  )
]
