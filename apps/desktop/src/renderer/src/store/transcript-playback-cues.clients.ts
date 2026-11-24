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
