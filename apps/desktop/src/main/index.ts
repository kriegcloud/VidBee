import { existsSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import {
  APP_PROTOCOL,
  APP_PROTOCOL_SCHEME,
  WINDOW_MAXIMIZED_CHANNEL,
  WINDOW_UNMAXIMIZED_CHANNEL
} from '@shared/constants'
import type { YtDlpKernelStatus } from '@shared/types'
import { isPlaylistLikeUrl } from '@vidbee/ui/lib/url-kind'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  ipcMain,
  nativeTheme,
  protocol
} from 'electron'
import appIcon from '../../build/icon.png?asset'
import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '../shared/utils/format-preferences'
import { showTranscriptChannel, type VideoWindowOpen } from '../shared/VideoWindow.model'
import { configureLogger } from './config/logger-config'
import { services } from './ipc'
import { downloadGroupHandlers } from './ipc/DownloadGroupsRpc.layer'
import { localVideosHandlers } from './ipc/LocalVideosRpc.layer'
import { partyHandlers } from './ipc/PartyRpc.layer'
import { startFoundationTransport } from './legacy/foundation-boot'
import { publishFoundationKernel } from './legacy/foundation-events'
import { registerFoundationWindow } from './legacy/foundation-windows'
import { registerAgentArtifactProtocol } from './lib/agent-artifacts'
import { subscribeAgentEvents } from './lib/agent-events'
import { aiStore } from './lib/ai-store'
import { isAppQuitPrepared, isAppQuitting, prepareAppQuit } from './lib/app-quit'
import {
  AUTH_PROTOCOL,
  handleDesktopAuthCallback,
  isDesktopAuthCallback,
  registerDesktopAuthProtocol,
  setupDesktopAuth
} from './lib/auth-client'
import { fanoutDownloadDeeplink } from './lib/DesktopDeepLinkFanout'
import { downloadEngine } from './lib/download-facade'
import { announceGroupPause } from './lib/download-pause-alert'
import { removeLiveCookieFiles, removeOldTempFiles } from './lib/extension-cookies'
import { ffmpegManager } from './lib/ffmpeg-manager'
import {
  createKeyedCoalescer,
  LOG_IPC_INTERVAL_MS,
  PROGRESS_IPC_INTERVAL_MS
} from './lib/ipc-coalescer'
import {
  type AfterVideos,
  afterLastVideoWindow,
  type LaunchPathKind,
  type LaunchTargets,
  launchTargets,
  launchWindows
} from './lib/LaunchTargets.model'
import { startClearVoice } from './lib/legacy/ClearVoice.driver'
import { recordDesktopEvent, startDesktopEventLog } from './lib/legacy/DesktopEventLog.entry'
import { publishDownloadDeeplink } from './lib/legacy/DownloadsDeeplink.entry'
import { resumeFailedGroups, startFailurePause } from './lib/legacy/FailurePause.driver'
import {
  captureVideo,
  followLocalTranscript,
  saveLocalTranscript
} from './lib/legacy/LocalTranscript.driver'
import { addVideoToLibrary, importableFiles, localVideos } from './lib/legacy/LocalVideos.driver'
import { onlyFansRecovery } from './lib/legacy/OnlyFansRecovery.entry'
import { makePartyDesktop } from './lib/legacy/PartyDesktop.driver'
import * as subscriptionApp from './lib/legacy/SubscriptionOwner.entry'
import * as transcriptApp from './lib/legacy/TranscriptOwner.entry'
import { startVideoWindows } from './lib/legacy/VideoWindows.driver'
import { partyQueueReady, startPartyHost, stopPartyHost } from './lib/parties/PartyHost.entry'
import { stopPlayerHost, trimPlayerPreviews } from './lib/player-host'
import {
  installPrivilegedSchemeCollector,
  TRUSTWORTHY_CUSTOM_ORIGINS
} from './lib/privileged-schemes'
import { getDesktopTaskQueueRef, peekDesktopTaskQueueRef } from './lib/queue-ref'
import { countInProgressTasks } from './lib/quit-confirmation'
import { deferAppQuitIfNeeded } from './lib/quit-confirmation-host'
import { createRendererConsoleLogGate } from './lib/renderer-console-log'
import { retryOptions } from './lib/retry-options'
import { destroyShareCaptureWindow, isAppWindow } from './lib/share-capture-window'
import { startAgainOptions, withFullPaths } from './lib/start-again'
import { initializeOptionalTool } from './lib/startup-dependencies'
import * as subscriptionHost from './lib/subscriptions-host'
import { getDesktopTaskQueue, startDesktopTaskQueue } from './lib/task-queue-host'
import { runDesktopTaskQueueMigration } from './lib/task-queue-migrate'
import {
  importLocalMediaForTranscription,
  startAutoTranscription,
  startIdleMinimalModelFill,
  subscribeTranscriptBroadcasts
} from './lib/transcript-host'
import { startVideoLibraryFiles } from './lib/video-library-host'
import { openWindowLink } from './lib/window-links'
import { getMainWindowState, rememberMainWindowState } from './lib/window-state'
import { initializeYtDlpKernelService, stopYtDlpKernelService } from './lib/ytdlp-kernel-host'
import { startExtensionApiServer, stopExtensionApiServer } from './local-api'
import { electronLog as log } from './logging/ElectronLog.driver'
import { isPortableMode } from './portable'
import './settings'
import { settingsManager } from './settings.compatibility'
import { createTray, destroyTray } from './tray'
import { applyAutoLaunchSetting } from './utils/auto-launch'
import { applyDockVisibility } from './utils/dock'

// NEX-131 §5.4: tray-only mode. Set when launched via the CLI / autostart so
// the main window stays hidden until the user clicks the tray icon.
// Keep the existing profile when changing the public application name.
app.setPath('userData', app.getPath('userData'))
app.setName('VidBeep')

const isBackgroundLaunch = (argv: string[]): boolean =>
  argv.some((arg) => arg === '--background' || arg === '--from-cli')

const BACKGROUND_MODE = isBackgroundLaunch(process.argv)
const LATE_CLEANUP_MS = 60_000
const KERNEL_PREPARATION_PREVIEW =
  !app.isPackaged && process.argv.includes('--kernel-preparation-preview')

// Initialize electron-log for main process
log.initialize()

// Configure logger settings
configureLogger()

process.on('uncaughtException', (error) => {
  log.error('Main process uncaught exception:', error)
})

process.on('unhandledRejection', (reason) => {
  log.error('Main process unhandled rejection:', reason)
})

if (process.platform === 'linux') {
  // Force fallback to native GTK/KDE file dialogs when desktop portal is too old.
  // This avoids folder selection issues on older Linux distributions.
  app.commandLine.appendSwitch('xdg-portal-required-version', '4')
}

if (process.platform === 'win32') {
  // Keep GPU compositing enabled while avoiding driver crashes during local video decoding.
  app.commandLine.appendSwitch('disable-accelerated-video-decode')
}

if (!app.isPackaged && process.env.VIDBEE_E2E !== '1') {
  app.commandLine.appendSwitch('remote-debugging-port', '9229')
}

if (!app.isPackaged) {
  app.commandLine.appendSwitch(
    'unsafely-treat-insecure-origin-as-secure',
    TRUSTWORTHY_CUSTOM_ORIGINS.join(',')
  )
}

const RENDERER_DIST_PATH = join(import.meta.dirname, '../renderer')
const CUSTOM_PROTOCOL_PRIVILEGES = {
  corsEnabled: true,
  secure: true,
  standard: true,
  stream: true,
  supportFetchAPI: true
} as const
const flushPrivilegedSchemes = installPrivilegedSchemeCollector()

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'agent-artifact',
    privileges: { ...CUSTOM_PROTOCOL_PRIVILEGES }
  },
  {
    scheme: APP_PROTOCOL,
    privileges: { ...CUSTOM_PROTOCOL_PRIVILEGES }
  },
  {
    scheme: 'user-image',
    privileges: {
      bypassCSP: true,
      secure: true,
      standard: false,
      stream: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
let isYtdlpReady = false
let kernelBackgroundUpdatesStarted = false
interface DeepLinkData {
  url: string
  type: 'single' | 'playlist'
}
const pendingDeepLinkUrls: DeepLinkData[] = []
const pendingOneClickDownloads: DeepLinkData[] = []
const pendingMediaPaths: { path: string; video?: ReturnType<typeof captureVideo> }[] = []
const pendingVideoWindows: VideoWindowOpen[] = []
let pendingTranscriptId: string | null = null
let pendingAuthContinue = false
let pendingCreditRefresh = false
let isTransportReady = false
let isTaskQueueReady = false
let isRendererReady = false
let isRendererUnresponsive = false
let isMainWindowReadyToShow = false
let shouldKeepMainWindowHiddenAtStartup = false
/** Runs without a window on purpose, and nobody has asked for one since. */
let runsInBackground = false
let mainWindowWasShown = false
/** The queue has read the work that an earlier run has left, or it could not start. */
let isSavedWorkKnown = false
/** The last video window closed before that. */
let decidesOnceWorkIsKnown = false
let rendererRecoveryPromise: Promise<void> | null = null

/**
 * Return the renderer entry URL without preserving a crashed hash route.
 */
const rendererEntryUrl = (): string =>
  (process.env.ELECTRON_RENDERER_URL &&
    (process.env.PORTLESS_URL || process.env.ELECTRON_RENDERER_URL)) ||
  `${APP_PROTOCOL_SCHEME}renderer/index.html`

/**
 * Load a fresh renderer at the home route.
 */
const loadRendererEntry = (window: BrowserWindow): Promise<void> =>
  window.loadURL(rendererEntryUrl())

/**
 * True when a window can no longer receive renderer work.
 */
const isRendererUnavailable = (window: BrowserWindow): boolean =>
  window.isDestroyed() || window.webContents.isDestroyed() || window.webContents.isCrashed()

/**
 * Replace a failed renderer process with a fresh home route in the same native window.
 */
const recoverRendererToHome = (window: BrowserWindow, trigger: string): void => {
  if (isAppQuitting() || window.isDestroyed() || window.webContents.isDestroyed()) {
    return
  }
  if (rendererRecoveryPromise) {
    return
  }

  isRendererReady = false
  isRendererUnresponsive = false
  shouldKeepMainWindowHiddenAtStartup = !window.isVisible()
  log.warn(`Recovering renderer at home after ${trigger}`)
  rendererRecoveryPromise = loadRendererEntry(window)
    .then(() => {
      log.info(`Renderer recovered at home after ${trigger}`)
    })
    .catch((error: unknown) => {
      log.error(`Failed to recover renderer after ${trigger}:`, error)
    })
    .finally(() => {
      rendererRecoveryPromise = null
    })
}

/**
 * Return the healthy main window, if one is available.
 */
const getActiveMainWindow = (): BrowserWindow | null => {
  if (!mainWindow || isRendererUnavailable(mainWindow)) {
    return null
  }
  return mainWindow
}

setupDesktopAuth(getActiveMainWindow)
flushPrivilegedSchemes()

/** Returns true once the window has the message. */
const sendToRenderer = (channel: string, ...args: unknown[]): boolean => {
  const window = getActiveMainWindow()
  if (!window) {
    return false
  }
  try {
    window.webContents.send(channel, ...args)
    if (channel === 'account:credits-updated') {
      transcriptApp.publishTranscriptCredits(window.webContents.id)
    }
    if (channel.startsWith('download:')) {
      publishFoundationKernel(window.webContents, args[0], channel)
    }
    if (channel === 'ytdlp-kernel:status') {
      publishFoundationKernel(window.webContents, args[0])
    }
    // Admit typed snapshots after the legacy send succeeds.
    if (channel === 'subscriptions:updated' && Number.isSafeInteger(window.webContents.id)) {
      subscriptionApp.publishDesktopSubscriptionSnapshot(window.webContents.id, args[0])
    }
    return true
  } catch (error) {
    log.warn('Failed to send message to renderer:', channel, error)
    return false
  }
}

const showMainWindowWhenReady = (): void => {
  const window = getActiveMainWindow()
  if (!window) {
    return
  }

  if (shouldKeepMainWindowHiddenAtStartup) {
    applyDockVisibility(settingsManager.get('hideDockIcon'))
    return
  }

  if (isMainWindowReadyToShow && isRendererReady && !window.isVisible()) {
    window.show()
  }
}

/** Bring a hidden, minimized or covered window to the front. */
const raiseWindow = (window: BrowserWindow): void => {
  if (window.isMinimized()) {
    window.restore()
  }
  window.show()
  if (process.platform === 'darwin') {
    app.focus({ steal: true })
  }
  window.focus()
}

/** Restore and focus the main window after an operating-system activation. */
const activateMainWindow = (): void => {
  const window = mainWindow
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) {
    return
  }
  raiseWindow(window)
  if (window.webContents.isCrashed()) {
    recoverRendererToHome(window, 'operating-system activation')
  } else if (isRendererUnresponsive) {
    log.warn('Operating-system activation found an unresponsive renderer; forcing recovery')
    window.webContents.forcefullyCrashRenderer()
  }
}

/** Show the main window for something a video window asks for. On macOS it may have to be created again. */
const openMainWindow = (): void => {
  if (!mainWindow) {
    createWindow()
  }
  activateMainWindow()
}

/** A page that has just loaded does not listen yet, but its router starts at the current address. */
const flushPendingTranscript = (): void => {
  const window = getActiveMainWindow()
  if (!(pendingTranscriptId && window && isRendererReady)) {
    return
  }
  const route = `#/downloads/${encodeURIComponent(pendingTranscriptId)}/transcript`
  pendingTranscriptId = null
  void window.loadURL(`${rendererEntryUrl()}${route}`).catch((error: unknown) => {
    log.warn('Failed to show the transcript:', error)
  })
}

const showTranscript = (downloadId: string): void => {
  openMainWindow()
  if (getActiveMainWindow() && isRendererReady && isYtdlpReady) {
    sendToRenderer(showTranscriptChannel, downloadId)
    return
  }
  pendingTranscriptId = downloadId
  flushPendingTranscript()
}

/** A minimized window counts, and so does one that appears by itself as soon as it has loaded. */
const isMainWindowShown = (): boolean =>
  mainWindow !== null &&
  (mainWindow.isVisible() ||
    mainWindow.isMinimized() ||
    !(shouldKeepMainWindowHiddenAtStartup || (isMainWindowReadyToShow && isRendererReady)))

/**
 * Downloads and transcriptions share one queue. One that waits for its turn or for its next try is
 * work as well, and so is a file that waits to be imported until the app has started.
 */
const isWorking = (): boolean => {
  if (pendingMediaPaths.length > 0) {
    return true
  }
  const queue = peekDesktopTaskQueueRef()
  if (queue === null) {
    return false
  }
  const { byStatus } = queue.stats()
  return countInProgressTasks(byStatus) + byStatus.queued + byStatus['retry-scheduled'] > 0
}

const afterVideos = (): AfterVideos =>
  afterLastVideoWindow({
    closeToTray: settingsManager.get('closeToTray'),
    inBackground: runsInBackground,
    mainShown: isMainWindowShown(),
    mainWasShown: mainWindowWasShown,
    platform: process.platform,
    working: isWorking(),
    workKnown: isSavedWorkKnown
  })

const endVideos = (): void => {
  const next = afterVideos()
  decidesOnceWorkIsKnown = next === 'wait'
  if (next === 'quit') {
    app.quit()
  } else if (next === 'background') {
    runsInBackground = true
  }
}

/** The look and the web preferences that the windows of the app share. */
const appWindowOptions = (): BrowserWindowConstructorOptions => {
  const windowOptions: BrowserWindowConstructorOptions = {
    show: false,
    autoHideMenuBar: true,
    icon: appIcon, // Set application icon
    frame: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false // Allow drag regions to work
    }
  }

  if (process.platform === 'darwin') {
    windowOptions.titleBarStyle = 'hidden'
    windowOptions.trafficLightPosition = { x: 12.5, y: 10 }
    windowOptions.vibrancy = 'fullscreen-ui'
  }

  if (process.platform === 'win32') {
    windowOptions.backgroundMaterial = 'acrylic'
  }
  return windowOptions
}

/** The background of the page, so a video window never flashes white before its first picture. */
const pageBackground = (): string => {
  const theme = settingsManager.get('theme')
  const dark = theme === 'system' ? nativeTheme.shouldUseDarkColors : theme === 'dark'
  return dark ? '#09090b' : '#ffffff'
}

const videoWindows = startVideoWindows({
  changed: () => applyDockVisibility(settingsManager.get('hideDockIcon')),
  entryUrl: rendererEntryUrl,
  isQuitting: isAppQuitting,
  keepsLast: () => afterVideos() === 'quit' && deferAppQuitIfNeeded(),
  lastClosed: endVideos,
  // An opaque background would switch off the see-through material of macOS and Windows.
  options: () => ({
    ...appWindowOptions(),
    ...(process.platform === 'linux' && { backgroundColor: pageBackground() })
  }),
  raise: raiseWindow
})

startClearVoice()

ipcMain.on('app:renderer-ready', (event) => {
  const window = getActiveMainWindow()
  if (!window || event.sender !== window.webContents) {
    return
  }

  isRendererReady = true
  showMainWindowWhenReady()
  flushPendingDeepLinks()
  flushPendingAuthContinue()
  flushPendingCreditRefresh()
  flushPendingTranscript()
  void flushPendingMediaImports()
})

/** Parse a post-signup open or continue action from a VidBee app URL. */
const parseAppActionDeepLink = (rawUrl: string): 'continue' | 'open' | 'credits' | null => {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== `${APP_PROTOCOL}:`) {
      return null
    }
    const action = (parsed.hostname || parsed.pathname.replace(/^\/+/u, '')).toLowerCase()
    if (action === 'credits') {
      return 'credits'
    }
    if (action === 'signin' || action === 'continue') {
      return 'continue'
    }
    if (!action || action === 'open') {
      return 'open'
    }
    return null
  } catch {
    return null
  }
}

/** Ask the renderer to finish browser sign-in once it can receive IPC. */
const requestAuthContinue = (): void => {
  activateMainWindow()
  if (!(getActiveMainWindow() && isRendererReady)) {
    pendingAuthContinue = true
    return
  }
  sendToRenderer('auth:continue')
}

/** Deliver a queued post-signup sign-in request after the renderer is ready. */
const flushPendingAuthContinue = (): void => {
  if (!(pendingAuthContinue && getActiveMainWindow() && isRendererReady)) {
    return
  }
  pendingAuthContinue = false
  sendToRenderer('auth:continue')
}

/** Deliver a payment return after the renderer can refresh its account data. */
const flushPendingCreditRefresh = (): void => {
  if (!(pendingCreditRefresh && getActiveMainWindow() && isRendererReady)) {
    return
  }
  pendingCreditRefresh = false
  sendToRenderer('account:credits-updated')
}

const parseDownloadDeepLink = (rawUrl: string): DeepLinkData | null => {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== `${APP_PROTOCOL}:`) {
      return null
    }

    const host = parsed.hostname
    const path = parsed.pathname.replace(/^\/+/, '')
    const isDownloadLink = host === 'download' || path.startsWith('download')
    if (!isDownloadLink) {
      return null
    }

    const targetUrl = parsed.searchParams.get('url')
    if (!targetUrl?.trim()) {
      return null
    }

    const typeParam = parsed.searchParams.get('type')
    const type = typeParam === 'playlist' ? 'playlist' : 'single'

    return {
      url: targetUrl.trim(),
      type
    }
  } catch (error) {
    log.warn('Failed to parse deep link:', error)
    return null
  }
}

const deliverDeepLink = (data: DeepLinkData): void => {
  const window = getActiveMainWindow()
  if (!(window && isRendererReady && isYtdlpReady)) {
    pendingDeepLinkUrls.push(data)
    return
  }

  if (window.isMinimized()) {
    window.restore()
  }
  if (!window.isVisible()) {
    window.show()
  }
  window.focus()
  fanoutDownloadDeeplink(
    (data) => sendToRenderer('download:deeplink', data),
    publishDownloadDeeplink,
    data
  )
}

const flushPendingDeepLinks = (): void => {
  if (
    !(getActiveMainWindow() && isRendererReady && isYtdlpReady) ||
    pendingDeepLinkUrls.length === 0
  ) {
    return
  }

  const pending = pendingDeepLinkUrls.splice(0, pendingDeepLinkUrls.length)
  for (const data of pending) {
    fanoutDownloadDeeplink(
      (data) => sendToRenderer('download:deeplink', data),
      publishDownloadDeeplink,
      data
    )
  }
}

const handleDeepLinkUrl = (rawUrl: string): void => {
  const appAction = parseAppActionDeepLink(rawUrl)
  if (appAction === 'credits') {
    pendingCreditRefresh = true
    recordDesktopEvent({ kind: 'creditsChanged' })
    activateMainWindow()
    flushPendingCreditRefresh()
    return
  }
  if (appAction === 'continue') {
    requestAuthContinue()
    return
  }
  if (appAction === 'open') {
    activateMainWindow()
    return
  }

  const data = parseDownloadDeepLink(rawUrl)
  if (!data) {
    log.warn('Ignored unsupported deep link:', rawUrl)
    return
  }
  const oneClick = settingsManager.get('oneClickDownload')
  recordDesktopEvent({ kind: 'deepLink', url: data.url, type: data.type, oneClick })
  if (oneClick) {
    queueOneClickDownload(data)
    return
  }
  deliverDeepLink(data)
}

const handleDeepLinkArgv = (argv: string[]): void => {
  for (const arg of argv) {
    if (arg.startsWith(`${APP_PROTOCOL}://`)) {
      handleDeepLinkUrl(arg)
    }
  }
}

const launchPathKind = (path: string): LaunchPathKind => {
  try {
    const stats = statSync(path)
    if (stats.isDirectory()) {
      return 'folder'
    }
    return stats.isFile() ? 'file' : 'missing'
  } catch {
    return 'missing'
  }
}

/** Relative paths count from the folder the start came from, not from the folder of the running app. */
const readLaunchTargets = (argv: string[], workingDirectory: string): LaunchTargets =>
  launchTargets({
    appPath: app.isPackaged ? null : app.getAppPath(),
    argv,
    fromFileUrl: fileURLToPath,
    kind: launchPathKind,
    resolve: (path) => resolve(workingDirectory, path)
  })

/** Show videos in windows of their own, once those windows can reach the app. */
const openVideoWindows = (requests: readonly VideoWindowOpen[]): void => {
  pendingVideoWindows.push(...requests)
  if (!isTransportReady) {
    return
  }
  Effect.runFork(
    Effect.forEach(
      pendingVideoWindows.splice(0, pendingVideoWindows.length),
      (request) =>
        Effect.catch(videoWindows.open(request), (error) =>
          Effect.sync(() => log.error('Failed to open a video window:', error))
        ),
      { discard: true }
    )
  )
}

/** Queue local media paths for the library. */
const queueMediaImport = (paths: readonly string[], saveText = false): void => {
  for (const path of paths) {
    pendingMediaPaths.push({ path, video: saveText ? captureVideo(path) : undefined })
  }
  void flushPendingMediaImports()
}

/** Import the sound files of a start and show its videos and folders. True when it shows something. */
const openLaunchTargets = (targets: LaunchTargets): boolean => {
  const requests = launchWindows(targets)
  openVideoWindows(requests)
  queueMediaImport(targets.audio)
  return requests.length > 0
}

/**
 * Import queued local media files once the renderer and task queue are ready.
 */
const flushPendingMediaImports = async (): Promise<void> => {
  if (!(isRendererReady && isTaskQueueReady && pendingMediaPaths.length > 0)) {
    return
  }
  const batch = pendingMediaPaths.splice(0, pendingMediaPaths.length)
  const paths = batch.map(({ path }) => path)
  const window = getActiveMainWindow()
  if (window) {
    if (window.isMinimized()) {
      window.restore()
    }
    if (!window.isVisible()) {
      window.show()
    }
    window.focus()
  }
  try {
    await startDesktopTaskQueue()
    const result = await importLocalMediaForTranscription(paths)
    for (const item of result.imported) {
      const video = batch.find((entry) => entry.path === item.path)?.video
      if (video) {
        followLocalTranscript({ downloadId: item.downloadId, video })
      }
    }
    recordDesktopEvent({
      kind: 'mediaOpened',
      taskIds: result.imported.slice(0, 20).map((item) => item.downloadId),
      accepted: result.imported.length,
      rejected: result.rejected.length
    })
    sendToRenderer('media:imported', result)
  } catch (error) {
    log.warn('Failed to import dropped local media:', error)
  }
}

subscriptionHost.installDesktopSubscriptionBinding?.(subscriptionApp.makeDesktopSubscriptionBinding)
const { getDesktopSubscriptions, listDesktopSubscriptionsSnapshot } = subscriptionHost

let listingSubscriptions = false
let listSubscriptionsAgain = false
let sentSubscriptions = { list: '', at: 0 }
// Changes that arrive while the list is read share one more read, so the last state always arrives.
const broadcastSubscriptions = (): void => {
  if (listingSubscriptions) {
    listSubscriptionsAgain = true
    return
  }
  listingSubscriptions = true
  void listDesktopSubscriptionsSnapshot()
    .then((snapshot) => {
      const list = JSON.stringify(snapshot)
      // Only a recent copy counts: later the window may have read a newer list by itself.
      const isNew = list !== sentSubscriptions.list || Date.now() - sentSubscriptions.at > 1000
      if (isNew && sendToRenderer('subscriptions:updated', snapshot)) {
        sentSubscriptions = { list, at: Date.now() }
      }
    })
    .catch((err) => log.warn('Failed to broadcast subscriptions:updated:', err))
    .then(() => {
      listingSubscriptions = false
      if (listSubscriptionsAgain) {
        listSubscriptionsAgain = false
        broadcastSubscriptions()
      }
    })
}

getDesktopSubscriptions().on('changed', () => {
  recordDesktopEvent({ kind: 'subscriptionsChanged' })
  broadcastSubscriptions()
})

/**
 * Create and load the main desktop window. A start that shows videos keeps it hidden behind them.
 */
export function createWindow(startHidden = false): void {
  // The window closes before the services end, so a click on the tray or Dock icon can find none.
  if (isAppQuitting()) {
    return
  }

  runsInBackground =
    BACKGROUND_MODE || (process.platform === 'win32' && app.getLoginItemSettings().wasOpenedAtLogin)
  shouldKeepMainWindowHiddenAtStartup = runsInBackground || startHidden
  isMainWindowReadyToShow = false
  isRendererReady = false

  const { maximized, ...windowSize } = getMainWindowState()

  // Create the browser window
  mainWindow = new BrowserWindow({ ...windowSize, ...appWindowOptions() })
  registerFoundationWindow(mainWindow.webContents, 'visible')
  rememberMainWindowState(mainWindow, maximized)
  mainWindow.on('maximize', () => sendToRenderer(WINDOW_MAXIMIZED_CHANNEL))
  mainWindow.on('unmaximize', () => sendToRenderer(WINDOW_UNMAXIMIZED_CHANNEL))

  mainWindow.on('close', (event) => {
    if (isAppQuitting()) {
      return
    }

    // The videos play on, and the window is there again when one of them needs it.
    if (videoWindows.count() > 0) {
      event.preventDefault()
      mainWindow?.hide()
      return
    }

    if (mainWindow && (isRendererUnavailable(mainWindow) || isRendererUnresponsive)) {
      event.preventDefault()
      log.warn('Quitting instead of hiding a failed renderer window')
      app.quit()
      return
    }

    const closeToTray = settingsManager.get('closeToTray')
    if (closeToTray) {
      event.preventDefault()
      mainWindow?.hide()
      return
    }

    // On Windows/Linux, closing the last window quits the app.
    if (process.platform !== 'darwin' && deferAppQuitIfNeeded()) {
      event.preventDefault()
    }
  })

  const rendererConsoleLog = createRendererConsoleLogGate((line) => {
    log.scope('renderer').warn(line)
  })

  mainWindow.on('closed', () => {
    rendererConsoleLog.flush()
    mainWindow = null
    isRendererReady = false
    destroyShareCaptureWindow()
    // Quit preparation disposes the settings runtime before Electron closes windows.
    if (isAppQuitting()) {
      return
    }
    applyDockVisibility(settingsManager.get('hideDockIcon'))
    if (process.platform !== 'darwin' && !settingsManager.get('closeToTray')) {
      app.quit()
    }
  })

  mainWindow.on('show', () => {
    runsInBackground = false
    mainWindowWasShown = true
    applyDockVisibility(settingsManager.get('hideDockIcon'))
  })

  mainWindow.on('hide', () => {
    applyDockVisibility(settingsManager.get('hideDockIcon'))
  })

  mainWindow.on('ready-to-show', () => {
    isMainWindowReadyToShow = true
    showMainWindowWhenReady()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    openWindowLink(details.url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('console-message', (event) => {
    rendererConsoleLog.handle(event)
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  void loadRendererEntry(mainWindow).catch((error: unknown) => {
    log.error('Failed to load renderer entry:', error)
  })

  mainWindow.webContents.on('did-finish-load', () => {
    isRendererUnresponsive = false
    void listDesktopSubscriptionsSnapshot()
      .then((snapshot) => {
        // This list may be older than the last one sent, so the next change must send its own.
        sentSubscriptions = { list: '', at: 0 }
        sendToRenderer('subscriptions:updated', snapshot)
      })
      .catch((err) => log.warn('Failed to send initial subscriptions snapshot:', err))

    setTimeout(() => {
      if (isRendererReady || shouldKeepMainWindowHiddenAtStartup) {
        return
      }

      log.warn('Renderer ready signal was not received; showing window via fallback')
      isRendererReady = true
      showMainWindowWhenReady()
      flushPendingDeepLinks()
      flushPendingAuthContinue()
      flushPendingTranscript()
    }, 5000)
  })

  // Setup error handling for renderer process
  setupRendererErrorHandling(mainWindow)
  connectAppListeners()
}

/**
 * Capture renderer failures and recover a native window that can no longer draw.
 */
function setupRendererErrorHandling(window: BrowserWindow): void {
  const RENDERER_UNRESPONSIVE_RECOVERY_MS = 15_000
  let unresponsiveSince: number | null = null
  let unresponsiveRecoveryTimer: NodeJS.Timeout | null = null

  /**
   * Cancel pending renderer-hang work after recovery or process exit.
   */
  const clearUnresponsiveTimers = (): void => {
    if (unresponsiveRecoveryTimer) {
      clearTimeout(unresponsiveRecoveryTimer)
      unresponsiveRecoveryTimer = null
    }
  }

  window.webContents.on('render-process-gone', (_event, details) => {
    if (isAppQuitting()) {
      return
    }
    const rendererUrl = window.webContents.getURL()
    log.error(
      `Renderer process gone: reason=${details.reason} exitCode=${details.exitCode} url=${rendererUrl}`
    )
    clearUnresponsiveTimers()
    unresponsiveSince = null
    isRendererUnresponsive = false
    if (details.reason !== 'clean-exit') {
      recoverRendererToHome(window, `renderer ${details.reason}`)
    }
  })

  window.webContents.on('unresponsive', () => {
    log.error('Renderer process became unresponsive')
    isRendererUnresponsive = true
    unresponsiveSince = Date.now()
    clearUnresponsiveTimers()
    if (process.platform === 'win32' && app.isPackaged) {
      unresponsiveRecoveryTimer = setTimeout(() => {
        unresponsiveRecoveryTimer = null
        if (unresponsiveSince === null || isAppQuitting() || isRendererUnavailable(window)) {
          return
        }
        log.error(
          `Renderer remained unresponsive for ${RENDERER_UNRESPONSIVE_RECOVERY_MS}ms; forcing recovery`
        )
        window.webContents.forcefullyCrashRenderer()
      }, RENDERER_UNRESPONSIVE_RECOVERY_MS)
    }
  })

  window.webContents.on('responsive', () => {
    log.info('Renderer process became responsive again')
    isRendererUnresponsive = false
    clearUnresponsiveTimers()
    unresponsiveSince = null
  })
}

// Listen for renderer errors via IPC. One listener serves every window.
function setupRendererErrorLog(): void {
  ipcMain.on('error:renderer', (_event, errorData) => {
    log.error('Renderer error received:', errorData)

    // Log detailed error information
    if (errorData.error) {
      log.error('Error name:', errorData.error.name)
      log.error('Error message:', errorData.error.message)
      if (errorData.error.stack) {
        log.error('Error stack:', errorData.error.stack)
      }
    }

    if (errorData.errorInfo?.componentStack) {
      log.error('Component stack:', errorData.errorInfo.componentStack)
    }

    if (errorData.context) {
      log.error('Error context:', errorData.context)
    }
  })
}

const progressIpc = createKeyedCoalescer<unknown>({
  intervalMs: PROGRESS_IPC_INTERVAL_MS,
  merge: (_pending, next) => next,
  emit: (id, progress) => {
    sendToRenderer('download:progress', { id, progress })
  }
})

const logIpc = createKeyedCoalescer<string>({
  intervalMs: LOG_IPC_INTERVAL_MS,
  merge: (pending, next) => `${pending ?? ''}${next}`,
  emit: (id, chunk) => {
    sendToRenderer('download:log', { id, chunk })
  }
})

/**
 * Deliver the latest progress and any unsent log text, then drop coalescer state.
 *
 * @param id Download task id.
 */
function flushDownloadIpc(id: string): void {
  progressIpc.flush(id)
  logIpc.flush(id)
  progressIpc.clear(id)
  logIpc.clear(id)
}

/**
 * Read a download id from a queued renderer item.
 *
 * @param item Queued download payload.
 */
function queuedDownloadId(item: unknown): string {
  if (!item || typeof item !== 'object' || !('id' in item)) {
    return ''
  }
  return typeof item.id === 'string' ? item.id : ''
}

function setupDownloadEvents(): void {
  downloadEngine.on('download-removed', (id: string) => {
    flushDownloadIpc(id)
    sendToRenderer('download:removed', id)
  })
  downloadEngine.on('download-queued', (item: unknown) => {
    const id = queuedDownloadId(item)
    if (id) {
      progressIpc.clear(id)
      logIpc.clear(id)
    }
    sendToRenderer('download:queued', item)
  })

  downloadEngine.on('download-updated', (id: string, updates: unknown) => {
    sendToRenderer('download:updated', { id, updates })
  })

  downloadEngine.on('download-started', (id: string) => {
    sendToRenderer('download:started', id)
  })

  downloadEngine.on('download-progress', (id: string, progress: unknown) => {
    progressIpc.push(id, progress)
  })

  downloadEngine.on('download-log', (id: string, chunk: string) => {
    logIpc.push(id, chunk)
  })

  downloadEngine.on('download-completed', (id: string) => {
    flushDownloadIpc(id)
    sendToRenderer('download:completed', id)
  })

  downloadEngine.on('download-error', (id: string, error: Error) => {
    flushDownloadIpc(id)
    sendToRenderer('download:error', { id, error: error.message })
  })

  downloadEngine.on('download-cancelled', (id: string) => {
    flushDownloadIpc(id)
    sendToRenderer('download:cancelled', id)
  })
}

const createDownloadId = (): string =>
  `download_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`

const queueOneClickDownload = (data: DeepLinkData): void => {
  if (!isYtdlpReady) {
    pendingOneClickDownloads.push(data)
    return
  }
  void startOneClickDownload(data)
}

const flushPendingOneClickDownloads = (): void => {
  if (!isYtdlpReady || pendingOneClickDownloads.length === 0) {
    return
  }
  const pending = pendingOneClickDownloads.splice(0, pendingOneClickDownloads.length)
  for (const data of pending) {
    void startOneClickDownload(data)
  }
}

let engineState: YtDlpKernelStatus['state'] | undefined

/**
 * Broadcast kernel state and unlock downloads exactly once after local readiness.
 */
const handleYtDlpKernelStatus = (status: YtDlpKernelStatus): void => {
  if (status.state !== engineState) {
    engineState = status.state
    recordDesktopEvent({ kind: 'engineChanged', state: status.state })
  }
  sendToRenderer('ytdlp-kernel:status', status)
  if (status.ready && !isYtdlpReady) {
    isYtdlpReady = true
    downloadEngine.restoreActiveDownloads()
    flushPendingOneClickDownloads()
    flushPendingDeepLinks()
    flushPendingAuthContinue()
  }
  if (status.ready && app.isPackaged && !kernelBackgroundUpdatesStarted) {
    kernelBackgroundUpdatesStarted = true
    initializeYtDlpKernelService().startBackgroundUpdates()
  }
}

const startOneClickDownload = async (data: DeepLinkData): Promise<void> => {
  try {
    const settings = settingsManager.getAll()
    const downloadType = settings.oneClickDownloadType ?? 'video'
    const format =
      downloadType === 'video'
        ? buildVideoFormatPreference(settings)
        : buildAudioFormatPreference(settings)

    const containerFormat =
      downloadType === 'video' ? (settings.oneClickContainer ?? 'auto') : undefined

    if (data.type === 'playlist' || isPlaylistLikeUrl(data.url)) {
      const result = await downloadEngine.startPlaylistDownload({
        url: data.url,
        type: downloadType,
        format,
        containerFormat
      })
      log.info('One-click playlist download queued:', {
        url: data.url,
        count: result.totalCount
      })
      return
    }

    const downloadId = createDownloadId()
    const started = downloadEngine.startDownload(downloadId, {
      url: data.url,
      type: downloadType,
      format,
      containerFormat
    })
    if (started) {
      log.info('One-click download queued:', { id: downloadId, url: data.url })
    } else {
      log.info('One-click download already queued:', { id: downloadId, url: data.url })
    }
  } catch (error) {
    log.error('Failed to start one-click download:', error)
  }
}

function sanitizeRequestPath(requestUrl: URL): string {
  const rawPath = `${requestUrl.hostname}${decodeURIComponent(requestUrl.pathname)}`
  const trimmedLeading = rawPath.replace(/^\/+/, '')
  const cleaned = trimmedLeading.replace(/\/+$/, '')
  return cleaned || 'index.html'
}

function isWithinBase(targetPath: string, basePath: string): boolean {
  const relativePath = relative(basePath, targetPath)
  return !(relativePath.startsWith('..') || isAbsolute(relativePath))
}

function resolveVidbeeFilePath(requestUrl: URL, userDataPath: string): string | null {
  const sanitizedPath = sanitizeRequestPath(requestUrl)
  const [rootSegment, ...restSegments] = sanitizedPath.split('/')
  const rendererPath = restSegments.join('/') || 'index.html'

  if (rootSegment === 'renderer') {
    const rendererTarget = resolve(RENDERER_DIST_PATH, rendererPath)

    if (isWithinBase(rendererTarget, RENDERER_DIST_PATH) && existsSync(rendererTarget)) {
      return rendererTarget
    }
  }

  const userDataTarget = resolve(userDataPath, sanitizedPath)

  if (isWithinBase(userDataTarget, userDataPath) && existsSync(userDataTarget)) {
    return userDataTarget
  }

  const rendererFallback = resolve(RENDERER_DIST_PATH, sanitizedPath)

  if (isWithinBase(rendererFallback, RENDERER_DIST_PATH) && existsSync(rendererFallback)) {
    return rendererFallback
  }

  return null
}

function registerVidbeeProtocol(): void {
  registerAgentArtifactProtocol()
  try {
    const userDataPath = app.getPath('userData')
    protocol.registerFileProtocol(APP_PROTOCOL, (request, callback) => {
      const requestUrl = new URL(request.url)
      const filePath = resolveVidbeeFilePath(requestUrl, userDataPath)

      if (!filePath) {
        log.error(`File not found for ${request.url}`)
        callback({ error: -6 })
        return
      }

      callback(filePath)
    })
  } catch (error) {
    log.error(`Failed to register ${APP_PROTOCOL} protocol:`, error)
  }
}

const allowMultipleInstances = process.env.VIDBEE_ALLOW_MULTIPLE_INSTANCES === '1'
const gotSingleInstanceLock = allowMultipleInstances || app.requestSingleInstanceLock()

if (gotSingleInstanceLock) {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    if (isAppQuitting()) {
      // No window can open here any more, and the other launch has already ended.
      const args = withFullPaths(argv, workingDirectory)
      app.relaunch(startAgainOptions(args, process.env, process.execPath))
      return
    }
    const authCallback = argv.find(isDesktopAuthCallback)
    if (authCallback) {
      void handleDesktopAuthCallback(authCallback).catch((error) => {
        log.error('Failed to handle Better Auth callback:', error)
      })
    } else {
      handleDeepLinkArgv(argv)
    }
    if (!openLaunchTargets(readLaunchTargets(argv, workingDirectory))) {
      activateMainWindow()
    }
  })
} else {
  // The running instance already received this argv through 'second-instance'.
  // Exit now; app.quit() would let the whole boot (database, IPC, window) run first.
  app.exit(0)
}

app.on('child-process-gone', (_event, details) => {
  if (isAppQuitting() || details.reason === 'clean-exit') {
    return
  }

  log.error(
    `Electron child process gone: type=${details.type} reason=${details.reason} exitCode=${details.exitCode} service=${details.serviceName ?? details.name ?? 'unknown'}`
  )

  const window = mainWindow
  if (
    process.platform === 'win32' &&
    details.type === 'GPU' &&
    window &&
    !window.isDestroyed() &&
    !window.webContents.isDestroyed() &&
    window.webContents.getURL().includes('/transcript')
  ) {
    recoverRendererToHome(window, `GPU ${details.reason}`)
  }
})

app.on('open-url', (event, url) => {
  event.preventDefault()
  if (isDesktopAuthCallback(url)) {
    activateMainWindow()
    void handleDesktopAuthCallback(url).catch((error) => {
      log.error('Failed to handle Better Auth callback:', error)
    })
  } else {
    handleDeepLinkUrl(url)
  }
})

const openedFiles: string[] = []
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  // macOS reports a selection file by file, and the videos of one selection belong in one window.
  if (openedFiles.push(filePath) === 1) {
    setImmediate(() => {
      const paths = openedFiles.splice(0, openedFiles.length)
      openLaunchTargets(readLaunchTargets([process.execPath, ...paths], '/'))
    })
  }
})

let appListenersConnected = false

// These listeners belong to the app: a window that is created again must not add them twice.
function connectAppListeners(): void {
  if (appListenersConnected) {
    return
  }
  appListenersConnected = true
  setupRendererErrorLog()
  setupDownloadEvents()
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.vidbee')
  settingsManager.applyFreshInstallLocale()

  registerVidbeeProtocol()

  if (isPortableMode) {
    log.info(`Portable mode is active, skipping ${APP_PROTOCOL} protocol handler registration`)
  } else {
    const registered = app.setAsDefaultProtocolClient(APP_PROTOCOL)
    if (!registered) {
      log.warn(`Failed to register ${APP_PROTOCOL} protocol handler`)
    }

    if (!allowMultipleInstances) {
      const authRegistered = registerDesktopAuthProtocol()
      if (!authRegistered) {
        log.warn(`Failed to register ${AUTH_PROTOCOL} protocol handler`)
      }
    }
  }

  const initialAuthCallback = process.argv.find(isDesktopAuthCallback)
  if (initialAuthCallback) {
    try {
      await handleDesktopAuthCallback(initialAuthCallback)
    } catch (error) {
      log.error('Failed to handle initial Better Auth callback:', error)
    }
  }

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)

    // Electron Toolkit already handles F12 in development.
    if (app.isPackaged) {
      window.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown' || input.code !== 'F12' || input.isAutoRepeat) {
          return
        }

        event.preventDefault()
        window.webContents.toggleDevTools()
      })
    }
  })

  // IPC services are automatically registered by electron-ipc-decorator when imported
  log.info('IPC services available:', Object.keys(services))

  const desktopSubscriptions = subscriptionHost.desktopSubscriptionTransport?.()
  startFoundationTransport(
    desktopSubscriptions === undefined
      ? undefined
      : subscriptionApp.makeDesktopSubscriptionHandlers(desktopSubscriptions),
    desktopSubscriptions === undefined ? undefined : transcriptApp.makeDesktopTranscriptHandlers(),
    desktopSubscriptions === undefined
      ? undefined
      : {
          handlers: Layer.mergeAll(
            partyHandlers,
            downloadGroupHandlers({ resume: resumeFailedGroups, recovery: onlyFansRecovery }),
            localVideosHandlers({
              ...localVideos,
              addToLibrary: addVideoToLibrary,
              open: videoWindows.open,
              saveTranscript: saveLocalTranscript,
              showTranscript: (downloadId) => Effect.sync(() => showTranscript(downloadId)),
              transcribe: Effect.fnUntraced(function* (paths) {
                const files = yield* importableFiles(paths)
                openMainWindow()
                queueMediaImport(files, true)
              })
            })
          ),
          stop: stopPartyHost
        }
  )
  isTransportReady = true
  // Someone who opens a video waits for it, so it comes before everything else.
  openLaunchTargets(readLaunchTargets(process.argv, process.cwd()))
  if (desktopSubscriptions !== undefined) {
    startPartyHost(makePartyDesktop(app.getPath('userData'), isAppQuitting))
  }

  const ffmpegInitialization = initializeOptionalTool({
    initialize: () => ffmpegManager.initialize(),
    label: 'ffmpeg',
    logger: log
  })
  const kernelService = initializeYtDlpKernelService()
  kernelService.on('status', handleYtDlpKernelStatus)
  const kernelPreparation = KERNEL_PREPARATION_PREVIEW
    ? Promise.resolve(false)
    : kernelService.prepare()

  if (KERNEL_PREPARATION_PREVIEW) {
    log.info('Kernel preparation preview is active')
  }

  // Create the renderer immediately so first-time preparation has visible feedback.
  createWindow(videoWindows.count() > 0)
  // Transcription models download in the background so yt-dlp can finish first.
  startIdleMinimalModelFill()

  await Promise.all([ffmpegInitialization, kernelPreparation])
  if (isAppQuitting()) {
    return
  }

  // NEX-131 A段: copy any pre-existing download-session.json + legacy
  // download_history rows into the new task-queue tasks table. Idempotent;
  // safe to run on every boot. Non-fatal if it fails.
  try {
    runDesktopTaskQueueMigration()
  } catch (err) {
    log.warn('Desktop task-queue migration failed:', err)
  }

  try {
    await startDesktopTaskQueue()
    startFailurePause({
      announce: announceGroupPause,
      options: retryOptions,
      queue: getDesktopTaskQueue()
    })
    try {
      await startVideoLibraryFiles()
    } catch (error) {
      log.warn('Video library grouping/backfill failed:', error)
    }
    if (isAppQuitting()) {
      return
    }
    startAutoTranscription()
    subscribeTranscriptBroadcasts()
    startDesktopEventLog({
      queue: (listener) => getDesktopTaskQueueRef().subscribe(listener),
      agent: subscribeAgentEvents,
      aiSettings: (listener) => aiStore.subscribe(listener)
    })
    startIdleMinimalModelFill()
    isTaskQueueReady = true
    if (desktopSubscriptions !== undefined) {
      partyQueueReady()
    }
    void flushPendingMediaImports()
  } catch (err) {
    log.warn('Desktop task-queue / transcription failed to start:', err)
  }
  isSavedWorkKnown = true
  if (decidesOnceWorkIsKnown && videoWindows.count() === 0) {
    endVideos()
  }

  if (isAppQuitting()) {
    return
  }
  await startExtensionApiServer()

  if (BACKGROUND_MODE) {
    log.info('Desktop launched with --background; main window will stay hidden')
  }

  applyAutoLaunchSetting(settingsManager.get('launchAtLogin'))

  // Create system tray
  createTray()

  try {
    await subscriptionHost.startDesktopSubscriptions()
  } catch (err) {
    log.warn('Desktop subscriptions failed to start:', err)
  }

  handleDeepLinkArgv(process.argv)

  // Late, so it never competes with the first paint or the restored playlist.
  setTimeout(() => {
    if (!isAppQuitting()) {
      trimPlayerPreviews()
      removeOldTempFiles()
    }
  }, LATE_CLEANUP_MS).unref()

  app.on('activate', () => {
    const existingWindow = BrowserWindow.getAllWindows().find(isAppWindow)
    if (existingWindow) {
      if (existingWindow.isMinimized()) {
        existingWindow.restore()
      }
      if (!existingWindow.isVisible()) {
        existingWindow.show()
      }
      existingWindow.focus()
      return
    }

    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    createWindow()
  })
})

const stopDesktopSubscriptions =
  subscriptionHost.stopDesktopSubscriptionsOnQuit ?? subscriptionHost.stopDesktopSubscriptions

app.on('before-quit', (event) => {
  const rendererFailed =
    isRendererUnresponsive || (mainWindow ? isRendererUnavailable(mainWindow) : false)
  if (!rendererFailed && deferAppQuitIfNeeded()) {
    event.preventDefault()
    return
  }

  if (rendererFailed) {
    log.warn('Skipping quit confirmation because the renderer is unavailable')
  }

  if (!isAppQuitPrepared()) {
    event.preventDefault()
    if (!isAppQuitting()) {
      const main = rendererFailed || !mainWindow ? [] : [mainWindow]
      void prepareAppQuit([...main, ...videoWindows.windows()]).then(() => {
        app.quit()
      })
    }
    return
  }

  stopYtDlpKernelService()
  downloadEngine.flushDownloadSession()
  void stopPlayerHost()
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (isAppQuitting()) {
    return
  }
  const closeToTray = settingsManager.get('closeToTray')

  if (process.platform !== 'darwin') {
    if (closeToTray) {
      // Hide to tray instead of quitting
      const mainWindow = BrowserWindow.getAllWindows().find(isAppWindow)
      if (mainWindow) {
        mainWindow.hide()
      }
    } else {
      app.quit()
    }
  }
})

// Cleanup tray on quit
app.on('will-quit', () => {
  destroyShareCaptureWindow()
  destroyTray()
  void stopExtensionApiServer()
  removeLiveCookieFiles()
  void stopDesktopSubscriptions().catch((err) =>
    log.warn('Failed to stop desktop subscriptions on quit:', err)
  )
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
