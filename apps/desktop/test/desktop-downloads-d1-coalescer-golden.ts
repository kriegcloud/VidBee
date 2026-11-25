/**
 * Emissions from legacy `createKeyedCoalescer` at `f28d553c` (see coalescer-legacy.mjs).
 *
 * **Example** (Compare strict coalescer output to base timeline)
 *
 * ```ts
 * import { goldenKeyedCoalescerTimeline } from "./desktop-downloads-d1-coalescer-golden.js"
 * goldenKeyedCoalescerTimeline[0] // => { at: 300, key: "a", value: 3 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const goldenKeyedCoalescerTimeline = [
  { at: 300, key: 'a', value: 3 },
  { at: 550, key: 'b', value: 9 },
  { at: 800, key: 'b', value: 10 }
] as const
