import type { CookieSetupFailureKind } from '@vidbee/downloader-core/cookie-setup'
import type { PrimitiveAtom, WritableAtom } from 'jotai'
import { atom } from 'jotai'
import {
  cookieSetupAutoPromptedAtom as boundPromptedAtom,
  cookieSetupRequestAtom as boundRequestAtom
} from './cookie-setup.strict'
import { cookiesIfBridged, cookiesRevisionAtom } from './RendererBinding.atoms'

export interface CookieSetupRequest {
  downloadId?: string
  failureKind: CookieSetupFailureKind
}

export const cookieSetupRequestAtom = atom<CookieSetupRequest | null>(null)

export const cookieSetupAutoPromptedAtom = atom(false)

// Keep the public atoms and their local state for unbound consumers. Install
// forwarding before Jotai first evaluates either atom, preserving updater writes.
const forwardCookieAtom = <Value extends CookieSetupRequest | boolean | null>(
  local: PrimitiveAtom<Value>,
  bound: WritableAtom<Value, [Value], void>
): void => {
  const readLocal = local.read.bind(local)
  const writeLocal = local.write.bind(local)
  local.read = (get, options) => {
    get(cookiesRevisionAtom)
    return cookiesIfBridged() ? get(bound) : readLocal(get, options)
  }
  local.write = (get, set, update) => {
    if (cookiesIfBridged()) {
      set(bound, typeof update === 'function' ? update(get(bound)) : update)
      return
    }
    writeLocal(get, set, update)
  }
}

forwardCookieAtom<CookieSetupRequest | null>(cookieSetupRequestAtom, boundRequestAtom)
forwardCookieAtom(cookieSetupAutoPromptedAtom, boundPromptedAtom)
