import { useVirtualizer } from '@tanstack/react-virtual'
import type { SubscriptionFeedEntry } from '@vidbee/subscriptions-core/feed-items'
import type { SubscriptionFeedItem } from '@vidbee/subscriptions-core/types'
import * as A from 'effect/Array'
import { dual } from 'effect/Function'
import * as O from 'effect/Option'
import * as Str from 'effect/String'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

const hex4 = (code: number): string => {
  const hex = code.toString(16)
  if (hex.length === 1) return `000${hex}`
  if (hex.length === 2) return `00${hex}`
  if (hex.length === 3) return `0${hex}`
  return hex
}

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

/** Quote one row-key part by UTF-16 code unit, the way JSON.stringify quotes a string. */
const jsonKeyPart = (value: string | undefined): string => {
  if (value === undefined) return 'null'
  let encoded = '"'
  let index = 0
  while (index < value.length) {
    const code = O.getOrUndefined(Str.charCodeAt(value, index))
    if (code === undefined) break
    const next = O.getOrUndefined(Str.charCodeAt(value, index + 1))
    if (isHighSurrogate(code)) {
      if (next !== undefined && isLowSurrogate(next)) {
        encoded += String.fromCharCode(code, next)
        index += 2
        continue
      }
      encoded += `\\u${hex4(code)}`
      index += 1
      continue
    }
    if (isLowSurrogate(code)) {
      encoded += `\\u${hex4(code)}`
      index += 1
      continue
    }
    if (code === 0x22) encoded += '\\"'
    else if (code === 0x5c) encoded += '\\\\'
    else if (code === 0x08) encoded += '\\b'
    else if (code === 0x0c) encoded += '\\f'
    else if (code === 0x0a) encoded += '\\n'
    else if (code === 0x0d) encoded += '\\r'
    else if (code === 0x09) encoded += '\\t'
    else if (code < 0x20) encoded += `\\u${hex4(code)}`
    else encoded += String.fromCharCode(code)
    index += 1
  }
  return `${encoded}"`
}

/** Formats a column count the way JSON.stringify formats a number, including non-finite values. */
const jsonColumn = (columns: number): string => (Number.isFinite(columns) ? String(columns) : 'null')

/**
 * Builds the virtual-row key `JSON.stringify([columns, subscriptionId, itemId])` would build.
 * A non-finite column is `null`.
 *
 * **Example** (Escape an unpaired surrogate)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { subscriptionGridRowKey } from "./subscription-virtual-grid.tsx"
 *
 * strictEqual(subscriptionGridRowKey(2, "\ud800", "\udfff"), '[2,"\\ud800","\\udfff"]')
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const subscriptionGridRowKey: {
  (columns: number, subscriptionId: string | undefined, itemId: string | undefined): string
  (subscriptionId: string | undefined, itemId: string | undefined): (columns: number) => string
} = dual(
  3,
  (columns: number, subscriptionId: string | undefined, itemId: string | undefined): string =>
    `[${jsonColumn(columns)},${jsonKeyPart(subscriptionId)},${jsonKeyPart(itemId)}]`
)

const GRID_GAP = 16
const TITLE_HEIGHT_ESTIMATE = 64
const OVERSCAN_ROWS = 3

interface SubscriptionSource {
  id: string
  items?: SubscriptionFeedItem[]
}

interface SubscriptionVisibleRange {
  startIndex: number
  endIndex: number
}

interface SubscriptionVirtualGridProps<TSubscription extends SubscriptionSource> {
  entries: SubscriptionFeedEntry<TSubscription>[]
  viewport: HTMLDivElement | null
  renderEntry: (entry: SubscriptionFeedEntry<TSubscription>) => ReactNode
  onVisibleRangeChange?: (range: SubscriptionVisibleRange) => void
}

/** Render measured responsive rows while mounting only the viewport and nearby cards. */
export function SubscriptionVirtualGrid<TSubscription extends SubscriptionSource>({
  entries,
  viewport,
  renderEntry,
  onVisibleRangeChange
}: SubscriptionVirtualGridProps<TSubscription>) {
  const gridRef = useRef<HTMLDivElement>(null)
  const [geometry, setGeometry] = useState({ columns: 1, width: 0, scrollMargin: 0 })
  const { columns, width, scrollMargin } = geometry
  /** Keep measurements stable across scroll renders and distinguish repeated GUIDs by source. */
  const getRowKey = useCallback(
    (index: number) => {
      const entry = entries[index * columns]
      return subscriptionGridRowKey(columns, entry?.subscription.id, entry?.item.id)
    },
    [columns, entries]
  )
  const virtualizer = useVirtualizer({
    count: Math.ceil(entries.length / columns),
    getScrollElement: () => viewport,
    getItemKey: getRowKey,
    estimateSize: () =>
      ((width - GRID_GAP * (columns - 1)) / columns) * (9 / 16) + TITLE_HEIGHT_ESTIMATE,
    gap: GRID_GAP,
    overscan: OVERSCAN_ROWS,
    scrollMargin,
    useFlushSync: false
  })

  useLayoutEffect(() => {
    const grid = gridRef.current
    if (grid === null || viewport === null) {
      return
    }
    /** Read the CSS breakpoint and content offset from this grid's own scroll viewport. */
    const measure = () => {
      const rect = grid.getBoundingClientRect()
      const next = {
        columns: Number.parseInt(getComputedStyle(grid).getPropertyValue('--rss-columns'), 10) || 1,
        width: rect.width,
        scrollMargin: rect.top - viewport.getBoundingClientRect().top + viewport.scrollTop
      }
      setGeometry((current) =>
        current.columns === next.columns &&
        current.width === next.width &&
        current.scrollMargin === next.scrollMargin
          ? current
          : next
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [viewport])

  useLayoutEffect(() => {
    // A channel change remounts this grid; feed refreshes keep the current position.
    viewport?.scrollTo({ top: 0 })
  }, [viewport])

  useLayoutEffect(() => {
    // Previously measured title heights belong to the previous card width.
    if (width > 0 && columns > 0) {
      virtualizer.measure()
    }
  }, [columns, width, virtualizer])

  const rows = virtualizer.getVirtualItems()
  const startIndex = (rows[0]?.index ?? 0) * columns
  const endIndex = Math.min(entries.length, ((rows.at(-1)?.index ?? -1) + 1) * columns)
  useEffect(() => {
    onVisibleRangeChange?.({ startIndex, endIndex })
  }, [endIndex, onVisibleRangeChange, startIndex])

  return (
    <div
      className="relative w-full [--rss-columns:1] md:[--rss-columns:2] lg:[--rss-columns:3] xl:[--rss-columns:4]"
      data-subscription-grid=""
      ref={gridRef}
      style={{ height: virtualizer.getTotalSize() }}
    >
      {A.map(rows, (row) => (
        <div
          data-index={row.index}
          key={row.key}
          ref={virtualizer.measureElement}
          style={{
            display: 'grid',
            gap: GRID_GAP,
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            left: 0,
            position: 'absolute',
            top: 0,
            transform: `translateY(${row.start - scrollMargin}px)`,
            width: '100%'
          }}
        >
          {A.map(entries.slice(row.index * columns, (row.index + 1) * columns), renderEntry)}
        </div>
      ))}
    </div>
  )
}
