/** @category constants */
export const PLAYBACK_BAR_HEIGHT_VAR = '--playback-bar-height'

/** @category constants */
export const PLAYBACK_BAR_FULL_VAR = '--playback-bar-full'

/** @category constants */
export const PLAYBACK_BAR_PEEK_VAR = '--playback-bar-peek'

/** @category constants */
export const PLAYBACK_BAR_HOVER_SLOP_PX = 20

/** @category constants */
export const PLAYBACK_BAR_HOVER_SLOP_VAR = '--playback-bar-hover-slop'

/** @category constants */
export const PLAYBACK_BAR_TOGGLE_MS = 240

let parkingEl: HTMLElement | null = null
let playerWrapEl: HTMLElement | null = null

/**
 * Remember the always-mounted parking lot for the live player node.
 */
export const setPlaybackParkingEl = (el: HTMLElement | null): void => {
  parkingEl = el
}

/**
 * Remember the live player wrap so route unmounts can park it first.
 */
export const setPlaybackPlayerWrapEl = (el: HTMLElement | null): void => {
  playerWrapEl = el
}

/**
 * Move a live player node into `target`, or park it without leaving the document.
 *
 * `appendChild` keeps the media element in the document so Chromium does not pause it.
 */
export const rehomePlaybackNode = (
  node: HTMLElement | null,
  target: HTMLElement | null,
  parking: HTMLElement | null
): void => {
  if (node === null) {
    return
  }
  const liveTarget = target !== null && document.contains(target) ? target : null
  const parent = liveTarget ?? parking
  if (parent === null || node.parentElement === parent) {
    return
  }
  parent.appendChild(node)
}

/**
 * Attach the live player wrap to a slot, or park it if the slot is gone.
 */
export const attachPlaybackPlayer = (target: HTMLElement | null): void => {
  rehomePlaybackNode(playerWrapEl, target, parkingEl)
}

/**
 * Pull the live player out of a slot before React removes that slot.
 */
export const parkPlaybackPlayer = (): void => {
  rehomePlaybackNode(playerWrapEl, null, parkingEl)
}

import type { PlaybackPreviousCommand as PlaybackPreviousCommandModel } from './TranscriptPlayback.model.js'
import {
  clampPlaybackRate,
  DEFAULT_AUDIO_COVER_RATIO,
  DEFAULT_PLAYBACK_RATE,
  formatPlaybackRate,
  isNowPlayingLibraryItem,
  isTranscriptDetailPath,
  isTranscriptDetailPathname,
  PLAYBACK_BAR_CONTROL_CLASS,
  PLAYBACK_BAR_HEIGHT_PX,
  PLAYBACK_BAR_PEEK_PX,
  PLAYBACK_PREVIOUS_RESTART_SECONDS,
  PLAYBACK_RATES,
  playbackBarCoverRatio,
  playbackBarReservedHeightPx,
  playbackSeekPercent,
  playbackSeekTimeFromClientX,
  resolvePlaybackPreviousCommand,
  shouldCollapsePlaybackBar,
  shouldKeepPlaybackSession,
  shouldShowPlaybackBar
} from './TranscriptPlayback.model.js'

export type PlaybackPreviousCommand = PlaybackPreviousCommandModel

export {
  clampPlaybackRate,
  DEFAULT_AUDIO_COVER_RATIO,
  DEFAULT_PLAYBACK_RATE,
  formatPlaybackRate,
  isNowPlayingLibraryItem,
  isTranscriptDetailPath,
  isTranscriptDetailPathname,
  PLAYBACK_BAR_CONTROL_CLASS,
  PLAYBACK_BAR_HEIGHT_PX,
  PLAYBACK_BAR_PEEK_PX,
  PLAYBACK_PREVIOUS_RESTART_SECONDS,
  PLAYBACK_RATES,
  playbackBarCoverRatio,
  playbackBarReservedHeightPx,
  playbackSeekPercent,
  playbackSeekTimeFromClientX,
  resolvePlaybackPreviousCommand,
  shouldCollapsePlaybackBar,
  shouldKeepPlaybackSession,
  shouldShowPlaybackBar
}
