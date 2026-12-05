import { dual } from "effect/Function";
/** Wheel pause threshold px.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { WHEEL_PAUSE_THRESHOLD_PX } from "./TranscriptFollow.model.js"
 * export const value = WHEEL_PAUSE_THRESHOLD_PX
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const WHEEL_PAUSE_THRESHOLD_PX = 10;
/** Follow visibility padding px.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { FOLLOW_VISIBILITY_PADDING_PX } from "./TranscriptFollow.model.js"
 * export const value = FOLLOW_VISIBILITY_PADDING_PX
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const FOLLOW_VISIBILITY_PADDING_PX = 16;
/** Follow smooth min max px.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { FOLLOW_SMOOTH_MIN_MAX_PX } from "./TranscriptFollow.model.js"
 * export const value = FOLLOW_SMOOTH_MIN_MAX_PX
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const FOLLOW_SMOOTH_MIN_MAX_PX = 480;
/** Seek jump ms.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { SEEK_JUMP_MS } from "./TranscriptFollow.model.js"
 * export const value = SEEK_JUMP_MS
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const SEEK_JUMP_MS = 800;

/** Followresumedirection.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import type { FollowResumeDirection } from "./TranscriptFollow.model.js"
 * export type Value = FollowResumeDirection
 * ```
 * @category type-level
 * @since 0.0.0
 */
export type FollowResumeDirection = "up" | "down";

/** Return whether the user prefers instant scrolling over motion.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { prefersReducedMotion } from "./TranscriptFollow.model.js"
 * export const value = prefersReducedMotion
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True when `node` has left the list's padded viewport.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { needsFollowScroll } from "./TranscriptFollow.model.js"
 * export const value = needsFollowScroll
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const needsFollowScroll: {
  (node: HTMLElement, padding: number | undefined): (list: HTMLElement) => boolean;
  (list: HTMLElement, node: HTMLElement, padding: number | undefined): boolean;
} = dual(3, (list: HTMLElement, node: HTMLElement, padding = FOLLOW_VISIBILITY_PADDING_PX): boolean => {
  const listRect = list.getBoundingClientRect();
  const nodeRect = node.getBoundingClientRect();
  const top = listRect.top + padding;
  const bottom = listRect.bottom - padding;
  if (bottom <= top) {
    return false;
  }
  return nodeRect.bottom < top || nodeRect.top > bottom;
});

/** Compute the list scrollTop that vertically centers `node`.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { getCenteredScrollTop } from "./TranscriptFollow.model.js"
 * export const value = getCenteredScrollTop
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const getCenteredScrollTop: {
  (node: HTMLElement): (list: HTMLElement) => number;
  (list: HTMLElement, node: HTMLElement): number;
} = dual(2, (list: HTMLElement, node: HTMLElement): number => {
  const listRect = list.getBoundingClientRect();
  const nodeRect = node.getBoundingClientRect();
  const offset = nodeRect.top - listRect.top + list.scrollTop;
  const next = offset - (list.clientHeight - node.clientHeight) / 2;
  const max = Math.max(0, list.scrollHeight - list.clientHeight);
  return Math.min(max, Math.max(0, next));
});

/** Which way a resume jump will scroll, from current and target offsets.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { followResumeDirectionFromScroll } from "./TranscriptFollow.model.js"
 * export const value = followResumeDirectionFromScroll
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const followResumeDirectionFromScroll: {
  (targetTop: number): (currentTop: number) => FollowResumeDirection | null;
  (currentTop: number, targetTop: number): FollowResumeDirection | null;
} = dual(2, (currentTop: number, targetTop: number): FollowResumeDirection | null => {
  if (targetTop < currentTop) {
    return "up";
  }
  if (targetTop > currentTop) {
    return "down";
  }
  return null;
});

/** Which way resume will scroll to center `node` in the list.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { followResumeDirection } from "./TranscriptFollow.model.js"
 * export const value = followResumeDirection
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const followResumeDirection: {
  (node: HTMLElement): (list: HTMLElement) => FollowResumeDirection | null;
  (list: HTMLElement, node: HTMLElement): FollowResumeDirection | null;
} = dual(2, (list: HTMLElement, node: HTMLElement): FollowResumeDirection | null => {
  if (list.clientHeight <= 0) {
    return null;
  }
  return followResumeDirectionFromScroll(list.scrollTop, getCenteredScrollTop(list, node));
});

/** Which way to jump when the follow target is not mounted in the list.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { followResumeDirectionFromRange } from "./TranscriptFollow.model.js"
 * export const value = followResumeDirectionFromRange
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const followResumeDirectionFromRange: {
  (firstVisibleIndex: number, lastVisibleIndex: number): (currentIndex: number) => FollowResumeDirection | null;
  (currentIndex: number, firstVisibleIndex: number, lastVisibleIndex: number): FollowResumeDirection | null;
} = dual(
  3,
  (currentIndex: number, firstVisibleIndex: number, lastVisibleIndex: number): FollowResumeDirection | null => {
    if (currentIndex < firstVisibleIndex) {
      return "up";
    }
    if (currentIndex > lastVisibleIndex) {
      return "down";
    }
    return null;
  }
);

/** Infer jump direction from a user scroll or wheel delta.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { followResumeDirectionFromDelta } from "./TranscriptFollow.model.js"
 * export const value = followResumeDirectionFromDelta
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const followResumeDirectionFromDelta = (delta: number): FollowResumeDirection | null =>
  followResumeDirectionFromScroll(delta, 0);

/** How long to ignore scroll events after a programmatic follow jump.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { followScrollSuppressMs } from "./TranscriptFollow.model.js"
 * export const value = followScrollSuppressMs
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const followScrollSuppressMs = (behavior: ScrollBehavior): number => (behavior === "smooth" ? 800 : 120);

/** Smooth follow only for a short, already-measured hop — unless the user
 * asked (resume / search). Those keep a transition even across a long list.
 *
 * Auto-follow and enter/seek stay instant when the hop is long or estimated,
 * so opening a transcript does not ease from 0:00 to the restored playhead.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { followScrollBehavior } from "./TranscriptFollow.model.js"
 * export const value = followScrollBehavior
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const followScrollBehavior = (input: {
  distancePx?: number;
  settled: boolean;
  targetMeasured: boolean;
  userInitiated?: boolean;
  viewportPx?: number;
}): ScrollBehavior => {
  if (input.userInitiated === true && input.targetMeasured) {
    return "smooth";
  }
  const maxDistance = Math.max(FOLLOW_SMOOTH_MIN_MAX_PX, (input.viewportPx ?? 0) * 2);
  if (!(input.settled && input.targetMeasured) || (input.distancePx ?? 0) > maxDistance) {
    return "auto";
  }
  return "smooth";
};

/** True when the playhead jumped, such as a progress-bar seek.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { isSeekJump } from "./TranscriptFollow.model.js"
 * export const value = isSeekJump
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const isSeekJump: {
  (nextMs: number, threshold: number | undefined): (previousMs: number) => boolean;
  (previousMs: number, nextMs: number, threshold: number | undefined): boolean;
} = dual(
  3,
  (previousMs: number, nextMs: number, threshold = SEEK_JUMP_MS): boolean => Math.abs(nextMs - previousMs) >= threshold
);

/** Write `top` onto the captions scroller, including environments without `scrollTo`.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { scrollListToOffset } from "./TranscriptFollow.model.js"
 * export const value = scrollListToOffset
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const scrollListToOffset: {
  (top: number, behavior: ScrollBehavior | undefined): (list: HTMLElement) => void;
  (list: HTMLElement, top: number, behavior: ScrollBehavior | undefined): void;
} = dual(3, (list: HTMLElement, top: number, behavior: ScrollBehavior = "auto"): void => {
  if (typeof list.scrollTo === "function") {
    list.scrollTo({ behavior, top });
    return;
  }
  list.scrollTop = top;
});

/** Scroll only the transcript list so `node` sits in the vertical center.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { scrollListToCenteredNode } from "./TranscriptFollow.model.js"
 * export const value = scrollListToCenteredNode
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const scrollListToCenteredNode: {
  (node: HTMLElement, behavior: ScrollBehavior | undefined): (list: HTMLElement) => void;
  (list: HTMLElement, node: HTMLElement, behavior: ScrollBehavior | undefined): void;
} = dual(3, (list: HTMLElement, node: HTMLElement, behavior: ScrollBehavior = "auto"): void => {
  scrollListToOffset(list, getCenteredScrollTop(list, node), behavior);
});

/** Accumulate wheel distance and report a deliberate user scroll.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { shouldPauseFollowFromWheel } from "./TranscriptFollow.model.js"
 * export const value = shouldPauseFollowFromWheel
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const shouldPauseFollowFromWheel: {
  (accumulated: { value: number }, threshold: number | undefined): (deltaY: number) => boolean;
  (deltaY: number, accumulated: { value: number }, threshold: number | undefined): boolean;
} = dual(3, (deltaY: number, accumulated: { value: number }, threshold = WHEEL_PAUSE_THRESHOLD_PX): boolean => {
  accumulated.value += Math.abs(deltaY);
  if (accumulated.value < threshold) {
    return false;
  }
  accumulated.value = 0;
  return true;
});

/** True when a pointer down lands on the list's vertical scrollbar.
 *
 * **Example** (Transcript follow)
 * ```ts
 * import { isScrollbarPointerDown } from "./TranscriptFollow.model.js"
 * export const value = isScrollbarPointerDown
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const isScrollbarPointerDown: {
  (clientX: number): (list: HTMLElement) => boolean;
  (list: HTMLElement, clientX: number): boolean;
} = dual(2, (list: HTMLElement, clientX: number): boolean => {
  const gutter = list.offsetWidth - list.clientWidth;
  if (gutter <= 0) {
    return false;
  }
  return clientX >= list.getBoundingClientRect().right - gutter;
});
