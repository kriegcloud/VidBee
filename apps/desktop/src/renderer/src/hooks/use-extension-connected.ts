import { useEffect, useState } from 'react'
import { pollExtensionConnection } from './use-extension-cookie-connection'

/** Whether a browser extension is connected. Unlike the full connection, its last contact does not render the caller. */
export const useExtensionConnected = (): boolean => {
  const [connected, setConnected] = useState(false)
  useEffect(() => pollExtensionConnection((next) => setConnected(next.connected)), [])
  return connected
}
