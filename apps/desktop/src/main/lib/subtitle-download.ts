import {
  downloadSubtitles as nativeDownload,
  subtitleDownloadSchema as retainedSchema
} from './legacy/SubtitleDownload.entry'

export const downloadSubtitles = nativeDownload
export const subtitleDownloadSchema = retainedSchema
