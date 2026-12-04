import {
  getCodecLabel as codecLabel,
  getFormatLabel as formatLabel,
  shouldOpenHistoryItemOnDoubleClick as openHistoryItem,
  getQualityLabel as qualityLabel,
  canRetryDownload as retryDownload,
  canViewTranscriptFromMenu as viewTranscript
} from './DownloadPresentation.model'

export const canRetryDownload = retryDownload
export const canViewTranscriptFromMenu = viewTranscript
export const getCodecLabel = codecLabel
export const getFormatLabel = formatLabel
export const getQualityLabel = qualityLabel
export const shouldOpenHistoryItemOnDoubleClick = openHistoryItem
