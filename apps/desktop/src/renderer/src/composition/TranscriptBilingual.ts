import type { BilingualCaptionPorts } from '../hooks/use-bilingual-captions'
import { ipcEvents } from '../lib/ipc'
import { alignBilingualCaptions } from '../lib/transcript-bilingual'
import { transcriptActions } from '../lib/transcript-routes'

/** Borrow the active caption reader and the application's existing alignment operation. */
export const bilingualCaptionPorts: BilingualCaptionPorts = {
  read: (input) => transcriptActions().getSourceCues(input),
  subscribe: (receive) => {
    const listener = ipcEvents.on('transcript:updated', (raw) => {
      const snapshot = raw as { downloadTaskId?: string } | null | undefined
      receive(snapshot?.downloadTaskId)
    })
    return () => ipcEvents.removeListener('transcript:updated', listener)
  },
  align: alignBilingualCaptions
}
