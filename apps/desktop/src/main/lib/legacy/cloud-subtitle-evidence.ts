import { AGENT_SUBTITLE_MODEL_VERSION } from '../../../compatibility/shared/agent-subtitles'
import { cloudSubtitleEvidence } from '../CloudSubtitleEvidence.model'
import { getDesktopTaskQueueRef } from '../queue-ref'
import { getTranscriptSnapshot } from '../transcript-host'

/** Build provenance exclusively from the selected local record and downloader outcome. */
export const buildCloudSubtitleEvidence = (
  downloadId: string,
  text: string
): Record<string, unknown> | undefined => {
  const snapshot = getTranscriptSnapshot(downloadId)
  if (!snapshot.record) {
    return undefined
  }
  return cloudSubtitleEvidence({
    agentModelVersion: AGENT_SUBTITLE_MODEL_VERSION,
    record: snapshot.record,
    sources: snapshot.sources,
    task: getDesktopTaskQueueRef().get(downloadId),
    text
  })
}
