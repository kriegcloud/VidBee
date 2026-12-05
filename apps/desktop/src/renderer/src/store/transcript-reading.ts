import { type TranscriptBilingualPreference, transcriptReading } from './TranscriptReading.atoms'
import { projectTranscriptAtom } from './transcript-map.atom'

export type { TranscriptBilingualPreference }

/** Preserve reading choices across page and tab unmounts without mixing different videos. */
export const transcriptBilingualPreferencesAtom = projectTranscriptAtom({
  source: transcriptReading,
  initial: {}
})
