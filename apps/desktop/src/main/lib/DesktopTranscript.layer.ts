import { TranscriptStore } from "@vidbee/transcription/TranscriptStore.service";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as P from "effect/Predicate";
import { DesktopQueueHost } from "./DesktopQueueHost.service.js";
import {
  AsrModelTasks,
  DesktopCloudTranscription,
  DesktopTranscript,
  TranscriptContent,
  TranscriptHost,
  VideoSubtitleExport,
} from "./DesktopTranscript.service.js";
import { originalFailure } from "./OriginalFailure.errors.js";
import type { Application } from "./DesktopTranscript.service.js";

/**
 * Composes the desktop adapter over existing owners and the current queue-start boundary.
 *
 * **Example** (Choose the transcript application Layer)
 *
 * ```ts
 * import { layer } from "./DesktopTranscript.layer.js"
 * void layer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(DesktopTranscript)(
  Effect.gen(function* () {
    const host = yield* TranscriptHost;
    const models = yield* AsrModelTasks;
    const cloud = yield* DesktopCloudTranscription;
    const video = yield* VideoSubtitleExport;
    const queue = yield* DesktopQueueHost;
    const start = queue.start.pipe(Effect.mapError(originalFailure));
    const afterStart = <A, E>(operation: () => Effect.Effect<A, E>) => Effect.flatMap(start, operation);

    return {
      "Transcript.GetCloudModels": () => cloud.loadCloudTranscriptionModels,
      "Transcript.GetForDownload": Effect.fnUntraced(function* ({ downloadId }) {
        yield* start;
        const snapshot = yield* host.getTranscriptSnapshot(downloadId);
        const sourceFilePath = snapshot.sourceFilePath;
        const imported =
          snapshot.listState === "none" && sourceFilePath !== null && P.isTruthy(sourceFilePath)
            ? yield* host.importCaptionsForFinishedDownload(downloadId, sourceFilePath)
            : false;
        const queued = yield* host.overlayCaptionSpeakersIfNeeded(downloadId);
        if (!(imported || queued)) return snapshot;
        const next = yield* host.getTranscriptSnapshot(downloadId);
        yield* host.broadcastTranscript(next);
        return next;
      }),
      "Transcript.GetDetail": ({ downloadId }) => host.readTranscriptDetail(downloadId),
      "Transcript.GetPlaybackCues": ({ downloadId }) => host.readTranscriptPlaybackCues(downloadId),
      "Transcript.GetSourceCues": ({ downloadId, key }) => host.readTranscriptSourceCues(downloadId, key),
      "Transcript.GetStatusMap": () => afterStart(() => host.getTranscriptStatusMap),
      "Transcript.ImportLocal": ({ paths }) => afterStart(() => host.importLocalMediaForTranscription(paths)),
      "Transcript.Start": ({ downloadId, force, speakerCount }) =>
        afterStart(() => host.startTranscriptionForDownload(downloadId, force === true, undefined, speakerCount)),
      "Transcript.Rediarize": ({ downloadId, speakerCount }) =>
        afterStart(() => host.rediarizeTranscription(downloadId, speakerCount)),
      "Transcript.SelectSource": ({ downloadId, key }) =>
        afterStart(() => host.selectTranscriptSource(downloadId, key)),
      "Transcript.Retry": ({ downloadId }) => afterStart(() => host.retryTranscription(downloadId)),
      "Transcript.Cancel": ({ downloadId }) => afterStart(() => host.cancelTranscription(downloadId)),
      "Transcript.GetModelStatus": () => models.getTranscriptionModelStatus,
      "Transcript.GetModelPrepStatus": () => models.readTranscriptionModelPrep,
      "Transcript.RedownloadModels": () => models.redownloadTranscriptionModels,
      "Transcript.GetPartials": ({ downloadId }) => host.getTranscriptPartials(downloadId),
      "Transcript.EnsureTier": ({ tier }) => models.ensureAsrTier(tier),
      "Transcript.SetTier": ({ tier }) => models.setActiveAsrTier(tier),
      "Transcript.DeleteTier": ({ tier }) => models.deleteAsrTier(tier),
      "Transcript.CancelTier": ({ tier }) => models.cancelAsrTier(tier),
      "Transcript.Upgrade": ({ downloadId, tier }) => afterStart(() => host.upgradeAndRetranscribe(downloadId, tier)),
      "Transcript.UpdateSegment": ({ downloadId, segmentId, endMs, speakerId, startMs, text }) =>
        host.updateTranscriptSegment(downloadId, segmentId, { endMs, speakerId, startMs, text }),
      "Transcript.DeleteSegments": ({ downloadId, segmentIds }) =>
        host.deleteTranscriptSegments(downloadId, segmentIds),
      "Transcript.InsertSegment": ({ downloadId, afterId, atMs, beforeId, speakerId, text }) =>
        host.insertTranscriptSegment(downloadId, { afterId, atMs, beforeId, speakerId, text }),
      "Transcript.ExportVideo": (input) => video.exportVideoWithSubtitles(input),
      "Transcript.CancelVideoExport": () => video.cancelVideoSubtitleExport,
    } satisfies Application;
  })
);

/**
 * Exposes content operations from the acquired store with its original transactions and failures.
 *
 * **Example** (Borrow the existing store)
 *
 * ```ts
 * import { contentLayer } from "./DesktopTranscript.layer.js"
 * void contentLayer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const contentLayer = Layer.effect(TranscriptContent)(TranscriptStore);
