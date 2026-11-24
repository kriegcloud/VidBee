import * as Effect from 'effect/Effect'
import { ipcServices } from '../lib/ipc'
import {
  detachTranscriptMedia,
  prepareTranscriptMedia,
  TranscriptMediaPlayerFailure,
  type TranscriptMediaPlayerPorts
} from './RendererTranscriptPlayback.program'
import {
  bindTranscriptMediaPlayerClients,
  releaseTranscriptMediaPlayerClients,
  type TranscriptMediaPlayerClients,
  useTranscriptMediaPlayer as useTranscriptMediaPlayerStrict
} from './use-transcript-media-player'

const ipcPorts = (): TranscriptMediaPlayerPorts => ({
  attach: ({ filePath }) =>
    Effect.tryPromise({
      try: async () => {
        const result = await ipcServices.player.attach({ filePath })
        return {
          playablePath: result.playablePath ?? null,
          reason: result.reason ?? null
        }
      },
      catch: (error) =>
        new TranscriptMediaPlayerFailure({
          message: error instanceof Error ? error.message : String(error)
        })
    }),
  detach: Effect.tryPromise({
    try: () => ipcServices.player.detach(),
    catch: (error) =>
      new TranscriptMediaPlayerFailure({
        message: error instanceof Error ? error.message : String(error)
      })
  }).pipe(Effect.asVoid)
})

const runPrepare = (ports: TranscriptMediaPlayerPorts, filePath: string | null) =>
  Effect.runPromise(prepareTranscriptMedia(ports, filePath))

const runDetach = (ports: TranscriptMediaPlayerPorts): Promise<void> =>
  Effect.runPromise(detachTranscriptMedia(ports).pipe(Effect.asVoid))

/** Wire production IPC into the strict transcript media hook. */
export const bindTranscriptMediaPlayerClientsFromIpc = (
  clients?: TranscriptMediaPlayerClients
): void => {
  const ports = ipcPorts()
  bindTranscriptMediaPlayerClients(
    clients ?? {
      prepare: (filePath) => runPrepare(ports, filePath),
      detach: () => runDetach(ports)
    }
  )
}

export { releaseTranscriptMediaPlayerClients }

let productionMediaClientsBound = false

const ensureTranscriptMediaPlayerClientsFromIpc = (): void => {
  if (productionMediaClientsBound) {
    return
  }
  bindTranscriptMediaPlayerClientsFromIpc()
  productionMediaClientsBound = true
}

/** Production hook: IPC-backed media preparation at the call site. */
export const useTranscriptMediaPlayer = (
  input: Parameters<typeof useTranscriptMediaPlayerStrict>[0]
): ReturnType<typeof useTranscriptMediaPlayerStrict> => {
  ensureTranscriptMediaPlayerClientsFromIpc()
  return useTranscriptMediaPlayerStrict(input)
}
