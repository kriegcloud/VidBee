import * as retained from './legacy/export-video-subtitles'

export type VideoSubtitleEncode = retained.VideoSubtitleEncode
export type VideoSubtitleExportResult = retained.VideoSubtitleExportResult
export type VideoSubtitleExportInput = retained.VideoSubtitleExportInput
export type VideoExportProgress = retained.VideoExportProgress

export const VIDEO_EXPORT_PROGRESS_CHANNEL = retained.VIDEO_EXPORT_PROGRESS_CHANNEL
export const installVideoSubtitleExportProgress = retained.installVideoSubtitleExportProgress
export const installVideoSubtitleExportOperations = retained.installVideoSubtitleExportOperations
export const cancelVideoSubtitleExport = retained.cancelVideoSubtitleExport
export const getVideoSubtitleExportProgress = retained.getVideoSubtitleExportProgress
export const exportVideoWithSubtitles = retained.exportVideoWithSubtitles
export const resolveFfmpegPath = retained.resolveFfmpegPath
export const pickExportPath = retained.pickExportPath
export const probeDurationMs = retained.probeDurationMs
export const runExportFfmpeg = retained.runExportFfmpeg
export const broadcastProgress = retained.broadcastProgress
export const isNonEmptyFile = retained.isNonEmptyFile
export const renameOrCopy = retained.renameOrCopy
export const removeIfExists = retained.removeIfExists
