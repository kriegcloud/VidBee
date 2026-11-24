import {
  DEFAULT_VIDEO_ASPECT_RATIO as defaultVideoAspectRatio,
  readImageAspectRatio as readImageAspectRatioModel,
  readVideoAspectRatio as readVideoAspectRatioModel,
  transcriptPlayerAspectStyle as transcriptPlayerAspectStyleModel
} from './TranscriptPlayerFrame.model.js'

export const DEFAULT_VIDEO_ASPECT_RATIO = defaultVideoAspectRatio

export const readImageAspectRatio = (image: HTMLImageElement | null) =>
  readImageAspectRatioModel(image)

export const readVideoAspectRatio = (video: HTMLVideoElement | null) =>
  readVideoAspectRatioModel(video)

export const transcriptPlayerAspectStyle = (ratio: number | null) =>
  transcriptPlayerAspectStyleModel(
    ratio !== null && Number.isFinite(ratio) && ratio > 0 ? ratio : Number.NaN
  )
