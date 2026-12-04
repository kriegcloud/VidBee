import { atom } from 'jotai'
import { ipcServices } from '../lib/ipc'
import { applyTranscriptSnapshot, mergeTranscriptMaps } from '../lib/transcript-library'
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
  const map = (await ipcServices.transcript.getStatusMap()) as Record<
    string,
    TranscriptSnapshotView
  >
  set(transcriptMapAtom, mergeTranscriptMaps(get(transcriptMapAtom), map))
})
