import type { DownloadItem } from '../../../shared/types'
import * as Native from '../../../shared/utils/pending-download'

type DownloadOptions = typeof import('../../../shared/types/Desktop.model').DownloadOptions.Encoded
export const hasDisplayMetadata = Native.hasDisplayMetadata
export const buildPendingDownloadItem = (id: string, options: DownloadOptions): DownloadItem =>
  Native.buildPendingDownloadItem({
    id,
    options,
    now: Date.now()
  })
