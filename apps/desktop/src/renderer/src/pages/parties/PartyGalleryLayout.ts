import * as MutableHashMap from 'effect/MutableHashMap'
import * as Schema from 'effect/Schema'
import type { KeyboardEvent, RefObject } from 'react'
import { GalleryMove, tileAfterMove } from '../../lib/VideoGallery.model'

/** The item is stable even when the next update inserts files before it. */
export interface GalleryPoint {
  id: string
  offset: number
  index: number
}

function scrollPane(element: Element) {
  return element.closest('.party-page')?.parentElement
}

function visibleIn(bounds: DOMRect, tile: HTMLElement) {
  const box = tile.getBoundingClientRect()
  return box.bottom > bounds.top && box.top < bounds.bottom
}

function galleryPoint(bounds: DOMRect, tiles: HTMLElement[], chosen?: HTMLElement) {
  const tile = chosen ?? tiles.find((button) => visibleIn(bounds, button))
  if (!tile?.dataset.item) {
    return
  }
  return {
    id: tile.dataset.item,
    offset: tile.getBoundingClientRect().top - bounds.top,
    index: tiles.indexOf(tile)
  }
}

export function rememberGallery(element: Element, chosen?: HTMLElement): GalleryPoint | undefined {
  const pane = scrollPane(element)
  const list = element.closest('.party-page')?.querySelector('.party-view-content .party-gallery')
  if (!(pane && list)) {
    return
  }
  return galleryPoint(
    pane.getBoundingClientRect(),
    Array.from(list.querySelectorAll<HTMLElement>('.party-tile')),
    chosen
  )
}

export function restoreGallery(element: Element, point: GalleryPoint, focus: boolean) {
  const pane = scrollPane(element)
  const list = element.closest('.party-page')?.querySelector('.party-view-content .party-gallery')
  if (!(pane && list) || list.closest('[inert]')) {
    return false
  }
  const tiles = Array.from(list.querySelectorAll<HTMLElement>('.party-tile'))
  const tile =
    tiles.find((button) => button.dataset.item === point.id) ??
    tiles[Math.min(point.index, tiles.length - 1)]
  if (!tile) {
    return false
  }
  if (focus) {
    // Moving focus off the compact gallery heading collapses it. Measure after that change.
    tile.focus({ preventScroll: true })
  }
  const top = tile.getBoundingClientRect().top - pane.getBoundingClientRect().top
  pane.scrollTop += top - point.offset
  if (focus) {
    const box = tile.getBoundingClientRect()
    const bounds = pane.getBoundingClientRect()
    if (box.bottom <= bounds.top || box.top >= bounds.bottom) {
      tile.scrollIntoView({ block: 'nearest' })
    }
  }
  return true
}

// A normal grid keeps tab order, selection and the original list semantics. Each item
// spans enough 4px tracks for its actual picture and caption, plus a 12px gutter.
// Measure the content, never the grid area, so changing the span cannot resize the item.
export function packGallery(
  list: HTMLUListElement,
  position: RefObject<GalleryPoint | undefined> = { current: undefined }
) {
  const children = Array.from(list.querySelectorAll<HTMLElement>(':scope > li'))
  if (!children.length) {
    return
  }
  const pane = scrollPane(list)
  const tiles = Array.from(list.querySelectorAll<HTMLElement>('.party-tile'))
  const focusedTile = () => {
    const active = list.ownerDocument.activeElement
    return active && list.contains(active)
      ? active.closest('li')?.querySelector<HTMLElement>('.party-tile')
      : undefined
  }

  // By the time a layout effect cleans up, React has already changed the rows.
  // Keep the last view of the packed list so the next layout can follow the same file.
  const remember = () => {
    const bounds = pane?.getBoundingClientRect()
    if (!bounds || list.getBoundingClientRect().top >= bounds.top) {
      position.current = undefined
      return
    }
    const focused = focusedTile()
    position.current = galleryPoint(
      bounds,
      tiles,
      focused && visibleIn(bounds, focused) ? focused : undefined
    )
  }
  const place = (changes: ReadonlyArray<{ child: HTMLElement; height: number }>) => {
    // Late thumbnails can grow past their old grid tracks before we repack them.
    // Anchor the actual footer control, since scrollHeight already includes that overflow.
    const footer =
      !focusedTile() && list.dataset.packed
        ? list
            .closest('.party-page')
            ?.querySelector<HTMLElement>(
              ':is(.party-index, .party-secondary-files, .party-page-footer):is(:focus-within, :hover)'
            )
        : undefined
    const bounds = pane?.getBoundingClientRect()
    const box = footer?.getBoundingClientRect()
    const footerTop =
      box && bounds && box.top < bounds.bottom && box.bottom > bounds.top ? box.top : undefined
    if (list.dataset.packed && footerTop === undefined) {
      remember()
    }
    for (const { child, height } of changes) {
      if (height > 0) {
        child.style.gridRowEnd = `span ${Math.ceil((height + 12) / 4)}`
      }
    }
    if (changes.some(({ height }) => height > 0)) {
      list.dataset.packed = 'true'
    }
    if (pane && footer && footerTop !== undefined) {
      pane.scrollTop += footer.getBoundingClientRect().top - footerTop
    } else if (position.current) {
      restoreGallery(list, position.current, false)
    }
    remember()
  }
  place(children.map((child) => ({ child, height: child.getBoundingClientRect().height })))
  pane?.addEventListener('scroll', remember, { passive: true })
  list.addEventListener('focusin', remember)
  list.addEventListener('focusout', remember)
  // Writing a grid span in the observer can resize another observed frame
  // during the same delivery. Batch only changed spans at the next paint.
  // A node can contain an entire React fiber tree. Hash only the stable file ID.
  const waiting = MutableHashMap.empty<string, HTMLElement>()
  let frame = 0
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (!(entry.target instanceof HTMLElement && entry.target.dataset.galleryId)) {
        continue
      }
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
      if (entry.target.style.gridRowEnd !== `span ${Math.ceil((height + 12) / 4)}`) {
        MutableHashMap.set(waiting, entry.target.dataset.galleryId, entry.target)
      }
    }
    if (!frame && MutableHashMap.size(waiting)) {
      frame = requestAnimationFrame(() => {
        frame = 0
        place(
          Array.from(waiting, ([, child]) => ({
            child,
            height: child.getBoundingClientRect().height
          }))
        )
        MutableHashMap.clear(waiting)
      })
    }
  })
  for (const child of children) {
    observer.observe(child)
  }
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    pane?.removeEventListener('scroll', remember)
    list.removeEventListener('focusin', remember)
    list.removeEventListener('focusout', remember)
    delete list.dataset.packed
    for (const child of children) {
      child.style.removeProperty('grid-row-end')
    }
  }
}

// Another width moves every picture to another row, in both layouts. Follow the focused one
// if it was on screen, but never pull back a picture that someone scrolled away from.
export function followFocus(list: HTMLUListElement) {
  let onScreen = false
  let width = list.clientWidth
  let frame = 0
  // The browser reports this after the resize, so it still has the answer of the frame before.
  const sight = new IntersectionObserver((entries) => {
    onScreen = entries.at(-1)?.isIntersecting ?? false
  })
  const watch = () => {
    sight.disconnect()
    onScreen = false
    const tile = document.activeElement
    if (tile?.matches('.party-tile') && list.contains(tile)) {
      sight.observe(tile)
    }
  }
  const observer = new ResizeObserver(() => {
    if (list.clientWidth === width) {
      return
    }
    width = list.clientWidth
    const tile = document.activeElement
    // While someone drags the window edge, a scroll can still be waiting for the last width.
    if (!((onScreen || frame) && tile?.matches('.party-tile') && list.contains(tile))) {
      return
    }
    cancelAnimationFrame(frame)
    // Masonry packs the new heights in the next frame. Scroll once they are in place.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = 0
        if (document.activeElement === tile) {
          tile.scrollIntoView({ block: 'nearest' })
          onScreen = true
        }
      })
    })
  })
  observer.observe(list)
  list.addEventListener('focusin', watch)
  watch()
  return () => {
    list.removeEventListener('focusin', watch)
    observer.disconnect()
    sight.disconnect()
    cancelAnimationFrame(frame)
  }
}

// Derive geometry only on a navigation key. The shared video gallery already
// knows how to find a neighbour across columns of unequal height.
export function moveInGallery(event: KeyboardEvent<HTMLUListElement>) {
  if (
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.defaultPrevented ||
    !(event.target instanceof HTMLButtonElement) ||
    !Schema.is(GalleryMove)(event.key)
  ) {
    return
  }
  const list = event.currentTarget
  const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('.party-tile'))
  const from = buttons.indexOf(event.target)
  if (from < 0) {
    return
  }
  const boxes = buttons.map((button) => button.getBoundingClientRect())
  const lefts = boxes
    .map((box) => box.left)
    .filter((left, index, all) => all.indexOf(left) === index)
    .sort((a, b) => a - b)
  const columns = lefts.map((): number[] => [])
  const tiles = boxes.map(({ left, top, width, height }, index) => {
    const column = lefts.indexOf(left)
    columns[column]?.push(index)
    return { column, top, left, width, height, path: buttons[index]?.dataset.item ?? '' }
  })
  const next = tileAfterMove({
    from,
    layout: { columns, tiles, height: list.clientHeight },
    move: event.key,
    page: scrollPane(list)?.clientHeight ?? window.innerHeight
  })
  event.preventDefault()
  buttons[next]?.focus()
}
