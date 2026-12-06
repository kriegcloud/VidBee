import type { DownloadContentPart } from '@vidbee/ui/components/ui/download-content-stack'
import { sourceMediaKind } from '../../../../compatibility/shared/source-media-kind'
import type { MediaKind } from '../../lib/MediaKind.model'
import { transcriptProgressLabelKey } from '../../lib/transcript-library'
import type { DownloadRecord } from '../../store/downloads'
import type { TranscriptSnapshotView } from '../../store/transcripts'
import { resolveDownloadContentsModel } from './DownloadPresentation.model'

type TranslateFn = (key: string, options?: Record<string, unknown>) => string

type ContentTranscript = Pick<
  TranscriptSnapshotView,
  'error' | 'listState' | 'record' | 'sourceFilePath' | 'sourceKind' | 'stage'
>

export interface DownloadContents {
  /** Kind of the saved media file, or null when the row holds subtitles only. */
  media: 'audio' | 'video' | null
  /** What the saved file actually is; images have no subtitle track to report. */
  mediaKind: MediaKind | null
  notes: string[]
  parts: DownloadContentPart[]
}

/**
 * Resolve what one download row holds: its media file, its subtitles, and notes
 * that explain subtitles which are absent.
 *
 * @param input Row record, its transcript list snapshot, and i18n translate.
 */
export const resolveDownloadContents = (input: {
  download: DownloadRecord
  /** Kind resolved from the saved file; an image replaces the video and subtitle parts. */
  mediaKind?: MediaKind
  t: TranslateFn
  transcript?: ContentTranscript | null
}): DownloadContents => {
  const contents = resolveDownloadContentsModel({
    download: input.download,
    t: input.t,
    transcript: input.transcript,
    sourceMediaKind: (facts) =>
      sourceMediaKind({
        type: facts.type,
        filePath: facts.filePath,
        savedFileName: facts.savedFileName
      }),
    progressLabelKey: transcriptProgressLabelKey
  })
  if (input.mediaKind === 'image' && contents.media !== null) {
    return {
      media: contents.media,
      mediaKind: 'image',
      notes: [],
      parts: [{ kind: 'image', label: input.t('download.image'), state: 'ready' }]
    }
  }
  return {
    media: contents.media,
    mediaKind: contents.media === null ? null : (input.mediaKind ?? contents.media),
    notes: [...contents.notes],
    parts: contents.parts.map((part) => ({
      detail: part.detail,
      kind: part.kind,
      label: part.label,
      state: part.state
    }))
  }
}
