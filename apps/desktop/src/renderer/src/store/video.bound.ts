import i18n from 'i18next'
import { atom } from 'jotai'
import { ipcServices } from '../lib/ipc'
import { metadataIfBridged, metadataRevisionAtom } from './RendererBinding.atoms'

const bump = (
  set: (next: typeof metadataRevisionAtom, value: number) => void,
  get: (next: typeof metadataRevisionAtom) => number
) => {
  set(metadataRevisionAtom, get(metadataRevisionAtom) + 1)
}

/** Fetch into the bound metadata session. Publishing is that session's one publish. */
export const fetchVideoInfoAtom = atom(null, async (get, set, url: string) => {
  const session = metadataIfBridged()
  if (session === undefined) {
    return
  }
  const requestId = session.beginRequest()
  session.beginLoading()
  bump(set, get)
  try {
    const result = await ipcServices.download.getVideoInfoWithCommand(url)
    session.publish(requestId, result, url, i18n.t('errors.fetchInfoFailed'))
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Failed to fetch video info'
    session.fail(requestId, errorMessage)
  } finally {
    session.finish(requestId)
    bump(set, get)
  }
})

/** Clear the bound metadata session and refresh the projection. */
export const clearVideoInfoAtom = atom(null, (get, set) => {
  const session = metadataIfBridged()
  if (session === undefined) {
    return
  }
  session.clear()
  bump(set, get)
})
