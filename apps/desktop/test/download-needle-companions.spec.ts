import { strict as assert } from 'node:assert/strict'
import { it } from '@effect/vitest'
import {
  getCookieSetupFailureKind,
  hasConfiguredCookieSettings
} from '@vidbee/downloader-core/cookie-setup'
import * as Effect from 'effect/Effect'
import { Window } from 'happy-dom'
import { createStore, Provider } from 'jotai'
import { act, createElement, StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { appendCappedLog } from '../src/compatibility/shared/live-log'
import { buildFilePathCandidates } from '../src/compatibility/shared/utils/download-file'
import * as legacyFormats from '../src/renderer/src/components/download/format-presentation'
import * as strictFormats from '../src/renderer/src/components/download/format-presentation.strict'
import type { DownloadEventPorts } from '../src/renderer/src/hooks/use-download-events.strict'
import { useDownloadEvents as useStrictEvents } from '../src/renderer/src/hooks/use-download-events.strict'
import { useDownloadSelection as useLegacySelection } from '../src/renderer/src/hooks/use-download-selection'
import { useDownloadSelection as useStrictSelection } from '../src/renderer/src/hooks/use-download-selection.strict'
import { useExtensionCookieConnection as useStrictConnection } from '../src/renderer/src/hooks/use-extension-cookie-connection.strict'
import { getDownloadErrorGuidance } from '../src/renderer/src/lib/download-error-guidance'
import {
  cookieSetupAutoPromptedAtom,
  cookieSetupRequestAtom
} from '../src/renderer/src/store/cookie-setup'
import { downloadLivePatchesAtom } from '../src/renderer/src/store/download-live-patch'
import {
  addDownloadAtom,
  addHistoryRecordAtom,
  downloadRecordsAtom,
  removeDownloadAtom,
  removeHistoryRecordAtom,
  updateDownloadAtom
} from '../src/renderer/src/store/downloads'

const dom = new Window()
const ipcRenderer: { invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown> } =
  {
    invoke: async () => undefined
  }
const api: {
  on: (channel: string, callback: (payload: unknown) => void) => unknown
  removeListener: (channel: string, callback: unknown) => void
  send: () => void
  getPathForFile: () => null
} = {
  on: () => undefined,
  removeListener: () => {},
  send: () => {},
  getPathForFile: () => null
}
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  HTMLElement: dom.HTMLElement,
  Node: dom.Node,
  navigator: dom.navigator,
  IS_REACT_ACT_ENVIRONMENT: true
})
Object.assign(dom, { electron: { ipcRenderer }, api })

const format = (fields: {
  format_id: string
  ext: string
  vcodec?: string
  acodec?: string
  video_ext?: string
}) => fields

it.effect('format presentation matches the legacy picker', () =>
  Effect.sync(() => {
    const formats = [
      format({ format_id: '18', ext: 'mp4', vcodec: 'avc1', video_ext: 'mp4' }),
      format({ format_id: '140', ext: 'm4a', acodec: 'mp4a', vcodec: 'none', video_ext: 'none' }),
      format({ format_id: '299', ext: 'mp4', vcodec: 'none' })
    ]
    assert.deepEqual(
      strictFormats.filterFormatsByType(formats, 'video'),
      legacyFormats.filterFormatsByType(formats, 'video')
    )
    assert.deepEqual(
      strictFormats.filterFormatsByType(formats, 'audio'),
      legacyFormats.filterFormatsByType(formats, 'audio')
    )
    assert.deepEqual(
      strictFormats.getDisplayFormats({ formats, type: 'video' }),
      legacyFormats.getDisplayFormats({ formats, type: 'video' })
    )
    assert.deepEqual(
      strictFormats.getDisplayFormats({ formats, type: 'audio', codec: 'auto' }),
      legacyFormats.getDisplayFormats({ formats, type: 'audio', codec: 'auto' })
    )
  })
)

const selectionScript = async (useSelection: typeof useLegacySelection) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  let current: ReturnType<typeof useSelection> | undefined
  const seen: string[] = []
  const Probe = ({ ordered, range }: { ordered: string[]; range: string[] }) => {
    const value = useSelection(ordered, range)
    current = value
    useEffect(() => {
      seen.push(
        value.selectedIds instanceof Set
          ? [...value.selectedIds].join(',')
          : value.selectedIds.join(',')
      )
    })
    return null
  }
  const render = async (ordered: string[], range: string[]) => {
    await act(async () => {
      root.render(createElement(StrictMode, null, createElement(Probe, { ordered, range })))
    })
  }
  await render(['a', 'b', 'c'], ['a', 'b', 'c'])
  await act(async () => {
    current?.selectItem('b')
  })
  await act(async () => {
    current?.selectItem('c', { range: true })
  })
  await act(async () => {
    current?.selectIds(['a'])
  })
  await act(async () => {
    current?.toggleSelectAll()
  })
  await render(['a'], ['a'])
  const selected =
    current?.selectedIds instanceof Set
      ? [...current.selectedIds]
      : [...(current?.selectedIds ?? [])]
  const allSelected = current?.allSelected === true
  await act(async () => {
    root.unmount()
  })
  host.remove()
  return { selected, allSelected, seen }
}

it.effect('selection state matches under StrictMode', () =>
  Effect.promise(async () => {
    const legacy = await selectionScript(useLegacySelection)
    const strict = await selectionScript(useStrictSelection)
    assert.deepEqual(strict.selected, legacy.selected)
    assert.equal(strict.allSelected, legacy.allSelected)
    assert.deepEqual(strict.seen, legacy.seen)
  })
)

it.effect('extension connection polls match under StrictMode', () =>
  Effect.promise(async () => {
    const calls: string[] = []
    let next = { connected: false, sites: [] as string[], sources: [] as string[] }
    const read = async () => {
      calls.push('read')
      return next
    }
    const changes: number[] = []
    const legacyMod = await import('../src/renderer/src/hooks/use-extension-cookie-connection')
    const run = async (kind: 'legacy' | 'strict') => {
      calls.length = 0
      changes.length = 0
      next = { connected: false, sites: [], sources: [] }
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      let shown = ''
      const LegacyProbe = () => {
        const value = legacyMod.useExtensionCookieConnection(() => {
          changes.push(1)
        })
        shown = `${value.connected}:${value.sites.join(',')}`
        return null
      }
      const StrictProbe = () => {
        const value = useStrictConnection(
          read,
          () => {},
          () => {
            changes.push(1)
          }
        )
        shown = `${value.connected}:${value.sites.join(',')}`
        return null
      }
      ipcRenderer.invoke = async (channel: string) => {
        calls.push(channel)
        if (channel === 'browserCookies.getExtensionConnection') {
          return next
        }
        return undefined
      }
      await act(async () => {
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(kind === 'legacy' ? LegacyProbe : StrictProbe)
          )
        )
      })
      next = { connected: true, sites: ['youtube.com'], sources: [] }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2100))
      })
      const snapshot = { shown, calls: [...calls], changes: changes.length }
      await act(async () => {
        root.unmount()
      })
      host.remove()
      return snapshot
    }
    const legacy = await run('legacy')
    const strict = await run('strict')
    assert.equal(strict.shown, legacy.shown)
    assert.equal(
      strict.calls.includes('read') ||
        strict.calls.includes('browserCookies.getExtensionConnection'),
      true
    )
    assert.equal(legacy.calls.includes('browserCookies.getExtensionConnection'), true)
    assert.equal(strict.changes > 0, legacy.changes > 0)
  })
)

const pack = (store: ReturnType<typeof createStore>) => ({
  records: [...store.get(downloadRecordsAtom).entries()],
  live: [...store.get(downloadLivePatchesAtom).entries()],
  request: store.get(cookieSetupRequestAtom),
  prompted: store.get(cookieSetupAutoPromptedAtom)
})

it.effect('download events match under StrictMode', () =>
  Effect.promise(async () => {
    const legacyMod = await import('../src/renderer/src/hooks/use-download-events')
    const toasts: unknown[] = []
    const errors: string[] = []
    const run = async (kind: 'legacy' | 'strict') => {
      const calls: string[] = []
      const listeners: Array<{ channel: string; callback: (payload: unknown) => void }> = []
      const store = createStore()
      const invoke = async (channel: string, ...args: readonly unknown[]) => {
        calls.push(`${channel}:${args.map((arg) => JSON.stringify(arg)).join(',')}`)
        if (channel === 'download.getActiveDownloads') {
          return []
        }
        if (channel === 'history.getHistoryById') {
          return {
            id: 'row',
            status: 'completed',
            title: 'Row',
            downloadPath: '/tmp/row.mp4',
            type: 'video',
            savedFileName: 'row.mp4'
          }
        }
        return undefined
      }
      const on = (channel: string, callback: (payload: unknown) => void) => {
        calls.push(`on:${channel}`)
        listeners.push({ channel, callback })
        return callback
      }
      const off = (channel: string, subscription: unknown) => {
        calls.push(`off:${channel}`)
        const index = listeners.findIndex((listener) => listener.callback === subscription)
        if (index >= 0) {
          listeners.splice(index, 1)
        }
      }
      ipcRenderer.invoke = invoke
      api.on = on
      api.removeListener = off
      const ports: DownloadEventPorts = {
        notificationsEnabled: false,
        translate: (key) => key,
        toastError: (message, action) => {
          toasts.push([message, action?.label])
        },
        logError: (message) => {
          errors.push(message)
        },
        appendLog: (current, chunk) => appendCappedLog(current, chunk),
        cookieFailureKind: (error) => getCookieSetupFailureKind(error),
        guidance: (error) => getDownloadErrorGuidance(error),
        hasConfiguredCookies: (browser, path) => hasConfiguredCookieSettings(browser, path),
        filePaths: (downloadPath, title, extension, savedFileName, filePath) =>
          buildFilePathCandidates(downloadPath, title, extension, savedFileName, filePath),
        invoke,
        on,
        off,
        updateDownload: (update) => {
          store.set(updateDownloadAtom, update)
        },
        addDownload: (item) => {
          store.set(addDownloadAtom, item)
        },
        addHistory: (item) => {
          store.set(addHistoryRecordAtom, item)
        },
        removeDownload: (id) => {
          store.set(removeDownloadAtom, id)
        },
        removeHistory: (id) => {
          store.set(removeHistoryRecordAtom, id)
        },
        liveLog: (id) => store.get(downloadLivePatchesAtom).get(id)?.ytDlpLog ?? '',
        hasActive: (id) => store.get(downloadRecordsAtom).has(`active:${id}`),
        now: () => Date.now(),
        readSettings: () => ({ browserForCookies: undefined, cookiesPath: undefined }),
        readAutoPrompted: () => store.get(cookieSetupAutoPromptedAtom),
        writeAutoPrompted: (value) => {
          store.set(cookieSetupAutoPromptedAtom, value)
        },
        writeCookieRequest: (request) => {
          store.set(cookieSetupRequestAtom, request)
        }
      }
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      const LegacyProbe = () => {
        legacyMod.useDownloadEvents()
        return null
      }
      const StrictProbe = () => {
        useStrictEvents(ports)
        return null
      }
      await act(async () => {
        root.render(
          createElement(
            Provider,
            { store },
            createElement(
              StrictMode,
              null,
              createElement(kind === 'strict' ? StrictProbe : LegacyProbe)
            )
          )
        )
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      const emit = async (channel: string, payload: unknown) => {
        await act(async () => {
          for (const listener of [...listeners]) {
            if (listener.channel === channel) {
              listener.callback(payload)
            }
          }
        })
      }
      await emit('download:queued', {
        id: 'row',
        url: 'https://example.test/row',
        title: 'Row',
        type: 'video',
        status: 'pending',
        createdAt: 1
      })
      await emit('download:progress', { id: 'row', progress: { percent: 10, currentSpeed: '' } })
      await emit('download:log', { id: 'row', chunk: 'line' })
      await emit('download:error', { id: 'row', error: 'login required' })
      const state = pack(store)
      const subscribed = calls.filter((call) => call.startsWith('on:')).length
      await act(async () => {
        root.unmount()
      })
      host.remove()
      return {
        state,
        subscribed,
        removed: calls.filter((call) => call.startsWith('off:')).length,
        calls
      }
    }
    const now = Date.now
    Date.now = () => 100
    try {
      const legacy = await run('legacy')
      const strict = await run('strict')
      assert.deepEqual(strict.state, legacy.state)
      assert.equal(strict.subscribed, legacy.subscribed)
      assert.equal(strict.removed, legacy.removed)
      assert.equal(strict.removed, strict.subscribed)
    } finally {
      Date.now = now
    }
  })
)
