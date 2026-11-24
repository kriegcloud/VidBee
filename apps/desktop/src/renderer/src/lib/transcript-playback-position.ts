import {
  applyPlaybackPositionWrite as applyPlaybackPositionWriteModel,
  planResumeSeek as planResumeSeekModel,
  savePlaybackPosition as savePlaybackPositionModel
} from './TranscriptPlaybackPosition.model.js'

/**
 * Persist one resume point after validating the clock sample.
 */
export const savePlaybackPosition = (
  downloadId: string,
  seconds: number,
  duration?: number
): void => savePlaybackPositionModel(downloadId, seconds, Date.now(), duration)

export const planResumeSeek = (
  startAt: number,
  currentTime: number,
  duration: number,
  stuckEpsilon?: number
) => planResumeSeekModel(startAt, currentTime, duration, stuckEpsilon)

/**
 * Apply `playbackPositionWrite` directly against local storage.
 */
export const applyPlaybackPositionWrite = (
  downloadId: string,
  currentTime: number,
  duration: number
): void => applyPlaybackPositionWriteModel(downloadId, currentTime, duration, Date.now())

import type {
  PlaybackPositionEntry,
  PlaybackPositions,
  PlaybackPositionWrite,
  ResumeSeekPlan
} from './TranscriptPlaybackPosition.model.js'
import {
  clearPlaybackPosition,
  END_MARGIN_SECONDS,
  isResumablePlaybackPosition,
  loadPlaybackPositions,
  MAX_STORED_PLAYBACK_POSITIONS,
  MIN_RESUME_SECONDS,
  PLAYBACK_POSITION_SAVE_INTERVAL_MS,
  PLAYBACK_POSITION_STORAGE_KEY,
  parsePlaybackPositions,
  playbackPositionWrite,
  prunePlaybackPositions,
  RESUME_STUCK_EPSILON_SECONDS,
  readPlaybackPosition
} from './TranscriptPlaybackPosition.model.js'

export type { PlaybackPositionEntry, PlaybackPositions, PlaybackPositionWrite, ResumeSeekPlan }

export {
  clearPlaybackPosition,
  END_MARGIN_SECONDS,
  isResumablePlaybackPosition,
  loadPlaybackPositions,
  MAX_STORED_PLAYBACK_POSITIONS,
  MIN_RESUME_SECONDS,
  PLAYBACK_POSITION_SAVE_INTERVAL_MS,
  PLAYBACK_POSITION_STORAGE_KEY,
  parsePlaybackPositions,
  playbackPositionWrite,
  prunePlaybackPositions,
  RESUME_STUCK_EPSILON_SECONDS,
  readPlaybackPosition
}
