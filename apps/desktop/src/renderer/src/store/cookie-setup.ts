import type { ExtensionCookieConnection } from '@shared/extension-cookies'
import type { CookieSetupFailureKind } from '@vidbee/downloader-core/cookie-setup'
import { atom } from 'jotai'
import { cookiesIfBridged, cookiesRevisionAtom } from './download-ledger-bridge'

export interface CookieSetupRequest {
  downloadId?: string
  failureKind: CookieSetupFailureKind
}

const localRequestAtom = atom<CookieSetupRequest | null>(null)
const localAutoPromptedAtom = atom(false)
const localConnectionAtom = atom<ExtensionCookieConnection>({
  connected: false,
  sites: [],
  sources: []
})

const publishCookies = (
  set: (next: typeof cookiesRevisionAtom, value: number) => void,
  get: (next: typeof cookiesRevisionAtom) => number
) => {
  set(cookiesRevisionAtom, get(cookiesRevisionAtom) + 1)
}

export const cookieSetupRequestAtom = atom(
  (get) => {
    const session = cookiesIfBridged()
    if (session) {
      get(cookiesRevisionAtom)
      return session.readRequest()
    }
    return get(localRequestAtom)
  },
  (get, set, next: CookieSetupRequest | null) => {
    const session = cookiesIfBridged()
    if (session) {
      session.writeRequest(next)
      publishCookies(set, get)
      return
    }
    set(localRequestAtom, next)
  }
)

export const cookieSetupAutoPromptedAtom = atom(
  (get) => {
    const session = cookiesIfBridged()
    if (session) {
      get(cookiesRevisionAtom)
      return session.readAutoPrompted()
    }
    return get(localAutoPromptedAtom)
  },
  (get, set, next: boolean) => {
    const session = cookiesIfBridged()
    if (session) {
      session.writeAutoPrompted(next)
      publishCookies(set, get)
      return
    }
    set(localAutoPromptedAtom, next)
  }
)

/** Extension bridge shown by the home page. Bound reads and writes use the cookie session. */
export const extensionConnectionAtom = atom(
  (get) => {
    const session = cookiesIfBridged()
    if (session) {
      get(cookiesRevisionAtom)
      return session.readConnection()
    }
    return get(localConnectionAtom)
  },
  (get, set, next: ExtensionCookieConnection) => {
    const session = cookiesIfBridged()
    if (session) {
      session.writeConnection(next)
      publishCookies(set, get)
      return
    }
    set(localConnectionAtom, next)
  }
)
