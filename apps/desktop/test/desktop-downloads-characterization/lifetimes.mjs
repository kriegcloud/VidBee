import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { recordRejectionError, rememberOriginalError } from './fix1-errors.mjs'
import { sourceLoader } from './fix2-source-loader.mjs'

const turns = async () => {
  for (let i = 0; i < 32; i++) {
    await Promise.resolve()
  }
}
const deferred = () => {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const loadWith = (overrides, mutation) =>
  sourceLoader({
    ...overrides,
    $transform: (s, f) => (f === mutation?.file ? mutation.apply(s) : s)
  })
export const lifetimeCases = {
  async 'C-capture/Mermaid-abort-chain'(mutation) {
    const trace = [],
      windows = []
    let receive
    class Window extends EventEmitter {
      destroyed = false
      webContents = {
        isDestroyed: () => false,
        setBackgroundThrottling: () => {},
        send: (channel, message) => {
          this.message = message
          trace.push(['send', windows.indexOf(this), channel, message])
        }
      }
      constructor(options) {
        super()
        windows.push(this)
        trace.push(['window', options])
      }
      loadURL = async () =>
        receive({ sender: this.webContents }, { requestId: 0, width: 0, height: 0 })
      isDestroyed = () => this.destroyed
      destroy = () => {
        this.destroyed = true
        trace.push(['destroy', windows.indexOf(this)])
        this.emit('closed')
      }
    }
    const deps = {
      BrowserWindow: Window,
      ipcMain: {
        on: (channel, fn) => {
          trace.push(['listen', channel])
          receive = fn
        }
      },
      nativeImage: {},
      clipboard: {}
    }
    const load = loadWith(
      {
        electron: deps,
        '../utils/logger': { scopedLoggers: { window: { warn() {} } } },
        './share-image-split': {},
        '../legacy/foundation-windows': { registerFoundationWindow: () => {} },
        '../../renderer/src/transport/DocumentDelivery.errors': {}
      },
      mutation
    )
    const host = load('apps/desktop/src/main/lib/share-capture-window.ts').createShareCaptureHost(
      deps
    )
    const outcome = (p) =>
      p.then(
        (value) => ({ value }),
        (error) => {
          recordRejectionError(error)
          return { error: { name: error.name, message: error.message } }
        }
      )
    const pre = new AbortController()
    pre.abort(rememberOriginalError(new Error('pre-aborted')))
    const first = await outcome(
      host.exportMermaidDiagram({ source: 'first', format: 'svg', theme: 'dark' }, pre.signal)
    )
    trace.push(['after-pre', windows.length])
    const active = new AbortController(),
      second = outcome(
        host.exportMermaidDiagram({ source: 'second', format: 'png', theme: 'dark' }, active.signal)
      )
    await turns()
    active.abort()
    const secondResult = await second
    const later = outcome(
      host.exportMermaidDiagram(
        { source: 'third', format: 'svg', theme: 'light' },
        new AbortController().signal
      )
    )
    await turns()
    const window = windows.at(-1)
    assert(window.message)
    receive(
      { sender: {} },
      {
        requestId: window.message.requestId,
        diagram: { data: new Uint8Array([9]), width: 1, height: 1 }
      }
    )
    trace.push(['foreign-ready-ignored'])
    receive(
      { sender: window.webContents },
      {
        requestId: window.message.requestId,
        diagram: { data: new Uint8Array([1, 2]), width: 2, height: 1 }
      }
    )
    return { first, second: secondResult, later: await later, trace }
  },
  async 'C-renderer/hydration-overlap'(mutation) {
    const trace = [],
      subscriptions = {},
      cleanups = [],
      requests = [],
      values = { auto: false, settings: { browserForCookies: 'none', cookiesPath: '' } },
      records = { has: () => false }
    const symbols = {
      addDownloadAtom: 'add',
      addHistoryRecordAtom: 'history',
      downloadRecordsAtom: 'records',
      removeDownloadAtom: 'remove',
      removeHistoryRecordAtom: 'removeHistory',
      updateDownloadAtom: 'update'
    }
    const store = {
      get: (key) =>
        key === 'records' ? records : key === 'patches' ? { get: () => undefined } : values[key],
      set: (key, value) => {
        values[key] = value
        trace.push(['store', key, value])
      }
    }
    const load = loadWith(
      {
        jotai: {
          useSetAtom: (key) => (value) => trace.push([key, value]),
          useStore: () => store,
          useAtomValue: () => false
        },
        react: {
          useCallback: (fn) => fn,
          useEffect: (fn) => {
            const cleanup = fn()
            if (cleanup) {
              cleanups.push(cleanup)
            }
          }
        },
        'react-i18next': { useTranslation: () => ({ t: (key) => key }) },
        sonner: { toast: { error: (...a) => trace.push(['toast', ...a]) } },
        '@vidbee/downloader-core/cookie-setup': {
          getCookieSetupFailureKind: () => null,
          hasConfiguredCookieSettings: () => false
        },
        '../lib/download-error-guidance': {
          getDownloadErrorGuidance: () => 'notifications.downloadFailed'
        },
        '../lib/logger': { logger: { error: (...a) => trace.push(['error', ...a]) } },
        '../store/downloads': symbols,
        '../store/settings': {
          enableDownloadNotificationsAtom: 'notifications',
          settingsAtom: 'settings'
        },
        '../store/download-live-patch': { downloadLivePatchesAtom: 'patches' },
        '../store/cookie-setup': {
          cookieSetupAutoPromptedAtom: 'auto',
          cookieSetupRequestAtom: 'cookie'
        },
        '../lib/ipc': {
          ipcServices: {
            download: { getActiveDownloads: async () => [] },
            history: {
              getHistoryById: (id) => {
                const d = deferred()
                requests.push(d)
                trace.push(['read', id, requests.length])
                return d.promise
              }
            }
          },
          ipcEvents: {
            on: (channel, fn) => {
              subscriptions[channel] = fn
              return fn
            },
            removeListener: (channel, fn) => {
              trace.push(['unsubscribe', channel, subscriptions[channel] === fn])
              delete subscriptions[channel]
            }
          }
        }
      },
      mutation
    )
    function HookProbe() {
      load('apps/desktop/src/renderer/src/hooks/use-download-events.ts').useDownloadEvents()
    }
    HookProbe()
    subscriptions['download:updated']({ id: 'a', updates: { status: 'completed', own: undefined } })
    subscriptions['download:updated']({
      id: 'a',
      updates: { status: 'completed', title: 'second' }
    })
    trace.push(['prefix-complete', requests.length])
    assert.equal(
      requests.length,
      2,
      'Both terminal handler prefixes must launch independent history reads'
    )
    requests[1].resolve({ id: 'a', status: 'completed', title: 'B' })
    await turns()
    requests[0].resolve({ id: 'a', status: 'completed', title: 'A' })
    await turns()
    subscriptions['download:progress']({
      id: 'a',
      progress: { percent: Number.NaN, currentSpeed: null }
    })
    for (const cleanup of cleanups) {
      cleanup()
    }
    return trace
  }
}
