import type { TranscriptSegmentView } from '@renderer/store/TranscriptPlaybackViews.model.js'
import { playbackClockAtom, playbackSessionAtom } from '@renderer/store/transcript-playback'
import {
  EMPTY_PLAYBACK_CUES,
  playbackCueBodyKey,
  playbackCueStateAtom,
  syncPlaybackCuesAtom
} from '@renderer/store/transcript-playback-cues'
import { transcriptMapAtom } from '@renderer/store/transcripts'
import { atom, useAtomValue, useSetAtom } from 'jotai'
import { useEffect } from 'react'

const EMPTY_SEGMENTS: TranscriptSegmentView[] = EMPTY_PLAYBACK_CUES.segments

/** Play/pause only. Clock ticks must not refetch cues. */
const playbackCuePausedAtom = atom((get) => {
  if (!get(playbackSessionAtom)?.downloadId) {
    return false
  }
  return get(playbackClockAtom).playing !== true
})

/** Only the playing item. Changes of other transcripts must not render the host and the bar. */
const playingSnapshotAtom = atom((get) => {
  const downloadId = get(playbackSessionAtom)?.downloadId
  return downloadId ? get(transcriptMapAtom)[downloadId] : undefined
})

/**
 * Shared cues for the playing item. The host and the bar share this store entry.
 *
 * **Example** (Hook)
 *
 * ```ts
 * import { useTranscriptPlaybackCues } from "./use-transcript-playback-cues.js"
 * // const segments = useTranscriptPlaybackCues()
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const useTranscriptPlaybackCues = (): TranscriptSegmentView[] => {
  const session = useAtomValue(playbackSessionAtom)
  const paused = useAtomValue(playbackCuePausedAtom)
  const snapshot = useAtomValue(playingSnapshotAtom)
  const cues = useAtomValue(playbackCueStateAtom)
  const sync = useSetAtom(syncPlaybackCuesAtom)
  const downloadId = session?.downloadId ?? null
  const record = snapshot?.record
  const identity = playbackCueBodyKey(snapshot)
  const updatedAt = record?.updatedAt ?? 0
  const transcriptId = record?.id ?? null
  const sourceKind = record?.sourceKind ?? null
  const language = record?.language ?? null
  const snapshotSourceKind = snapshot?.sourceKind ?? null

  useEffect(() => {
    void sync({
      downloadTaskId: downloadId,
      identity,
      language,
      paused,
      snapshotSourceKind,
      sourceKind,
      transcriptId,
      updatedAt
    })
  }, [
    downloadId,
    identity,
    language,
    paused,
    snapshotSourceKind,
    sourceKind,
    sync,
    transcriptId,
    updatedAt
  ])

  if (!downloadId || cues.downloadTaskId !== downloadId || cues.identity !== identity) {
    return EMPTY_SEGMENTS
  }
  return cues.segments
}
