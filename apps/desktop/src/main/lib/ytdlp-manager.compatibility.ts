export type { YtDlpActivation } from './legacy/YtDlp.entry'

import { YtDlpManager as legacyYtDlpManager } from './legacy/YtDlp.entry'
export const YtDlpManager = legacyYtDlpManager
export type YtDlpManager = InstanceType<typeof YtDlpManager>

import { ytdlpManager as legacyYtdlpManager } from './legacy/YtDlp.entry'
export const ytdlpManager = legacyYtdlpManager
