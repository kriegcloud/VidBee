import { atom } from 'jotai'
import { transcriptActions } from '../lib/transcript-routes'
import { applyTranscriptSnapshot, mergeTranscriptMaps } from './Transcript.atoms'
import type { TranscriptSnapshotView } from './TranscriptLibrary.model'
import { transcriptMapAtom } from './transcript-map.atom'

export type {
  TranscriptListState,
  TranscriptSegmentView,
  TranscriptSnapshotView,
  TranscriptSpeakerView,
  TranscriptWordView
} from './TranscriptLibrary.model'
export { transcriptMapAtom }

export const upsertTranscriptAtom = atom(null, (get, set, snapshot: TranscriptSnapshotView) => {
  set(transcriptMapAtom, applyTranscriptSnapshot(get(transcriptMapAtom), snapshot))
})

export const loadTranscriptMapAtom = atom(null, async (get, set) => {
  const map = (await transcriptActions().getStatusMap()) as Record<string, TranscriptSnapshotView>
  set(transcriptMapAtom, mergeTranscriptMaps(get(transcriptMapAtom), map))
})
