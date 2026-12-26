import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  type GalleryLayout,
  type GallerySort,
  type GalleryTile,
  type GalleryVideo,
  layoutVideos,
  tilesBetween
} from '../lib/VideoGallery.model'

/** The mounted tiles change once per so many pixels, not with every scroll event. */
const BAND_PX = 200
/** Tiles this far outside the view are mounted, so their pictures are there in time. */
const OVERSCAN_PX = 600
/** Space above the first tile and below a tile that was scrolled into view. */
const EDGE_PX = 4

/** The very top is a band of its own. */
const bandOf = (top: number): number => Math.ceil(top / BAND_PX)

/** How much of the view a whole tile can fill. `reveal` does not scroll to a tile that ends within it. */
const roomIn = (height: number): number => height - 2 * EDGE_PX

/** The first tile that is wholly in this part of the gallery, or else the one that shows the most of its height there. */
const firstBetween = (
  layout: GalleryLayout,
  part: { readonly bottom: number; readonly top: number },
  isWanted: (tile: GalleryTile) => boolean = () => true
): number | null => {
  const inPart = tilesBetween(layout, part).filter((place) => isWanted(layout.tiles[place]))
  const shown = (place: number): number => {
    const { height, top } = layout.tiles[place]
    return Math.min(top + height, part.bottom) - Math.max(top, part.top)
  }
  const whole = inPart.find((place) => shown(place) === layout.tiles[place].height)
  return whole ?? inPart.toSorted((left, right) => shown(right) - shown(left))[0] ?? null
}

interface GalleryViewOptions {
  readonly active: boolean
  /** Names the order, the filter, the source and the direction. A new one deals the tiles anew and starts at the top. */
  readonly deal: string
  /** The first video is at the right, as the text begins there. */
  readonly rightToLeft: boolean
  readonly sort: GallerySort
  readonly tileWidth: number
  readonly videos: readonly GalleryVideo[]
}

/** Lays a gallery out in the space it has and mounts only the tiles around the view. */
export const useGalleryView = ({
  active,
  deal,
  rightToLeft,
  sort,
  tileWidth,
  videos
}: GalleryViewOptions) => {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  /** Width of the tiles and height of the view. Without a width there is nothing to lay out yet. */
  const [size, setSize] = useState({ height: 0, width: 0 })
  const [band, setBand] = useState(0)
  /** The layout on screen. The next one keeps its columns. */
  const drawn = useRef<{ readonly deal: string; readonly layout: GalleryLayout } | null>(null)
  /** Kept outside the element, because it reports 0 while it is not displayed. */
  const scrollTop = useRef(0)
  /** The tile that stays in place, and how much of it was above the view when the size began to change. */
  const held = useRef<{ readonly above: number; readonly path: string } | null>(null)

  const layout = useMemo(
    () =>
      layoutVideos({
        previous: drawn.current?.deal === deal ? drawn.current.layout : null,
        rightToLeft,
        sort,
        tileWidth,
        videos: size.width > 0 ? videos : [],
        width: size.width
      }),
    [deal, rightToLeft, size.width, sort, tileWidth, videos]
  )
  // The view begins somewhere between these two. At the very top of the gallery they are the same.
  const lowest = band * BAND_PX
  const highest = Math.max(lowest - BAND_PX, 0)
  const visible = useMemo(
    () =>
      tilesBetween(layout, {
        bottom: lowest + size.height + OVERSCAN_PX,
        top: highest - OVERSCAN_PX
      }),
    [highest, layout, lowest, size.height]
  )

  /** The tile for Tab: the first one that is in view, wherever in its band the view begins. */
  const first = useMemo(
    () =>
      firstBetween(layout, { bottom: highest + roomIn(size.height), top: lowest }) ??
      firstBetween(layout, { bottom: lowest + size.height, top: highest }) ??
      0,
    [highest, layout, lowest, size.height]
  )

  const moveTo = useCallback((top: number) => {
    const scroller = scrollerRef.current
    scrollTop.current = top
    if (scroller && scroller.clientHeight > 0) {
      scroller.scrollTop = top
      // The element limits and rounds the value.
      scrollTop.current = scroller.scrollTop
    }
    setBand(bandOf(scrollTop.current))
  }, [])

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const grid = gridRef.current
    if (!(scroller && grid)) {
      return
    }
    const measure = () => {
      const next = { height: scroller.clientHeight, width: grid.clientWidth }
      // A hidden gallery has no size. It keeps the last one.
      if (next.width > 0) {
        setSize((current) =>
          current.width === next.width && current.height === next.height ? current : next
        )
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  // Runs before the paint, so tiles that move above the view do not push it.
  useLayoutEffect(() => {
    const before = drawn.current
    drawn.current = { deal, layout }
    if (before === null || before.layout === layout) {
      return
    }
    if (before.deal !== deal) {
      held.current = null
      moveTo(0)
      return
    }
    const top = scrollTop.current
    // At the top, new videos should come into view.
    if (top === 0) {
      return
    }
    const find = (path: string | undefined) => layout.tiles.find((tile) => tile.path === path)
    if (!find(held.current?.path)) {
      const first = tilesBetween(before.layout, { bottom: top + size.height, top })
        .map((index) => before.layout.tiles[index])
        .find((tile) => find(tile.path))
      held.current = first ? { above: (top - first.top) / first.height, path: first.path } : null
    }
    const tile = find(held.current?.path)
    if (tile && held.current) {
      moveTo(tile.top + held.current.above * tile.height)
    }
  }, [deal, layout, moveTo, size.height])

  useLayoutEffect(() => {
    if (active) {
      moveTo(scrollTop.current)
    }
  }, [active, moveTo])

  /** The part of the gallery that is in view just now. */
  const viewNow = () => ({
    bottom: scrollTop.current + roomIn(size.height),
    top: scrollTop.current
  })

  return {
    first,
    /** The first of the tiles in view, or of some of them, just now. `first` is right only for the whole band. */
    firstInView: (isWanted?: (tile: GalleryTile) => boolean): GalleryTile | null => {
      const place = firstBetween(layout, viewNow(), isWanted)
      return place === null ? null : layout.tiles[place]
    },
    gridRef,
    layout,
    /** Follows the scroller. True when a person moved it, and not the gallery itself. */
    onScroll: (): boolean => {
      const scroller = scrollerRef.current
      // Its own moves are known already, and a hidden element has no place.
      if (!scroller || scroller.clientHeight === 0 || scroller.scrollTop === scrollTop.current) {
        return false
      }
      held.current = null
      scrollTop.current = scroller.scrollTop
      setBand(bandOf(scroller.scrollTop))
      return true
    },
    pageHeight: size.height,
    /** Places of the tiles that reach into the view just now, in the order of the videos. */
    placesInView: (): readonly number[] => tilesBetween(layout, viewNow()),
    /**
     * Scroll no further than needed to show the whole tile, or its upper end when it is too high.
     * One that fills the view already stays, except in the top row: the gallery begins at its upper end.
     * `covered` is the height at the lower end of the view that something else lies over.
     */
    reveal: (index: number, covered = 0) => {
      const tile = layout.tiles[index]
      if (!tile) {
        return
      }
      const room = roomIn(size.height - covered)
      const lower = tile.top + tile.height
      const fills = tile.top <= scrollTop.current && lower >= scrollTop.current + room
      if (fills && tile.top > 0) {
        return
      }
      if (tile.top < scrollTop.current || tile.height > room) {
        held.current = null
        moveTo(tile.top)
      } else if (lower > scrollTop.current + room) {
        held.current = null
        moveTo(lower - room)
      }
    },
    scrollerRef,
    visible
  }
}
