import * as Effect from "effect/Effect";
import { messageOf } from "./MediaFiles.driver.js";
import { originalFailure } from "./OriginalFailure.errors.js";
import type { TranscriptHost } from "./DesktopTranscript.service.js";

type Operations = TranscriptHost["Service"];
type AsyncMethod =
  | "startTranscriptionForDownload"
  | "overlayCaptionSpeakersIfNeeded"
  | "importCaptionsForFinishedDownload"
  | "selectTranscriptSource"
  | "retryTranscription"
  | "cancelTranscription"
  | "upgradeAndRetranscribe"
  | "rediarizeTranscription"
  | "importLocalMediaForTranscription"
  | "resolveTranscriptionGpuKinds";
type Result<A> = A extends Effect.Effect<infer Output, unknown, never> ? Output : never;
type HostMethod<K extends keyof Operations, A> = K extends AsyncMethod ? Promise<A> : A;
type ProjectedAsync =
  | "importCaptionsForFinishedDownload"
  | "overlayCaptionSpeakersIfNeeded"
  | "startTranscriptionForDownload"
  | "selectTranscriptSource"
  | "retryTranscription"
  | "cancelTranscription"
  | "upgradeAndRetranscribe"
  | "rediarizeTranscription"
  | "importLocalMediaForTranscription";
type Primitives = {
  [K in keyof Operations]: Operations[K] extends (...args: infer Args) => infer A
    ? (...args: Args) => HostMethod<K, Result<A>>
    : () => HostMethod<K, Result<Operations[K]>>;
};

/**
 * Captures the original thrown value and records the desktop operation that failed.
 *
 * **Example** (Keep a filesystem failure by reference)
 *
 * ```ts
 * import { transcriptHostFailure } from "./TranscriptHost.driver.js"
 * const original = new Error("source file missing")
 * transcriptHostFailure({ operation: "read", original }).original === original
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const transcriptHostFailure = ({ operation, original }: { operation: string; original: unknown }) =>
  originalFailure({ original, operation, legacyMessage: messageOf(original) });
const failure = (operation: string) => (original: unknown) => transcriptHostFailure({ operation, original });
const sync =
  <Args extends unknown[], A>(operation: string, body: (...args: Args) => A) =>
  (...args: Args) =>
    Effect.try({ try: () => body(...args), catch: failure(operation) });
/**
 * Captures the original Promise settlement before projecting a transport observation.
 *
 * **Example** (Observe a host call)
 *
 * ```ts
 * import { observeTranscriptHostPromise } from "./TranscriptHost.driver.js"
 * const read = observeTranscriptHostPromise({ operation: "read", body: () => Promise.resolve("source") })
 * const result = read()
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const observeTranscriptHostPromise =
  <Args extends unknown[], A>({ operation, body }: { operation: string; body: (...args: Args) => Promise<A> }) =>
  (...args: Args) =>
    Effect.tryPromise({ try: () => body(...args), catch: failure(operation) });

/**
 * Supplies the qualified desktop reads, legacy Promise boundaries, and original failure mapping.
 *
 * **Example** (Reference the desktop transcript host constructor)
 *
 * ```ts
 * import { makeHostDriver } from "./TranscriptHost.driver.js"
 * void makeHostDriver
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeHostDriver = (host: Omit<Primitives, ProjectedAsync>): Omit<Operations, ProjectedAsync> => ({
  readTranscriptDetail: sync("readTranscriptDetail", host.readTranscriptDetail),
  getTranscriptSnapshot: sync("getTranscriptSnapshot", host.getTranscriptSnapshot),
  readTranscriptPlaybackCues: sync("readTranscriptPlaybackCues", host.readTranscriptPlaybackCues),
  readTranscriptSourceCues: sync("readTranscriptSourceCues", host.readTranscriptSourceCues),
  getTranscriptStatusMap: sync("getTranscriptStatusMap", host.getTranscriptStatusMap)(),
  getTranscriptPartials: sync("getTranscriptPartials", host.getTranscriptPartials),
  emptyTranscriptSnapshot: sync("emptyTranscriptSnapshot", host.emptyTranscriptSnapshot),
  updateTranscriptSegment: sync("updateTranscriptSegment", host.updateTranscriptSegment),
  deleteTranscriptSegments: sync("deleteTranscriptSegments", host.deleteTranscriptSegments),
  insertTranscriptSegment: sync("insertTranscriptSegment", host.insertTranscriptSegment),
  deleteTranscriptsForDownload: sync("deleteTranscriptsForDownload", host.deleteTranscriptsForDownload),
  getTranscriptStore: sync("getTranscriptStore", host.getTranscriptStore)(),
  getModelManager: sync("getModelManager", host.getModelManager)(),
  resolveTranscriptionWorkerScript: sync("resolveTranscriptionWorkerScript", host.resolveTranscriptionWorkerScript)(),
  resolveTranscriptionBackend: sync("resolveTranscriptionBackend", host.resolveTranscriptionBackend)(),
  preferredCaptionLanguages: sync("preferredCaptionLanguages", host.preferredCaptionLanguages),
  readActiveAsrTier: sync("readActiveAsrTier", host.readActiveAsrTier)(),
  readUiLanguage: sync("readUiLanguage", host.readUiLanguage)(),
  startAutoTranscription: sync("startAutoTranscription", host.startAutoTranscription)(),
  stopAutoTranscription: sync("stopAutoTranscription", host.stopAutoTranscription)(),
  startHostGpuProbe: sync("startHostGpuProbe", host.startHostGpuProbe)(),
  flushDeferredAutoTranscriptions: sync("flushDeferredAutoTranscriptions", host.flushDeferredAutoTranscriptions)(),
  startIdleMinimalModelFill: sync("startIdleMinimalModelFill", host.startIdleMinimalModelFill)(),
  resolveTranscriptionGpuKinds: observeTranscriptHostPromise({
    operation: "resolveTranscriptionGpuKinds",
    body: host.resolveTranscriptionGpuKinds,
  })(),
  broadcastTranscriptPartials: sync("broadcastTranscriptPartials", host.broadcastTranscriptPartials),
  broadcastTranscript: sync("broadcastTranscript", host.broadcastTranscript),
  broadcastTranscriptForDownload: sync("broadcastTranscriptForDownload", host.broadcastTranscriptForDownload),
  subscribeTranscriptBroadcasts: sync("subscribeTranscriptBroadcasts", host.subscribeTranscriptBroadcasts)(),
});
