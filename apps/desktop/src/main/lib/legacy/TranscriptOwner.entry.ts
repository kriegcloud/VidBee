import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import { EventRead } from '../../../renderer/src/transport/census/Ai.rpc'
import { Partial, Updated } from '../../../shared/Transcript.model'
import type { makeDownloadsStreams } from '../../DownloadsStreams.service'
import { transcriptDeliveryLayer } from '../../ipc/TranscriptDelivery.layer'
import { foundationEvents, runFoundationPromise } from '../../legacy/foundation-runtime'
import { installRecipientAgentEvent } from '../agent-events'
import { installDesktopCloudCredits } from '../cloud-transcription'
import { DesktopQueueHost } from '../DesktopQueueHost.service'
import { layer as desktopTranscriptLayer } from '../DesktopTranscript.layer'
import { installVideoSubtitleExportProgress } from '../export-video-subtitles'
import { peekDesktopTaskQueueRef } from '../queue-ref'
import { installTranscriptPublications } from '../transcript-host'
import { asrModelTasksLive } from './AsrModelTasks.entry'
import { desktopCloudLive } from './DesktopCloudTranscription.entry'
import { downloadsActivation, installImportedEnqueue } from './DownloadsActivationRegistry'
import { enqueueImportedTranscript, transcriptHostLayer } from './TranscriptHost.entry'
import { ownsTranscriptStore } from './TranscriptStore.entry'
import { videoSubtitleExportLive } from './VideoSubtitleExport.entry'

export const publishTranscriptCredits = (windowId: number): void => {
  foundationEvents.accountCredits.publish(String(windowId), undefined)
}

export const makeDesktopTranscriptHandlers = () => {
  const activation = downloadsActivation
  if (activation === undefined) {
    throw new Error('Transcript requires the desktop queue owner')
  }
  const queue = Layer.effect(DesktopQueueHost)(
    Effect.sync(() => activation.queue.runSync(DesktopQueueHost))
  )
  const application = desktopTranscriptLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        transcriptHostLayer,
        asrModelTasksLive,
        desktopCloudLive,
        videoSubtitleExportLive
      )
    ),
    Layer.provide(queue)
  )
  installImportedEnqueue(({ queue, store, ...request }) =>
    peekDesktopTaskQueueRef() === queue && ownsTranscriptStore(store)
      ? runFoundationPromise(() => enqueueImportedTranscript(request))
      : undefined
  )
  installTranscriptPublications({
    models: (id, status) => foundationEvents.transcriptModels.publish(String(id), status),
    change: (id, channel, value) => {
      if (channel === 'transcript:partial') {
        return foundationEvents.transcriptChanges.publishObserved(String(id), () => ({
          kind: 'partial',
          value: S.decodeUnknownSync(S.toType(Partial))(value)
        }))
      }
      if (channel === 'transcript:updated') {
        return foundationEvents.transcriptChanges.publishObserved(String(id), () => ({
          kind: 'updated',
          value: S.decodeUnknownSync(S.toType(Updated))(value)
        }))
      }
      return false
    }
  })
  installRecipientAgentEvent((id, event) =>
    foundationEvents.agentEvents.publishObserved(String(id), () => ({
      kind: 'event',
      event: S.decodeUnknownSync(S.toType(EventRead))(event)
    }))
  )
  installDesktopCloudCredits(publishTranscriptCredits)
  installVideoSubtitleExportProgress((id, progress) =>
    foundationEvents.transcriptExport.publish(String(id), progress)
  )
  return (streams: ReturnType<typeof makeDownloadsStreams>) =>
    transcriptDeliveryLayer({ streams, events: foundationEvents }).pipe(Layer.provide(application))
}
