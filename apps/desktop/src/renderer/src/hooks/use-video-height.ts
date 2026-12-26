import { useEffect, useState } from 'react'
import { toLocalFileSrc } from '../lib/local-file-src'

/** Height of a saved video in pixels, or undefined while unknown and for files without video. */
export const useVideoHeight = (filePath: string | null | undefined): number | undefined => {
  const [height, setHeight] = useState<number>()

  useEffect(() => {
    setHeight(undefined)
    if (!filePath) {
      return
    }
    const video = document.createElement('video')
    const readHeight = () => setHeight(video.videoHeight || undefined)
    video.preload = 'metadata'
    video.addEventListener('loadedmetadata', readHeight)
    video.src = toLocalFileSrc(filePath)
    return () => {
      video.removeEventListener('loadedmetadata', readHeight)
      video.removeAttribute('src')
      video.load()
    }
  }, [filePath])

  return height
}
