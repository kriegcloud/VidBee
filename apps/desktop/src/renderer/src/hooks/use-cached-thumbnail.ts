import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import { useEffect, useState } from 'react'
import { logger } from '../lib/logger'
import { classifyThumbnailUrl } from './RendererDownload.program'
import { loadThumbnailPathForHook } from './renderer-download-clients'

/**
 * Resolve a thumbnail to a renderer-safe local URL via the main-process cache.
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
        const localUrl = await loadThumbnailPathForHook(url ?? '')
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
