import { useTranscriptPlaybackCues as useTranscriptPlaybackCuesStrict } from '@renderer/hooks/use-transcript-playback-cues'
import { ipcServices } from '@renderer/lib/ipc'
import {
  bindPlaybackCueSyncPorts,
  type PlaybackCuePayload,
  type PlaybackCueSyncPorts,
  releasePlaybackCueSyncPorts
} from './transcript-playback-cues'

const ipcPorts = (): PlaybackCueSyncPorts => ({
  getPlaybackCues: (downloadTaskId) =>
    ipcServices.transcript.getPlaybackCues(downloadTaskId) as Promise<PlaybackCuePayload | null>
})

/** Wire transcript IPC cue fetch into strict playback cue atoms. */
export const bindPlaybackCueSyncClients = (ports?: PlaybackCueSyncPorts): void => {
  bindPlaybackCueSyncPorts(ports ?? ipcPorts())
}

export { releasePlaybackCueSyncPorts }

let productionCuePortsBound = false

const ensurePlaybackCueSyncClients = (): void => {
  if (productionCuePortsBound) {
    return
  }
  bindPlaybackCueSyncClients()
  productionCuePortsBound = true
}

/** Production hook: IPC cue sync at the call site. */
export const useTranscriptPlaybackCues = (): ReturnType<typeof useTranscriptPlaybackCuesStrict> => {
  ensurePlaybackCueSyncClients()
  return useTranscriptPlaybackCuesStrict()
}
