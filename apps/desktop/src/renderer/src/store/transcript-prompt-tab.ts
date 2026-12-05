import { transcriptPromptHandoff } from './TranscriptPromptTab.atoms'
import { projectTranscriptAtom } from './transcript-map.atom'

/** Conversation to open after navigating to another video from history. */
export const pendingPromptTabAtom = projectTranscriptAtom({
  source: transcriptPromptHandoff,
  initial: null
})
