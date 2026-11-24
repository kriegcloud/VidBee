import { atom, type Getter, type Setter } from 'jotai'
import { type DownloadLedger, type LedgerWrite, makeDownloadLedger } from './DownloadLedger.model'
import { removePlaybackPlaylistItemsAtom } from './transcript-playlist'

let probed = false
let bound: DownloadLedger | undefined
const bindResets: Array<() => void> = []

/** Return the strict ledger when this document has an RPC bridge or a test bound one. */
export const ledgerIfBridged = (): DownloadLedger | undefined => {
  if (!probed) {
    probed = true
    if (typeof window !== 'undefined' && window.vidbeeRpc != null) {
      bound = makeDownloadLedger()
    }
  }
  return bound
}

/** Clear a projection cache whenever a ledger is bound. */
export const onLedgerBind = (reset: () => void): void => {
  bindResets.push(reset)
}

/** Bind one strict ledger for the remaining Jotai projection. */
export const bindDownloadLedger = (ledger: DownloadLedger): void => {
  probed = true
  bound = ledger
  for (const reset of bindResets) {
    reset()
  }
}

export const recordsRevisionAtom = atom(0)
export const liveRevisionAtom = atom(0)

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
