import type { MouseEvent } from 'react'
import { contextMenuClientPoint } from './LocalFiles.model'

/**
 * Open the nearest Radix context menu from a left click, as if the user right-clicked.
 */
export const openContextMenuFromClick = (event: MouseEvent<HTMLElement>): void => {
  event.preventDefault()
  event.stopPropagation()
  const point = contextMenuClientPoint(event.currentTarget.getBoundingClientRect())
  event.currentTarget.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: point.clientX,
      clientY: point.clientY
    })
  )
}
