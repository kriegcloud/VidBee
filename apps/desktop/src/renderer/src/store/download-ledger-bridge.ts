import { dual } from 'effect/Function'
import { atom, type Getter, type Setter } from 'jotai'
import type { BrowserCookieSession } from './BrowserCookies.atoms'
import type { DownloadLedger, DownloadSnapshot, LedgerWrite } from './DownloadLedger.model'
import type { MetadataSession } from './Metadata.atoms'
import { installCookieSession, installMetadataSession } from './RendererBinding.atoms'
import { removePlaybackPlaylistItemsAtom } from './transcript-playlist'

let bound: DownloadLedger | undefined
let binding: symbol | undefined
const bindResets: Array<() => void> = []

/**
 * The strict ledger, only after an explicit bind. Seeing `window.vidbeeRpc` does not bind one:
 * production keeps today's local maps until a later lane installs the session.
 */
export const ledgerIfBridged = (): DownloadLedger | undefined => bound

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
  binding = undefined
  bound = ledger
  publishBind()
}

/** Bind the service-owned ledger, metadata session and cookie session together. */
export const bindRendererDownloads = (session: {
  readonly cookies: BrowserCookieSession
  readonly ledger: DownloadLedger
  readonly metadata: MetadataSession
}): (() => void) => {
  const owner = Symbol('renderer download projection')
  binding = owner
  bound = session.ledger
  installMetadataSession(session.metadata)
  installCookieSession(session.cookies)
  publishBind()
  return () => {
    if (binding === owner) {
      releaseDownloadLedger()
    }
  }
}

/** Drop an explicit bind so a later read uses today's local maps again. */
export const releaseDownloadLedger = (): void => {
  binding = undefined
  bound = undefined
  installMetadataSession(undefined)
  installCookieSession(undefined)
  publishBind()
}

export const recordsRevisionAtom = atom(0)
export const liveRevisionAtom = atom(0)

/** Bump the projection and run playlist cleanup only when the ledger returned the caller's array. */
export const publishLedgerWrite: {
  (set: Setter, write: LedgerWrite): (get: Getter) => void
  (get: Getter, set: Setter, write: LedgerWrite): void
} = dual(3, (get: Getter, set: Setter, write: LedgerWrite): void => {
  if (write.records) {
    set(recordsRevisionAtom, get(recordsRevisionAtom) + 1)
  }
  if (write.live) {
    set(liveRevisionAtom, get(liveRevisionAtom) + 1)
  }
  if (write.playlist !== undefined) {
    set(removePlaybackPlaylistItemsAtom, write.playlist)
  }
})

/** Publish a history snapshot into the document that accepted the read. */
export const replaceBoundHistoryAtom = atom(
  null,
  (
    get,
    set,
    input: { readonly ledger: DownloadLedger; readonly rows: readonly DownloadSnapshot[] }
  ) => publishLedgerWrite(set, input.ledger.replaceHistory(input.rows))(get)
)
