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
    const start = queue.start.pipe(
      Effect.mapError(({ original, operation, legacyMessage }) => {
        let message: unknown;
        try {
          message = P.hasProperty(original, "message") ? original.message : undefined;
        } catch {
          message = undefined;
        }
        return originalFailure({ original, operation, legacyMessage: P.isString(message) ? message : legacyMessage });
      })
    );
    const afterStart = <A, E>(operation: () => Effect.Effect<A, E>) => Effect.flatMap(start, operation);

    return {
      "Transcript.GetCloudModels": () => cloud.loadCloudTranscriptionModels,
      "Transcript.GetForDownload": Effect.fnUntraced(function* (input) {
        yield* start;
        const { downloadId } = input;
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
      "Transcript.ImportLocal": (input) => afterStart(() => host.importLocalMediaForTranscription(input.paths)),
      "Transcript.Start": (input) =>
        afterStart(() =>
          host.startTranscriptionForDownload(input.downloadId, input.force === true, undefined, input.speakerCount)
        ),
      "Transcript.Rediarize": (input) =>
        afterStart(() => host.rediarizeTranscription(input.downloadId, input.speakerCount)),
      "Transcript.SelectSource": (input) => afterStart(() => host.selectTranscriptSource(input.downloadId, input.key)),
      "Transcript.Retry": (input) => afterStart(() => host.retryTranscription(input.downloadId)),
      "Transcript.Cancel": (input) => afterStart(() => host.cancelTranscription(input.downloadId)),
      "Transcript.GetModelStatus": () => models.getTranscriptionModelStatus,
      "Transcript.GetModelPrepStatus": () => models.readTranscriptionModelPrep,
      "Transcript.RedownloadModels": () => models.redownloadTranscriptionModels,
      "Transcript.GetPartials": ({ downloadId }) => host.getTranscriptPartials(downloadId),
      "Transcript.EnsureTier": ({ tier }) => models.ensureAsrTier(tier),
      "Transcript.SetTier": ({ tier }) => models.setActiveAsrTier(tier),
      "Transcript.DeleteTier": ({ tier }) => models.deleteAsrTier(tier),
      "Transcript.CancelTier": ({ tier }) => models.cancelAsrTier(tier),
      "Transcript.Upgrade": (input) => afterStart(() => host.upgradeAndRetranscribe(input.downloadId, input.tier)),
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
