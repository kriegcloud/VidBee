import {
  bindTranscriptPlaybackPositionRuntime,
  releaseTranscriptPlaybackPositionRuntime
} from './transcript-playback-position.runtime'

/** Wire browser timers into the strict playback-position hook. */
export const bindTranscriptPlaybackPositionClients = (): void => {
  bindTranscriptPlaybackPositionRuntime({
    nowMillis: () => Date.now(),
    scheduleDeferred: (run, ms) => window.setTimeout(run, ms),
    clearDeferred: (handle) => window.clearTimeout(handle)
  })
}

export { releaseTranscriptPlaybackPositionRuntime }
