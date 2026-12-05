import * as native from './TranscriptFollow.model'
export const WHEEL_PAUSE_THRESHOLD_PX = native.WHEEL_PAUSE_THRESHOLD_PX
export const FOLLOW_VISIBILITY_PADDING_PX = native.FOLLOW_VISIBILITY_PADDING_PX
export const FOLLOW_SMOOTH_MIN_MAX_PX = native.FOLLOW_SMOOTH_MIN_MAX_PX
export const SEEK_JUMP_MS = native.SEEK_JUMP_MS
export type FollowResumeDirection = native.FollowResumeDirection
export const prefersReducedMotion = native.prefersReducedMotion
export const needsFollowScroll = (
  list: HTMLElement,
  node: HTMLElement,
  padding = FOLLOW_VISIBILITY_PADDING_PX
) => native.needsFollowScroll(list, node, padding)
export const getCenteredScrollTop = native.getCenteredScrollTop
export const followResumeDirectionFromScroll = native.followResumeDirectionFromScroll
export const followResumeDirection = native.followResumeDirection
export const followResumeDirectionFromRange = native.followResumeDirectionFromRange
export const followResumeDirectionFromDelta = native.followResumeDirectionFromDelta
export const followScrollSuppressMs = native.followScrollSuppressMs
export const followScrollBehavior = native.followScrollBehavior
export const isSeekJump = (previousMs: number, nextMs: number, threshold = SEEK_JUMP_MS) =>
  native.isSeekJump(previousMs, nextMs, threshold)
export const scrollListToOffset = (
  list: HTMLElement,
  top: number,
  behavior: ScrollBehavior = 'auto'
) => native.scrollListToOffset(list, top, behavior)
export const scrollListToCenteredNode = (
  list: HTMLElement,
  node: HTMLElement,
  behavior: ScrollBehavior = 'auto'
) => native.scrollListToCenteredNode(list, node, behavior)
export const shouldPauseFollowFromWheel = (
  deltaY: number,
  accumulated: { value: number },
  threshold = WHEEL_PAUSE_THRESHOLD_PX
) => native.shouldPauseFollowFromWheel(deltaY, accumulated, threshold)
export const isScrollbarPointerDown = native.isScrollbarPointerDown
