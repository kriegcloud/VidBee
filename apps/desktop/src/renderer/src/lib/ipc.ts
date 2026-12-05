/**
 * IPC Services for Renderer Process
 *
 * This file provides a convenient way to access IPC services in the renderer process.
 * All services are type-safe and automatically generated from the main process.
 *
 * Usage:
 * import { ipcServices, ipcEvents } from '@renderer/lib/ipc'
 *
 * const version = await ipcServices.app.getAppVersion()
 * const info = await ipcServices.app.getAppInfo()
 * await ipcServices.app.switchAppLocale('zh-CN')
 *
 * // Event listening
 * const unsubscribe = ipcEvents.on('download:started', (id: string) => {
 *   logger.info('Download started:', id)
 * })
 * ipcEvents.removeListener('download:started', unsubscribe)
 */

import type { IpcServices } from '@shared/types/ipc'

import { createIpcProxy } from 'electron-ipc-decorator/client'
import type { makeVisibleRendererBinding } from '../legacy/RendererBinding.entry'
import type { makeTranscriptBinding } from '../runtime/TranscriptBinding.entry'

type VisibleBinding = Awaited<ReturnType<typeof makeVisibleRendererBinding>>
type VisibleSuppliers = ReturnType<VisibleBinding['makeSuppliers']>
type CapabilityGroups = Pick<
  IpcServices,
  'download' | 'history' | 'fs' | 'thumbnail' | 'player' | 'browserCookies'
>

// The installed decorator client only calls invoke. The toolkit preload exposes
// this port without exposing an Electron EventEmitter to the page.
declare module 'electron-ipc-decorator/client' {
  function createIpcProxy<Services extends Record<string, unknown>>(
    ipc:
      | {
          invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
        }
      | null
      | undefined
  ): Services | null
}

const nativeIpcRenderer = globalThis.window.electron.ipcRenderer
type LegacyServices = Omit<IpcServices, 'transcript'> & {
  transcript: {
    importLocal: (input: {
      paths: readonly string[]
    }) => ReturnType<IpcServices['transcript']['importLocal']>
  }
}

const rawServices = createIpcProxy<LegacyServices>(nativeIpcRenderer)
const captured = rawServices && {
  ports: {
    openExternal: rawServices.fs.openExternal,
    inspectCookieHealth: rawServices.browserCookies.inspectCookieHealth,
    hiddenThumbnail: rawServices.thumbnail.getThumbnailPath,
    importLocal: rawServices.transcript.importLocal,
    loadHistory: rawServices.history.getHistory
  },
  download: {
    downloadFanslyProfile: rawServices.download.downloadFanslyProfile,
    getVideoInfo: rawServices.download.getVideoInfo,
    getVideoInfoWithCommand: rawServices.download.getVideoInfoWithCommand,
    getActiveDownloads: rawServices.download.getActiveDownloads
  },
  history: {
    getHistory: rawServices.history.getHistory,
    getHistoryById: rawServices.history.getHistoryById
  }
}

const requireLegacyIpc = () => {
  if (!captured) {
    throw new Error('Renderer IPC bridge is unavailable')
  }
  return captured
}

/** Positional legacy methods captured directly from the decorator proxy. */
export const visibleLegacyPorts = () => requireLegacyIpc().ports

type Invocation = (...args: never[]) => Promise<unknown>
type TranscriptRoutes = NonNullable<Awaited<ReturnType<typeof makeTranscriptBinding>>>
let visible:
  | {
      invocations: Readonly<Record<string, Invocation>>
      events: VisibleBinding['events']
      transcript?: TranscriptRoutes
    }
  | undefined

/** Publish all visible capability groups and event routes for this document together. */
export const publishVisibleIpc = (
  facade: VisibleSuppliers['facade'],
  events: VisibleBinding['events'],
  beforeActiveSnapshot?: () => Promise<unknown>,
  transcript?: TranscriptRoutes
): (() => void) => {
  const { ports, download, history } = requireLegacyIpc()
  const groups = {
    download: {
      ...facade.download,
      ...download,
      getActiveDownloads: beforeActiveSnapshot
        ? () => beforeActiveSnapshot().then(() => download.getActiveDownloads())
        : download.getActiveDownloads
    },
    history: { ...facade.history, ...history },
    fs: { ...facade.fs, openExternal: ports.openExternal },
    browserCookies: {
      ...facade.browserCookies,
      inspectCookieHealth: ports.inspectCookieHealth
    },
    player: facade.player,
    thumbnail: facade.thumbnail
  } satisfies CapabilityGroups
  const invocations = Object.fromEntries(
    Object.entries(groups).flatMap(([group, methods]) =>
      Object.entries<Invocation>(methods).map(([method, invoke]) => [`${group}.${method}`, invoke])
    )
  )
  const selection = {
    invocations: { ...invocations, ...transcript?.invocations },
    events,
    transcript
  }
  visible = selection
  return () => {
    if (visible === selection) {
      visible = undefined
    }
  }
}

// The decorator reads only invoke from this bridge. The unwrapped bridge remains
// the receiver of every fallback and of the raw positional methods above.
const selectVisibleInvoker = (ipc: NonNullable<typeof nativeIpcRenderer>) => ({
  ...ipc,
  invoke: (channel: string, ...args: unknown[]) => {
    const invocations = visible?.invocations
    if (invocations && Object.hasOwn(invocations, channel)) {
      return Reflect.apply(invocations[channel], undefined, args)
    }
    return ipc.invoke(channel, ...args)
  }
})

// The module gives the decorator its selected invocation view. Legacy event
// methods still read the live preload API from the renderer window.
const window = {
  electron: { ipcRenderer: nativeIpcRenderer && selectVisibleInvoker(nativeIpcRenderer) },
  get api() {
    return globalThis.window.api
  }
}

// ipcRenderer should be exposed through electron's context bridge
// Create type-safe IPC proxy for renderer process
export const ipcServices = createIpcProxy<IpcServices>(
  window.electron.ipcRenderer as unknown as Electron.IpcRenderer
) as NonNullable<ReturnType<typeof createIpcProxy<IpcServices>>>

// Export event listening utilities
export const ipcEvents = {
  on: (channel: string, callback: (...args: unknown[]) => void) => {
    const listeners = visible?.transcript?.events(channel) ?? visible?.events(channel)
    if (listeners) {
      return listeners.on(channel, callback)
    }
    return window.api.on(channel, callback)
  },
  removeListener: (channel: string, callback: (...args: unknown[]) => void) => {
    const listeners = visible?.transcript?.events(channel) ?? visible?.events(channel)
    if (listeners) {
      listeners.removeListener(channel, callback)
      return
    }
    window.api.removeListener(channel, callback)
  },
  send: (channel: string, ...args: unknown[]) => {
    window.api.send(channel, ...args)
  },
  /**
   * Resolve a dropped or pasted File to a local filesystem path.
   */
  getPathForFile: (file: File): string | null => window.api.getPathForFile?.(file) ?? null
}

// Export types for use in other files
export type { IpcServices }
