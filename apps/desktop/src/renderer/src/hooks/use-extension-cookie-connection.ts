import type { ExtensionCookieConnection } from '@shared/extension-cookies'
import { useEffect, useRef, useState } from 'react'
import { ipcServices } from '../lib/ipc'
import { logger } from '../lib/logger'

/**
 * Compare the fields the settings page and home banner render.
 * @param current Connection already shown.
 * @param next Connection returned by the latest poll.
 * @returns True when connected, browser, last seen, and sites match.
 */
function sameExtensionCookieConnection(
  current: ExtensionCookieConnection,
  next: ExtensionCookieConnection
): boolean {
  return (
    current.connected === next.connected &&
    current.browser === next.browser &&
    current.activeSourceId === next.activeSourceId &&
    current.lastSeenAt === next.lastSeenAt &&
    JSON.stringify(current.sites) === JSON.stringify(next.sites) &&
    JSON.stringify(current.sources) === JSON.stringify(next.sources)
  )
}

/**
 * Read the bridge status now, every two seconds while the window is shown, and once when it is shown again.
 * @param onRead Receives each answer until the returned function stops the poll.
 */
export function pollExtensionConnection(
  onRead: (next: ExtensionCookieConnection) => void
): () => void {
  let active = true
  const tick = async (): Promise<void> => {
    try {
      const next = await ipcServices.browserCookies.getExtensionConnection()
      if (!active) {
        return
      }
      onRead(next)
    } catch (error) {
      logger.error('[Cookies] Failed to read extension connection:', error)
    }
  }
  const tickWhileShown = (): void => {
    if (!document.hidden) {
      void tick()
    }
  }

  void tick()
  const timer = window.setInterval(tickWhileShown, 2000)
  document.addEventListener('visibilitychange', tickWhileShown)
  return () => {
    active = false
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', tickWhileShown)
  }
}

/**
 * Track the live cookie bridge for the home page and cookie settings.
 * @param onConnectionChange Refresh dependent state when the bridge connects or disconnects.
 */
export function useExtensionCookieConnection(
  onConnectionChange?: () => void
): ExtensionCookieConnection {
  const [connection, setConnection] = useState<ExtensionCookieConnection>({
    connected: false,
    sites: [],
    sources: []
  })
  const connectionRef = useRef(connection)

  useEffect(() => {
    let previous: ExtensionCookieConnection | undefined
    return pollExtensionConnection((next) => {
      if (!sameExtensionCookieConnection(connectionRef.current, next)) {
        connectionRef.current = next
        setConnection(next)
      }
      if (
        previous &&
        (previous.connected !== next.connected ||
          previous.activeSourceId !== next.activeSourceId ||
          previous.browser !== next.browser ||
          JSON.stringify(previous.sites) !== JSON.stringify(next.sites))
      ) {
        onConnectionChange?.()
      }
      previous = next
    })
  }, [onConnectionChange])

  return connection
}
