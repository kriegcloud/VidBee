import type { ModelPrepStatus as TranscriptModelPrepStatus } from '@vidbee/transcription/Model.model'
import { useAtom } from 'jotai'
import { useEffect } from 'react'
import { ipcEvents } from '../lib/ipc'
import { logger } from '../lib/logger'
import { transcriptActions } from '../lib/transcript-routes'
import {
  initialTranscriptModelPrep,
  observeTranscriptModelPrep,
  transcriptModelPrep
} from './TranscriptModels.atoms'
import { projectTranscriptAtom } from './transcript-map.atom'

export type { TranscriptModelPrepStatus }
export { initialTranscriptModelPrep }
export const transcriptModelPrepAtom = projectTranscriptAtom({
  source: transcriptModelPrep,
  initial: initialTranscriptModelPrep
})

/** Subscribe to boot-set model download progress for the in-app banner. */
export function useTranscriptModelPrep(): TranscriptModelPrepStatus {
  const [status, setStatus] = useAtom(transcriptModelPrepAtom)
  useEffect(
    () =>
      observeTranscriptModelPrep({
        subscribe: (receive) => {
          const listener = ipcEvents.on('transcript:models', receive)
          return () => ipcEvents.removeListener('transcript:models', listener)
        },
        read: () => transcriptActions().getModelPrepStatus(),
        write: setStatus,
        report: (error) => logger.error('Failed to load transcript model prep status:', error)
      }),
    [setStatus]
  )
  return status
}
