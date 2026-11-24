import { useEffect, useState } from 'react'
import { ipcServices } from '../lib/ipc'
import type { LocalPosterInput } from '../lib/local-poster-input'
import {
  bindRendererDownloads as bindRendererDownloadsRegistration,
  documentRendererDownloadClients as documentRendererDownloadClientsRegistration,
  releaseRendererDownloads as releaseRendererDownloadsRegistration,
  rendererDownloadClients
} from './renderer-download-clients'

export const bindRendererDownloads = bindRendererDownloadsRegistration
export const releaseRendererDownloads = releaseRendererDownloadsRegistration
export const documentRendererDownloadClients = documentRendererDownloadClientsRegistration

/**
 * Poster rendered from the media a task saved. gallery-dl routes (OnlyFans,
 * TikTok photos, VSCO, Threads) carry no thumbnail URL, so without this their
 * rows stay blank forever even once the file is on disk.
 *
 * Unbound, the request is `ipcServices.thumbnail.getLocalPoster({ directory, filePath })`.
 *
 * @param input Saved file and/or output directory; both empty disables it.
 */
export const useLocalPoster = (input: LocalPosterInput | null): string | undefined => {
  const [poster, setPoster] = useState<string | undefined>()
  const filePath = input?.filePath ?? null
  const directory = input?.directory ?? null

  useEffect(() => {
    if (!(filePath || directory)) {
      setPoster(undefined)
      return
    }
    let active = true
    const request = { directory, filePath }
    const clients = rendererDownloadClients()
    const pending = clients
      ? clients.localPoster(request)
      : ipcServices.thumbnail.getLocalPoster(request)
    void pending
      .then((url) => {
        if (active) {
          setPoster(url ?? undefined)
        }
      })
      .catch(() => {
        if (active) {
          setPoster(undefined)
        }
      })
    return () => {
      active = false
    }
  }, [directory, filePath])

  return poster
}
