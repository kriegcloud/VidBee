import { useEffect, useState } from 'react'
import type { LocalPosterInput } from '../lib/local-poster-input'
import { loadLocalPosterForHook } from './renderer-download-clients'

/**
 * Poster rendered from the media a task saved. gallery-dl routes (OnlyFans,
 * TikTok photos, VSCO, Threads) carry no thumbnail URL, so without this their
 * rows stay blank forever even once the file is on disk.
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
    void loadLocalPosterForHook({ directory, filePath })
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
