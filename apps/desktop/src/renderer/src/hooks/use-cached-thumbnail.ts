import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import { useEffect, useState } from 'react'
import { ipcServices } from '../lib/ipc'
import { logger } from '../lib/logger'
import { classifyThumbnailUrl } from './RendererDownload.program'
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
 * Resolve a thumbnail to a renderer-safe local URL via the main-process cache.
 * Unbound, a remote URL calls `ipcServices.thumbnail.getThumbnailPath(url)`.
 */
export const useCachedThumbnail = (url?: string | null): string | undefined => {
  const [cachedUrl, setCachedUrl] = useState<string | undefined>()

  useEffect(() => {
    let isActive = true
    const kind = classifyThumbnailUrl(url, APP_PROTOCOL_SCHEME)

    if (kind === 'empty' || kind === 'blob') {
      setCachedUrl(undefined)
      return
    }

    if (kind === 'local') {
      setCachedUrl(url ?? undefined)
      return
    }

    setCachedUrl(undefined)

    const loadThumbnail = async () => {
      try {
        const clients = rendererDownloadClients()
        const localUrl = clients
          ? await clients.thumbnailPath(url)
          : await ipcServices.thumbnail.getThumbnailPath(url)
        if (!isActive) {
          return
        }
        setCachedUrl(localUrl ?? undefined)
      } catch (error) {
        logger.error('Failed to load cached thumbnail:', error)
        if (!isActive) {
          return
        }
        setCachedUrl(undefined)
      }
    }

    void loadThumbnail()

    return () => {
      isActive = false
    }
  }, [url])

  return cachedUrl
}
