import {
  bindTranscriptPlaybackPositionRuntime,
  releaseTranscriptPlaybackPositionRuntime
} from './transcript-playback-position.runtime'
import { useTranscriptPlaybackPosition as useTranscriptPlaybackPositionStrict } from './use-transcript-playback-position'

/** Wire browser timers into the strict playback-position hook. */
export const bindTranscriptPlaybackPositionClients = (): void => {
  bindTranscriptPlaybackPositionRuntime({
    nowMillis: () => Date.now(),
    scheduleDeferred: (run, ms) => window.setTimeout(run, ms),
    clearDeferred: (handle) => window.clearTimeout(handle)
  })
}

export { releaseTranscriptPlaybackPositionRuntime }

let productionPositionRuntimeBound = false

const ensureTranscriptPlaybackPositionClients = (): void => {
  if (productionPositionRuntimeBound) {
    return
  }
  bindTranscriptPlaybackPositionClients()
  productionPositionRuntimeBound = true
}

/** Production hook: browser timers for resume persistence at the call site. */
export const useTranscriptPlaybackPosition = (
  downloadId: string,
  mediaPath: string | null
): ReturnType<typeof useTranscriptPlaybackPositionStrict> => {
  ensureTranscriptPlaybackPositionClients()
  return useTranscriptPlaybackPositionStrict(downloadId, mediaPath)
}
