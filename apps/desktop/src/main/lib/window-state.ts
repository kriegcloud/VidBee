import { app, type BrowserWindow } from 'electron'
import type ElectronStore from 'electron-store'
import { electronLog as log } from '../logging/ElectronLog.driver'

const ElectronStoreModule = require('electron-store')
const Store: typeof ElectronStore = ElectronStoreModule.default || ElectronStoreModule

interface WindowState {
  width: number
  height: number
  maximized: boolean
}

/** The main window owns the top level, as in profiles from before the video windows. */
interface StoredWindowStates extends WindowState {
  video?: WindowState
}

const DEFAULT_WINDOW_STATE: WindowState = { width: 1200, height: 800, maximized: false }
let store: ElectronStore<StoredWindowStates> | undefined

/** Return the window-state store in the active desktop profile. */
const getWindowStateStore = (): ElectronStore<StoredWindowStates> => {
  store ??= new Store<StoredWindowStates>({
    cwd: app.getPath('userData'),
    name: 'window-state',
    defaults: DEFAULT_WINDOW_STATE
  })
  return store
}

/** Load normal dimensions and maximized state, including legacy size-only profiles. */
const loadWindowState = (
  owner: 'main window' | 'video window',
  select: (stored: StoredWindowStates) => WindowState
): WindowState => {
  try {
    const { width, height, maximized } = select(getWindowStateStore().store)
    if (Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0) {
      return { width, height, maximized: maximized === true }
    }
  } catch (error) {
    log.warn(`Failed to load ${owner} state:`, error)
  }
  return { ...DEFAULT_WINDOW_STATE }
}

export const getMainWindowState = (): WindowState =>
  loadWindowState('main window', (stored) => stored)

/** Video windows share one state. The window that closes last decides how the next one looks. */
export const getVideoWindowState = (): WindowState =>
  loadWindowState('video window', (stored) => stored.video ?? DEFAULT_WINDOW_STATE)

/** Restore on first show and cache window state for closing or direct destruction. */
const rememberWindowState = (
  owner: 'main window' | 'video window',
  window: BrowserWindow,
  initiallyMaximized: boolean,
  save: (state: WindowState) => Partial<StoredWindowStates>
): void => {
  let { width, height } = window.getNormalBounds()
  let maximized = initiallyMaximized
  let pendingMaximize = initiallyMaximized

  /** Keep normal dimensions and preserve zoom while minimized, fullscreen or awaiting first show. */
  const updateState = (): void => {
    const bounds = window.getNormalBounds()
    width = bounds.width
    height = bounds.height
    if (!(pendingMaximize || window.isMinimized() || window.isFullScreen())) {
      maximized = window.isMaximized()
    }
  }

  // Electron's maximize() shows hidden windows, so wait for an intentional first show.
  window.once('show', () => {
    if (pendingMaximize) {
      pendingMaximize = false
      window.maximize()
    }
  })
  window.on('resize', updateState)
  window.on('maximize', updateState)
  window.on('unmaximize', updateState)
  window.on('close', updateState)
  window.once('closed', () => {
    try {
      getWindowStateStore().set(save({ width, height, maximized }))
    } catch (error) {
      log.warn(`Failed to save ${owner} state:`, error)
    }
  })
}

export const rememberMainWindowState = (
  window: BrowserWindow,
  initiallyMaximized: boolean
): void => {
  rememberWindowState('main window', window, initiallyMaximized, (state) => state)
}

export const rememberVideoWindowState = (
  window: BrowserWindow,
  initiallyMaximized: boolean
): void => {
  rememberWindowState('video window', window, initiallyMaximized, (video) => ({ video }))
}
