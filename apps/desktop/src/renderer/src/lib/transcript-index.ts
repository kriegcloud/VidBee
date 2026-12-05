import { dual } from "effect/Function";

/**
 *
 * **Example** (Describe an interval in milliseconds)
 *
 * ```ts
 * import type { TimedRange } from "./transcript-index.js"
 * export const range: TimedRange = { startMs: 0, endMs: 1000 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TimedRange {
  endMs: number;
  startMs: number;
}

/**
 * Return the index of the segment at `timeMs`, or the next upcoming one.
 *
 * **Example** (Find the first upcoming segment during a gap)
 *
 * ```ts
 * import { segmentIndexAtTime } from "./transcript-index.js"
 * segmentIndexAtTime([{ startMs: 2000, endMs: 3000 }], 1000) // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const segmentIndexAtTime: {
  (timeMs: number): <T extends TimedRange>(segments: readonly T[]) => number;
  <T extends TimedRange>(segments: readonly T[], timeMs: number): number;
} = dual(2, <T extends TimedRange>(segments: readonly T[], timeMs: number): number => {
  if (segments.length === 0 || !Number.isFinite(timeMs)) {
    return -1;
  }
  let low = 0;
  let high = segments.length - 1;
  let lastStarted = -1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const startMs = segments[mid]?.startMs ?? 0;
    if (startMs <= timeMs) {
      lastStarted = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (lastStarted >= 0) {
    const current = segments[lastStarted];
    if (current !== undefined && timeMs < current.endMs) {
      return lastStarted;
    }
  }
  const upcoming = lastStarted + 1;
  return upcoming < segments.length ? upcoming : -1;
});

/**
 * Return the segment whose range contains `timeMs`, or the next upcoming one.
 *
 * **Example** (Read the segment at an empty location)
 *
 * ```ts
 * import { segmentAtTime } from "./transcript-index.js"
 * segmentAtTime([], 0) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const segmentAtTime: {
  (timeMs: number): <T extends TimedRange>(segments: readonly T[]) => T | null;
  <T extends TimedRange>(segments: readonly T[], timeMs: number): T | null;
} = dual(2, <T extends TimedRange>(segments: readonly T[], timeMs: number): T | null => {
  const index = segmentIndexAtTime(segments, timeMs);
  return index >= 0 ? (segments[index] ?? null) : null;
});
