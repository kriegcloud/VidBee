import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type Rectangle,
  screen
} from 'electron'
import { WINDOW_MAXIMIZED_CHANNEL, WINDOW_UNMAXIMIZED_CHANNEL } from '../../../shared/constants'
import { registerFoundationWindow } from '../../legacy/foundation-windows'
import { electronLog as log } from '../../logging/ElectronLog.driver'
import { registerVideoWindow } from '../share-capture-window'
import { layer } from '../VideoWindows.layer'
import { VideoWindows, VideoWindowsHost, type VideoWindowsShape } from '../VideoWindows.service'
import { openWindowLink } from '../window-links'
import { getVideoWindowState, rememberVideoWindowState } from '../window-state'

/** Far enough to see the title bar of the window below. */
const CASCADE = 32

/** What the video windows need from the application around them. */
export interface VideoWindowsApp {
  /** Runs after a window appeared, was hidden or closed. */
  readonly changed: () => void
  /** The address of the renderer without a hash. */
  readonly entryUrl: () => string
  readonly isQuitting: () => boolean
  /** Runs before the last window closes. True keeps it open. */
  readonly keepsLast: () => boolean
  /** Runs after the last window closed. */
  readonly lastClosed: () => void
  /** The look and the web preferences of a window of the application. */
  readonly options: () => BrowserWindowConstructorOptions
  /** Bring a window to the front. */
  readonly raise: (window: BrowserWindow) => void
}

interface OpenedWindow {
  /** A crash of this request was repaired once already. */
  reloaded: boolean
  /** It is on the screen, or it was before the user minimized it. */
  revealed: boolean
  readonly window: BrowserWindow
}

const withoutHash = (url: string): string => url.split('#', 1)[0] ?? ''

/** One step further, or back to the edge of the screen when the window would leave it. */
const cascade = (position: number, size: number, edge: number, room: number): number =>
  position + CASCADE + size <= edge + room ? position + CASCADE : edge

/** Two windows on the same spot look like one. */
const beside = (window: BrowserWindow, size: { width: number; height: number }) => {
  const bounds: Rectangle = window.getNormalBounds()
  const { workArea } = screen.getDisplayMatching(bounds)
  return {
    x: cascade(bounds.x, size.width, workArea.x, workArea.width),
    y: cascade(bounds.y, size.height, workArea.y, workArea.height)
  }
}

const attempt = <A>(run: () => A): Effect.Effect<A, Error> =>
  Effect.try({
    try: run,
    catch: (error) => (error instanceof Error ? error : new Error(String(error)))
  })

/** The windows that show videos, next to the main window and with a renderer of their own. */
export const startVideoWindows = (
  application: VideoWindowsApp
): {
  count: () => number
  open: VideoWindowsShape['open']
  windows: () => readonly BrowserWindow[]
} => {
  /** Every open video window, the newest last. */
  let opened: readonly OpenedWindow[] = []

  const reveal = (entry: OpenedWindow): void => {
    const { window } = entry
    // The page of a window that closes is gone before the window, and that ends its load.
    // Electron crashes when such a window is shown.
    const isClosing = window.isDestroyed() || window.webContents.isDestroyed()
    if (entry.revealed || isClosing || application.isQuitting()) {
      return
    }
    entry.revealed = true
    window.show()
  }

  const load = (entry: OpenedWindow, address: string): void => {
    void entry.window.loadURL(address).then(
      () => reveal(entry),
      (error: unknown) => {
        // A newer request took the place of this one.
        if (error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED') {
          return
        }
        log.error('Failed to load a video window:', error)
        // Nobody could close a window that stays hidden.
        reveal(entry)
      }
    )
  }

  const listen = (entry: OpenedWindow, id: number): void => {
    const { window } = entry
    window.once('ready-to-show', () => reveal(entry))
    window.on('focus', () => Effect.runSync(service.used(id)))
    window.on('show', application.changed)
    window.on('hide', application.changed)
    window.on('maximize', () => window.webContents.send(WINDOW_MAXIMIZED_CHANNEL))
    window.on('unmaximize', () => window.webContents.send(WINDOW_UNMAXIMIZED_CHANNEL))
    window.on('close', (event) => {
      if (!application.isQuitting() && count() === 1 && application.keepsLast()) {
        event.preventDefault()
      }
    })
    window.on('closed', () => {
      opened = opened.filter((other) => other !== entry)
      Effect.runSync(service.closed(id))
      if (application.isQuitting()) {
        return
      }
      application.changed()
      if (count() === 0) {
        application.lastClosed()
      }
    })

    const { webContents } = window
    webContents.setWindowOpenHandler(({ url }) => {
      openWindowLink(url)
      return { action: 'deny' }
    })
    webContents.on('will-navigate', (event) => {
      if (withoutHash(event.url) !== withoutHash(webContents.getURL())) {
        event.preventDefault()
      }
    })
    webContents.on('render-process-gone', (_event, { exitCode, reason }) => {
      if (application.isQuitting() || reason === 'clean-exit') {
        return
      }
      log.error(`Video window renderer gone: reason=${reason} exitCode=${exitCode}`)
      if (entry.reloaded) {
        reveal(entry)
        return
      }
      entry.reloaded = true
      load(entry, webContents.getURL())
    })
  }

  const create = (address: string): number => {
    const { maximized, ...size } = getVideoWindowState()
    const newest = opened.at(-1)
    const window = new BrowserWindow({
      ...application.options(),
      ...size,
      ...(newest && beside(newest.window, size))
    })
    const entry: OpenedWindow = { reloaded: false, revealed: false, window }
    opened = [...opened, entry]
    registerVideoWindow(window)
    registerFoundationWindow(window.webContents, 'visible')
    rememberVideoWindowState(window, maximized)
    listen(entry, window.id)
    load(entry, address)
    return window.id
  }

  const show = (id: number, address: string): void => {
    const entry = opened.find(({ window }) => !window.isDestroyed() && window.id === id)
    if (!entry) {
      throw new Error('This window is closed.')
    }
    const { webContents } = entry.window
    entry.reloaded = false
    // An address that only differs in its hash reaches the page without a reload. The same one would do nothing.
    if (webContents.getURL() === address && !webContents.isCrashed()) {
      webContents.reload()
    } else {
      load(entry, address)
    }
    if (entry.revealed) {
      application.raise(entry.window)
    }
  }

  const addressOf = (hash: string): string => {
    const url = new URL(application.entryUrl())
    url.hash = hash
    return url.href
  }
  const service = Effect.runSync(
    Effect.provide(
      VideoWindows,
      Layer.provide(
        layer,
        Layer.succeed(VideoWindowsHost, {
          create: (hash) => attempt(() => create(addressOf(hash))),
          show: (id, hash) => attempt(() => show(id, addressOf(hash)))
        })
      )
    )
  )
  const count = (): number => Effect.runSync(service.count)

  return {
    count,
    // The window would close at once, or keep the app alive.
    open: (request) =>
      Effect.suspend(() => (application.isQuitting() ? Effect.void : service.open(request))),
    windows: () => opened.map(({ window }) => window)
  }
}
