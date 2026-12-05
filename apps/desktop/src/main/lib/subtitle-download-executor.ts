import { SubtitleDownloadExecutor as BoundExecutor } from './legacy/SubtitleDownload.entry'

export const SubtitleDownloadExecutor = BoundExecutor
export type SubtitleDownloadExecutor = InstanceType<typeof BoundExecutor>
