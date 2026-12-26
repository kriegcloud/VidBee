import { type PointerEvent, useRef } from 'react'

/** How far, in pixels, a held button must be drawn over the menu for its release to choose an entry. */
const DRAWN = 8

/**
 * Keeps the release of the press that opened a context menu from choosing an entry.
 *
 * Linux and macOS open the menu while the button is still down. A menu that has little room below
 * the pointer is moved up and lies under it while it slides in, and Radix chooses the entry on
 * which a button comes up. A held button that is drawn onto an entry still chooses it.
 */
export function useOpeningPress<T extends HTMLElement>() {
  const start = useRef<{ menu: T; x: number; y: number } | null>(null)
  const onPointerMoveCapture = (event: PointerEvent<T>) => {
    if (start.current?.menu !== event.currentTarget) {
      start.current = { menu: event.currentTarget, x: event.clientX, y: event.clientY }
    }
  }
  const onPointerUpCapture = (event: PointerEvent<T>) => {
    const from = start.current
    const isDrawn =
      from?.menu === event.currentTarget &&
      Math.hypot(event.clientX - from.x, event.clientY - from.y) >= DRAWN
    if (!isDrawn) {
      // Radix leaves a release alone that is already handled. A click in the menu is its own event.
      event.preventDefault()
    }
  }
  return { onPointerMoveCapture, onPointerUpCapture }
}
