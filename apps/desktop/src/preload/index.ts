import { setupRenderer } from '@better-auth/electron/preload'
import { electronAPI } from '@electron-toolkit/preload'
import { logger } from '@vidbee/logger/legacy/client'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createIpcProxy } from 'electron-ipc-decorator/client'
import type { IpcServices } from '../main/ipc'
import type {} from '../renderer/src/transport/DesktopRpcBridge'
import { clearVoiceChannel } from '../shared/ClearVoice.model'
import { DesktopLogChannel } from '../shared/logging/DesktopLog.model'
import { makePreloadBridge } from './DesktopRpcBridge.driver'
import { createPreloadLogger } from './logging/PreloadLogger.entry'

/** Effect logging runner for preload-owned work. */
export const preloadLogging = createPreloadLogger((entry) =>
  ipcRenderer.send(DesktopLogChannel, entry)
)

// Create type-safe IPC proxy using electron-ipc-decorator
const ipcServices = createIpcProxy<IpcServices>(ipcRenderer)

setupRenderer({ channelPrefix: 'vidbee-auth' })

// A port cannot go through the context bridge. The page sends its own as a message to itself.
window.addEventListener('message', ({ data, ports, source }) => {
  if (source === window && data === clearVoiceChannel) {
    ipcRenderer.postMessage(clearVoiceChannel, null, [...ports])
  }
})

// Custom APIs for renderer
const api = {
  // IPC Services (type-safe, using decorators)
  ...ipcServices,

  // Event listening API
  on: (channel: string, callback: (...args: unknown[]) => void) => {
    const subscription = (_event: Electron.IpcRendererEvent, ...args: unknown[]) =>
      callback(...args)
    ipcRenderer.on(channel, subscription)
    return subscription
  },
  removeListener: (channel: string, callback: (...args: unknown[]) => void) => {
    ipcRenderer.removeListener(channel, callback)
  },
  // Send message to main process
  send: (channel: string, ...args: unknown[]) => {
    ipcRenderer.send(channel, ...args)
  },
  /**
   * Resolve a dropped or pasted File to a local filesystem path.
   */
  getPathForFile: (file: File): string | null => {
    try {
      const filePath = webUtils.getPathForFile(file)
      return filePath?.trim() ? filePath : null
    } catch {
      return null
    }
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('vidbeeRpc', makePreloadBridge(ipcRenderer))
  } catch (error) {
    logger.error('Failed to expose APIs in context bridge:', error)
  }
} else {
  // @ts-expect-error (define in dts)
  window.electron = electronAPI
  // @ts-expect-error (define in dts)
  window.api = api
  Object.defineProperty(window, 'vidbeeRpc', {
    value: makePreloadBridge(ipcRenderer),
    configurable: true
  })
}
