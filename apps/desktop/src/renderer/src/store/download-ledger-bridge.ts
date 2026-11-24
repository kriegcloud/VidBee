import { atom, type Getter, type Setter } from 'jotai'
import type { BrowserCookieSession } from './BrowserCookies.atoms'
import type { DownloadLedger, LedgerWrite } from './DownloadLedger.model'
import type { MetadataSession } from './Metadata.atoms'
import { removePlaybackPlaylistItemsAtom } from './transcript-playlist'

let bound: DownloadLedger | undefined
let metadataBound: MetadataSession | undefined
let cookiesBound: BrowserCookieSession | undefined
const bindResets: Array<() => void> = []

/**
 * The strict ledger, only after an explicit bind. Seeing `window.vidbeeRpc` does not bind one:
 * production keeps today's local maps until a later lane installs the session.
 */
export const ledgerIfBridged = (): DownloadLedger | undefined => bound

/** The strict metadata session, only after an explicit session bind. */
export const metadataIfBridged = (): MetadataSession | undefined => metadataBound

/** The strict cookie session, only after an explicit session bind. */
export const cookiesIfBridged = (): BrowserCookieSession | undefined => cookiesBound

/** Clear a projection cache whenever a ledger is bound. */
export const onLedgerBind = (reset: () => void): void => {
  bindResets.push(reset)
}

const publishBind = (): void => {
  for (const reset of bindResets) {
    reset()
  }
}

/** Bind one strict ledger for the remaining Jotai projection. */
export const bindDownloadLedger = (ledger: DownloadLedger): void => {
  bound = ledger
  publishBind()
}

/** Bind the service-owned ledger, metadata session and cookie session together. */
export const bindRendererDownloads = (session: {
  readonly cookies: BrowserCookieSession
  readonly ledger: DownloadLedger
  readonly metadata: MetadataSession
}): void => {
  bound = session.ledger
  metadataBound = session.metadata
  cookiesBound = session.cookies
  publishBind()
}

/** Drop an explicit bind so a later read uses today's local maps again. */
export const releaseDownloadLedger = (): void => {
  bound = undefined
  metadataBound = undefined
  cookiesBound = undefined
  publishBind()
}

export const recordsRevisionAtom = atom(0)
export const liveRevisionAtom = atom(0)
export const metadataRevisionAtom = atom(0)
export const cookiesRevisionAtom = atom(0)

/** Bump the projection and run playlist cleanup only when the ledger returned the caller's array. */
export const publishLedgerWrite = (get: Getter, set: Setter, write: LedgerWrite): void => {
  if (write.records) {
    set(recordsRevisionAtom, get(recordsRevisionAtom) + 1)
  }
  if (write.live) {
    set(liveRevisionAtom, get(liveRevisionAtom) + 1)
  }
  if (write.playlist !== undefined) {
    set(removePlaybackPlaylistItemsAtom, write.playlist)
  }
}
