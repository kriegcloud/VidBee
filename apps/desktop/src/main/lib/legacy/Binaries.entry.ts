import { ffmpegManager as legacyFfmpegManager } from './Ffmpeg.entry'
export const ffmpegManager = legacyFfmpegManager

import { galleryDlManager as legacyGalleryDlManager } from './Gallery.entry'
export const galleryDlManager = legacyGalleryDlManager
export type { YtDlpActivation } from './YtDlp.entry'

import { YtDlpManager as legacyYtDlpManager } from './YtDlp.entry'
export const YtDlpManager = legacyYtDlpManager
export type YtDlpManager = InstanceType<typeof YtDlpManager>

import { ytdlpManager as legacyYtdlpManager } from './YtDlp.entry'
export const ytdlpManager = legacyYtdlpManager
