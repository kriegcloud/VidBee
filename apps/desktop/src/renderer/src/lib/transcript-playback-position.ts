import * as Model from './TranscriptPlaybackPosition.model.js'

export type {
  PlaybackPositionEntry,
  PlaybackPositions,
  PlaybackPositionWrite,
  ResumeSeekPlan
} from './TranscriptPlaybackPosition.model.js'

export const PLAYBACK_POSITION_STORAGE_KEY = Model.PLAYBACK_POSITION_STORAGE_KEY
export const MIN_RESUME_SECONDS = Model.MIN_RESUME_SECONDS
export const END_MARGIN_SECONDS = Model.END_MARGIN_SECONDS
export const PLAYBACK_POSITION_SAVE_INTERVAL_MS = Model.PLAYBACK_POSITION_SAVE_INTERVAL_MS
export const RESUME_STUCK_EPSILON_SECONDS = Model.RESUME_STUCK_EPSILON_SECONDS
export const MAX_STORED_PLAYBACK_POSITIONS = Model.MAX_STORED_PLAYBACK_POSITIONS

export const isResumablePlaybackPosition = (seconds: number, duration: number): boolean =>
  Model.isResumablePlaybackPosition(seconds, duration)

export const playbackPositionWrite = (
  currentTime: number,
  duration: number
): Model.PlaybackPositionWrite => Model.playbackPositionWrite(currentTime, duration)

export const prunePlaybackPositions = (
  positions: Model.PlaybackPositions,
  max = MAX_STORED_PLAYBACK_POSITIONS
): Model.PlaybackPositions => Model.prunePlaybackPositions(positions, max)

export const parsePlaybackPositions = (raw: string | null): Model.PlaybackPositions =>
  Model.parsePlaybackPositions(raw)

export const loadPlaybackPositions = (): Model.PlaybackPositions => Model.loadPlaybackPositions()

export const readPlaybackPosition = (downloadId: string): number | null =>
  Model.readPlaybackPosition(downloadId)

export const savePlaybackPosition = (
  downloadId: string,
  seconds: number,
  now = Date.now(),
  duration?: number
): void => Model.savePlaybackPosition(downloadId, seconds, now, duration)

export const clearPlaybackPosition = (downloadId: string): void =>
  Model.clearPlaybackPosition(downloadId)

export const applyPlaybackPositionWrite = (
  downloadId: string,
  currentTime: number,
  duration: number,
  now = Date.now()
): void => Model.applyPlaybackPositionWrite(downloadId, currentTime, duration, now)

export const planResumeSeek = (
  startAt: number,
  currentTime: number,
  duration: number,
  stuckEpsilon = RESUME_STUCK_EPSILON_SECONDS
): Model.ResumeSeekPlan => Model.planResumeSeek(startAt, currentTime, duration, stuckEpsilon)
