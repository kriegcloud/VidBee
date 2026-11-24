import { sourceMediaKind } from '../../../compatibility/shared/source-media-kind'
import type { DownloadRecord } from '../store/downloads'
import type { EnsurePlaybackSessionInput } from '../store/transcript-playback'
import type { TranscriptSnapshotView } from '../store/transcripts'
import {
  buildTranscriptPlaybackInput as buildTranscriptPlaybackInputModel,
  resolveRestoredPlaybackInput as resolveRestoredPlaybackInputModel
} from './TranscriptPlaybackSource.model.js'

/**
 * Return the download record matching one playlist or library id.
 */
export const findDownloadRecord = (
  records: ReadonlyMap<string, DownloadRecord>,
  downloadId: string
): DownloadRecord | null => {
  for (const record of records.values()) {
    if (record.id === downloadId) {
      return record
    }
  }
  return null
}

/**
 * Build the shared player input used by transcript pages and playlist rows.
 */
export const buildTranscriptPlaybackInput = (input: {
  cachedThumbnail?: string | null
  download: DownloadRecord | null
  downloadId: string
  fallbackTitle: string
  snapshot: TranscriptSnapshotView | null
}): EnsurePlaybackSessionInput =>
  buildTranscriptPlaybackInputModel({
    cachedThumbnail: input.cachedThumbnail,
    classifyMediaKind: sourceMediaKind,
    download: input.download,
    downloadId: input.downloadId,
    fallbackTitle: input.fallbackTitle,
    snapshot: input.snapshot
  })

/**
 * Rebuild player input for the first persisted playlist item that still has media.
 */
export const resolveRestoredPlaybackInput = (input: {
  downloadIds: readonly string[]
  fallbackTitle: string
  records: ReadonlyMap<string, DownloadRecord>
  snapshots: Record<string, TranscriptSnapshotView | null | undefined>
}): EnsurePlaybackSessionInput | null =>
  resolveRestoredPlaybackInputModel({
    classifyMediaKind: sourceMediaKind,
    downloadIds: input.downloadIds,
    fallbackTitle: input.fallbackTitle,
    records: input.records,
    snapshots: input.snapshots
  })
