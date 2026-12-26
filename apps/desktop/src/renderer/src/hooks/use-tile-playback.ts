import {
  type FocusEvent,
  type PointerEvent,
  useCallback,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import type { GalleryLayout } from '../lib/VideoGallery.model'

/** Crossing the gallery with the pointer passes many tiles, and only a stop on one should start it. */
const REST_MS = 200
/** A scroll sends events in a row. A pause this long is its end. */
const SCROLL_END_MS = 120

/** Path of the video whose tile holds an element. */
export const videoPathAt = (target: EventTarget | null): string | null =>
  (target instanceof Element &&
    target.closest<HTMLElement>('[data-video-path]')?.dataset.videoPath) ||
  null

const focusedTile = (element: Element | null): string | null =>
  element?.matches('[data-video-path]:focus-visible') ? videoPathAt(element) : null

interface Point {
  readonly x: number
  readonly y: number
}

const tileInUse = (pointer: Point | null): string | null =>
  pointer
    ? videoPathAt(document.elementFromPoint(pointer.x, pointer.y))
    : focusedTile(document.activeElement)

/**
 * Picks the one tile that plays: the one under the resting pointer, or the one with the keyboard focus.
 * Nothing plays while `enabled` is false. Afterwards the next movement starts it again.
 */
export const useTilePlayback = (enabled: boolean, layout: GalleryLayout) => {
  const [playing, setPlaying] = useState<string | null>(null)
  /** The tile that plays or is about to. */
  const target = useRef<string | null>(null)
  /** The place of the pointer while it is over the gallery. */
  const pointer = useRef<Point | null>(null)
  const settled = useRef(layout)
  const startTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const scrollTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const aim = useCallback((path: string | null) => {
    clearTimeout(startTimer.current)
    target.current = path
    setPlaying((current) => (current === path ? current : null))
    if (path !== null) {
      startTimer.current = setTimeout(() => {
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          setPlaying(path)
        }
      }, REST_MS)
    }
  }, [])

  const stop = useCallback(() => {
    clearTimeout(scrollTimer.current)
    aim(null)
  }, [aim])

  // Before the paint, so the file is free when the player or the trash takes it.
  useLayoutEffect(() => {
    if (!enabled) {
      return
    }
    const onVisibility = () => {
      if (document.hidden) {
        stop()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }, [enabled, stop])

  // A filter, another order or another size puts another tile under a pointer that does not move.
  useLayoutEffect(() => {
    if (settled.current === layout) {
      return
    }
    settled.current = layout
    const path = tileInUse(pointer.current)
    if (enabled && path !== target.current) {
      aim(path)
    }
  }, [aim, enabled, layout])

  return {
    onBlur: () => {
      if (pointer.current === null) {
        aim(null)
      }
    },
    onFocus: (event: FocusEvent) => {
      const path = focusedTile(event.target)
      if (enabled && path !== null) {
        pointer.current = null
        aim(path)
      }
    },
    onPointerLeave: () => {
      pointer.current = null
      aim(null)
    },
    onPointerMove: (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        return
      }
      pointer.current = { x: event.clientX, y: event.clientY }
      const path = videoPathAt(event.target)
      if (enabled && path !== target.current) {
        aim(path)
      }
    },
    /** Nothing starts during a scroll, and a tile that leaves the pointer stops. */
    onScroll: () => {
      clearTimeout(startTimer.current)
      clearTimeout(scrollTimer.current)
      if (!enabled) {
        return
      }
      if (playing !== null && tileInUse(pointer.current) !== playing) {
        aim(null)
      }
      scrollTimer.current = setTimeout(() => aim(tileInUse(pointer.current)), SCROLL_END_MS)
    },
    playing: enabled ? playing : null
  }
}
