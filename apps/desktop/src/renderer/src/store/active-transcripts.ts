import { isInProgressTranscript } from '@renderer/lib/transcript-library'
import { atom } from 'jotai'
import { transcriptMapAtom } from './transcripts'

/** Whether any transcription runs. A yes or no, so progress does not render its readers. */
export const hasActiveTranscriptsAtom = atom((get) =>
  Object.values(get(transcriptMapAtom)).some((snapshot) =>
    isInProgressTranscript(snapshot.listState)
  )
)
