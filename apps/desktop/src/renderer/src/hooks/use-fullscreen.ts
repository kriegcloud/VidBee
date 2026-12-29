import { useSyncExternalStore } from 'react'

const watchFullscreen = (notify: () => void) => {
  document.addEventListener('fullscreenchange', notify)
  return () => document.removeEventListener('fullscreenchange', notify)
}
const readFullscreen = () => document.fullscreenElement

/** The element that fills the screen, or null. */
export const useFullscreen = (): Element | null =>
  useSyncExternalStore(watchFullscreen, readFullscreen)
