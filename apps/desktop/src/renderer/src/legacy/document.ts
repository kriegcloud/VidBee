import * as MutableHashSet from 'effect/MutableHashSet'
import { DesktopLogChannel } from '../../../shared/logging/DesktopLog.model'
import { makeDesktopDocument } from '../runtime/DesktopAtomRuntime.entry'
import { bindPartyDocument } from '../runtime/PartyClient.entry'

let documentOwner: ReturnType<typeof makeDesktopDocument> | undefined
let releaseDocument: (() => void) | undefined
const farewells = MutableHashSet.empty<() => void>()

/**
 * Run a callback when the page closes, while the main process can still be reached.
 *
 * A listener on the window would be too late: they run in the order in which they were added, and the
 * first one ends the connection.
 */
export const beforeDocumentCloses = (farewell: () => void): (() => void) => {
  MutableHashSet.add(farewells, farewell)
  return () => {
    MutableHashSet.remove(farewells, farewell)
  }
}

/** The document outlives React mount replay; only departure/HMR closes it. */
export const getDesktopDocument = (): ReturnType<typeof makeDesktopDocument> => {
  if (!documentOwner) {
    documentOwner = makeDesktopDocument({
      bridge: window.vidbeeRpc,
      sendLog: (entry) => window.electron.ipcRenderer.send(DesktopLogChannel, entry)
    })
    const owned = documentOwner
    const releasePartyDocument = bindPartyDocument(owned)
    const depart = () => {
      window.removeEventListener('beforeunload', depart)
      for (const farewell of farewells) {
        farewell()
      }
      releasePartyDocument()
      if (documentOwner === owned) {
        documentOwner = undefined
        releaseDocument = undefined
      }
      void owned.close()
    }
    releaseDocument = depart
    window.addEventListener('beforeunload', depart, { once: true })
    import.meta.hot?.dispose(depart)
  }
  return documentOwner
}

/** Release only the currently selected document on permanent root departure. */
export const releaseDesktopDocument = (owned: ReturnType<typeof makeDesktopDocument>) => {
  if (documentOwner === owned) {
    releaseDocument?.()
  }
}
