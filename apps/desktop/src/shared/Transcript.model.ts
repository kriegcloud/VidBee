import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Q from "@vidbee/task-queue/Task.model";
import { PersistedStage } from "@vidbee/transcription/Checkpoint.model";
import * as L from "@vidbee/transcription/Literal.model";
import * as B from "@vidbee/transcription/Model.model";
import * as P from "@vidbee/transcription/Pipeline.model";
import * as T from "@vidbee/transcription/Transcript.model";
import * as S from "effect/Schema";
import { RpcArray, RpcMutableArray, RpcOptional } from "../renderer/src/transport/RpcField.model.js";
import { DownloadHistoryItem } from "./History.model.js";

const $I = $DesktopId.create("shared/Transcript.model");

/**
 * Classifies transcription queue state, including no-speech, cancellation and scheduled retries.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ListState } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ListState)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ListState = LiteralKit([
  "none",
  "queued",
  "running",
  "completed",
  "no-speech",
  "failed",
  "cancelled",
  "retry-scheduled",
]).pipe(
  $I.annoteSchema("ListState", { description: "Library lifecycle interpreted from the selected source and task." })
);
/**
 * Projects a transcription list row with model, language and persistence timestamps.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ListRecord } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ListRecord)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ListRecord = S.Struct({
  asrTier: S.NullOr(S.String),
  createdAt: S.Finite,
  id: S.String,
  language: S.NullOr(S.String),
  modelVersion: S.String,
  resultKind: S.String,
  sourceKind: L.TranscriptSourceKind,
  updatedAt: S.Finite,
}).pipe($I.annoteSchema("ListRecord", { description: "Selected stored metadata without caption bodies." }));
/**
 * Preserves task origin and an omitted, unset, or linked conversation.
 */
const Creation = S.Struct({
  ...Q.TaskCreationMetadata.fields,
  agentConversation: Q.TaskCreationMetadata.fields.agentConversation.schema.pipe(S.toType, RpcOptional),
}).pipe($I.annoteSchema("Creation", { description: "Task provenance, including a conversation link when supplied." }));
/**
 * Preserves an incrementally recognized segment and its word observations.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PartialSegment } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PartialSegment)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PartialSegment = S.Struct({
  ...P.PipelineSegment.fields,
  words: T.TranscriptWord.pipe(RpcMutableArray, RpcOptional),
}).pipe(
  $I.annoteSchema("PartialSegment", { description: "Partial Segment boundary in the desktop transport contract." })
);
const common = {
  asrTier: S.NullOr(L.AsrTierId),
  creation: RpcOptional(Creation),
  downloadTaskId: S.String,
  error: S.NullOr(S.String),
  listState: ListState,
  rediarize: S.Boolean,
  sourceFilePath: S.NullOr(S.String),
  sourceKind: S.NullOr(L.TranscriptSourceKind),
  speakerCount: L.SpeakerCount,
  stage: S.NullOr(S.String),
  stageHistory: RpcMutableArray(PersistedStage),
  title: S.NullOr(S.String),
  transcriptId: S.NullOr(S.String),
  transcriptionTaskId: S.NullOr(S.String),
  updatedAt: S.Finite,
};
/**
 * Preserves a transcription status observation and associated record.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Status } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Status)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Status extends S.Opaque<Status, { readonly brand: unique symbol }>()(
  S.Struct({ ...common, record: S.NullOr(ListRecord) }).pipe(
    $I.annoteSchema("Status", { description: "Compact library snapshot; no filesystem scan or body hydration." })
  )
) {}
/**
 * Preserves a transcription detail read with its source observations.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Detail } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Detail)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Detail extends S.Opaque<Detail, { readonly brand: unique symbol }>()(
  S.Struct({
    ...common,
    record: S.NullOr(T.StoredTranscriptRecord),
    sources: RpcMutableArray(T.TranscriptSourceOption),
  }).pipe($I.annoteSchema("Detail", { description: "Hydrated selected transcript including its source choices." }))
) {}
/**
 * Preserves a completed transcription update and its source observations.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Updated } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Updated)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Updated extends S.Opaque<Updated, { readonly brand: unique symbol }>()(
  S.Struct({ ...Status.fields, sources: RpcMutableArray(T.TranscriptSourceOption) }).pipe(
    $I.annoteSchema("Updated", { description: "Live compact update with source options, without segment bodies." })
  )
) {}
/**
 * Carries incremental segments with their transcription and originating download identities.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Partial } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Partial)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Partial extends S.Opaque<Partial, { readonly brand: unique symbol }>()(
  S.Struct({ downloadTaskId: S.String, taskId: S.String, segments: RpcMutableArray(PartialSegment) }).pipe(
    $I.annoteSchema("Partial", {
      description: "Replaceable whole partial segment list, including the possibly empty task identity.",
    })
  )
) {}
/**
 * Describes subtitle cues with language, source provenance and transcript update identity.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Cues } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Cues)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Cues extends S.Opaque<Cues, { readonly brand: unique symbol }>()(
  S.Struct({
    language: S.NullOr(S.String),
    segments: RpcMutableArray(T.TranscriptPlaybackCue),
    sourceKind: L.TranscriptSourceKind,
    snapshotSourceKind: S.NullOr(L.TranscriptSourceKind),
    transcriptId: S.String,
    updatedAt: S.Finite,
  }).pipe($I.annoteSchema("Cues", { description: "Playback body without word timestamps." }))
) {}
/**
 * Defines one subtitle cue using millisecond start and end times and visible text.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { SourceCue } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(SourceCue)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceCue = S.Struct({ startMs: S.Finite, endMs: S.Finite, text: S.String }).pipe(
  $I.annoteSchema("SourceCue", { description: "Unactivated secondary source caption." })
);
/**
 * Admits a positive-infinite ASS end only for unactivated sidecar cues.
 *
 * **Example** (Accept an ASS cue with an overflowing end)
 *
 * ```ts
 * import { SourceCues } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * export const decoded = S.decodeResult(SourceCues)([{ startMs: 1000, endMs: Infinity, text: "Line" }]);
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
const OverflowSourceCue = S.Struct({
  startMs: S.Finite,
  endMs: S.declare((value): value is number => value === Number.POSITIVE_INFINITY),
  text: S.String,
  id: S.optionalKey(S.Never),
}).pipe($I.annoteSchema("OverflowSourceCue", { description: "Raw ASS caption whose end time overflowed." }));

/**
 * Preserves the ordered subtitle cue collection used for export.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { SourceCues } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(SourceCues)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceCues = RpcMutableArray(S.Union([T.TranscriptPlaybackCue, SourceCue, OverflowSourceCue])).pipe(
  $I.annoteSchema("SourceCues", {
    description: "Stored cues retain metadata; sidecar cues contain only times and text.",
  })
);
/**
 * Selects soft subtitle attachment or hard subtitle burn-in for export.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Mode } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Mode)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Mode = LiteralKit(["soft", "hard"]).pipe(
  $I.annoteSchema("Mode", { description: "Mux subtitle track or burn captions into video." })
);
/**
 * Validates subtitle export input, source path, text and default output filename.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ExportInput } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ExportInput)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ExportInput extends S.Opaque<ExportInput, { readonly brand: unique symbol }>()(
  S.Struct({ defaultFileName: S.String, mode: Mode, sourcePath: S.String, subtitleText: S.String }).pipe(
    $I.annoteSchema("ExportInput", { description: "Video export consumes caller-produced subtitle bytes." })
  )
) {}
/**
 * Reports subtitle export completion or a missing-source or audio-only outcome.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ExportResult } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ExportResult)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ExportResult = S.Union([
  S.Struct({ status: S.tag("saved"), path: S.String }),
  S.Struct({ status: S.tag("canceled") }),
  S.Struct({ status: S.tag("unavailable"), reason: LiteralKit(["missing-source", "audio-only"]) }),
  S.Struct({ status: S.tag("failed"), message: S.String }),
]).pipe(
  S.toTaggedUnion("status"),
  $I.annoteSchema("ExportResult", { description: "Expected video export outcomes; cleanup can separately fail." })
);
/**
 * Describes progress of a subtitle export operation.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ExportProgress } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ExportProgress)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ExportProgress = S.Struct({ percent: S.NullOr(S.Finite) }).pipe(
  $I.annoteSchema("ExportProgress", { description: "Global live export progress; null means unknown duration." })
);
/**
 * Preserves the transcription change variants consumed by renderer subscriptions.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Changes } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Changes)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Changes = S.Union([
  S.Struct({ kind: S.tag("updated"), value: Updated }),
  S.Struct({ kind: S.tag("partial"), value: Partial }),
]).pipe(
  S.toTaggedUnion("kind"),
  $I.annoteSchema("Changes", { description: "Ordered live transcript observations; partial flush precedes update." })
);
/**
 * Carries an edit to an existing transcription segment, including optional timing, speaker and text changes.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Patch } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Patch)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Patch = S.Struct({
  downloadId: S.String,
  segmentId: S.String,
  endMs: RpcOptional(S.Finite),
  speakerId: S.String.pipe(S.NullOr, RpcOptional),
  startMs: RpcOptional(S.Finite),
  text: RpcOptional(S.String),
}).pipe($I.annoteSchema("Patch", { description: "Edit the currently viewed transcript at execution time." }));
/**
 * Carries a new transcription segment and its relative or millisecond insertion position.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Insert } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Insert)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Insert = S.Struct({
  downloadId: S.String,
  afterId: S.String.pipe(S.NullOr, RpcOptional),
  beforeId: S.String.pipe(S.NullOr, RpcOptional),
  atMs: RpcOptional(S.Finite),
  speakerId: S.String.pipe(S.NullOr, RpcOptional),
  text: RpcOptional(S.String),
}).pipe($I.annoteSchema("Insert", { description: "Desktop insertion surface excludes explicit start and end times." }));
/**
 * Reports imported media and rejected paths with their rejection reasons.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ImportResult } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ImportResult)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ImportResult = S.Struct({
  imported: RpcMutableArray(
    S.Struct({
      path: S.String,
      downloadId: S.String,
      created: S.Boolean,
      reused: S.Boolean,
      historyItem: DownloadHistoryItem,
    })
  ),
  rejected: RpcMutableArray(S.Struct({ path: S.String, reason: LiteralKit(["missing", "not-media"]) })),
}).pipe($I.annoteSchema("ImportResult", { description: "Ordered local import outcomes with complete history rows." }));
/**
 * Advertises a cloud transcription model and its credit rate per second.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { CloudModel } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(CloudModel)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CloudModel = S.StructWithRest(S.Struct({ id: S.String, name: S.String, creditsPerSecond: S.Finite }), [
  S.Record(S.String, S.Unknown),
]).pipe(
  $I.annoteSchema("CloudModel", {
    description: "Catalog model fields checked by desktop; extra server metadata survives.",
  })
);
/**
 * Advertises available cloud transcription models and the default model ID.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { CloudCatalog } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(CloudCatalog)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CloudCatalog = S.StructWithRest(S.Struct({ defaultModelId: S.String, models: RpcArray(CloudModel) }), [
  S.Record(S.String, S.Unknown),
]).pipe(
  $I.annoteSchema("CloudCatalog", {
    description: "Desktop checks model entries and membership; maximum audio hints are unchecked metadata.",
  })
);
/**
 * Decoded representation of {@link ListState}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ListState = typeof ListState.Type;
/**
 * Decoded representation of {@link ListRecord}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ListRecord = typeof ListRecord.Type;
/**
 * Decoded representation of {@link SourceCue}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type SourceCue = typeof SourceCue.Type;
/**
 * Decoded representation of {@link SourceCues}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type SourceCues = typeof SourceCues.Type;
/**
 * Decoded representation of {@link Mode}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type Mode = typeof Mode.Type;
/**
 * Decoded representation of {@link ExportResult}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ExportResult = typeof ExportResult.Type;
/**
 * Decoded representation of {@link ExportProgress}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ExportProgress = typeof ExportProgress.Type;
/**
 * Decoded representation of {@link Changes}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type Changes = typeof Changes.Type;
/**
 * Decoded representation of {@link Patch}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type Patch = typeof Patch.Type;
/**
 * Decoded representation of {@link Insert}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type Insert = typeof Insert.Type;
/**
 * Decoded representation of {@link ImportResult}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ImportResult = typeof ImportResult.Type;
/**
 * Decoded representation of {@link CloudModel}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type CloudModel = typeof CloudModel.Type;
/**
 * Decoded representation of {@link CloudCatalog}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type CloudCatalog = typeof CloudCatalog.Type;
/**
 * Identifies the local transcription model tier being transferred.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ModelTransfer } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ModelTransfer)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ModelTransfer = S.Struct({ ...B.ModelDownloadProgress.fields, tier: RpcOptional(L.AsrTierId) }).pipe(
  $I.annoteSchema("ModelTransfer", { description: "Model Transfer boundary in the desktop transport contract." })
);
/**
 * Decoded representation of {@link ModelTransfer}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ModelTransfer = typeof ModelTransfer.Type;
/**
 * Preserves installed and downloading model state and machine-specific recommendations.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ModelStatus } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ModelStatus)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ModelStatus = S.Struct({
  ...B.ModelStatus.fields,
  pendingTiers: L.AsrTierId.pipe(RpcMutableArray, RpcOptional),
  downloading: S.NullOr(ModelTransfer),
  downloads: RpcMutableArray(ModelTransfer),
  machine: RpcOptional(B.MachineProfileStatus),
  recommended: L.AsrTierId.pipe(RpcMutableArray, RpcOptional),
  language: RpcOptional(S.String),
}).pipe($I.annoteSchema("ModelStatus", { description: "Model Status boundary in the desktop transport contract." }));
/**
 * Decoded representation of {@link ModelStatus}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ModelStatus = typeof ModelStatus.Type;
/**
 * Decoded representation of {@link PartialSegment}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type PartialSegment = typeof PartialSegment.Type;
/**
 * Validates accepted cloud work by request ID, model ID, text and charged credits while retaining additional response fields.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { CloudAccepted } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(CloudAccepted)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CloudAccepted = S.StructWithRest(
  S.Struct({ requestId: S.String, modelId: S.String, text: S.String, credits: S.Finite }),
  [S.Record(S.String, S.Unknown)]
).pipe(
  $I.annoteSchema("CloudAccepted", {
    description: "Cloud Accepted boundary in the desktop transport contract.",
  })
);
/**
 * Decoded representation of {@link CloudAccepted}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type CloudAccepted = typeof CloudAccepted.Type;
/**
 * Projects the transcription pipeline result and observed language without narrowing away the native language observation.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { CloudObservedPipeline } from "./Transcript.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(CloudObservedPipeline)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CloudObservedPipeline = S.Struct({ ...P.PipelineResult.fields, language: S.Unknown }).pipe(
  $I.annoteSchema("CloudObservedPipeline", {
    description: "Cloud Observed Pipeline boundary in the desktop transport contract.",
  })
);
/**
 * Decoded representation of {@link CloudObservedPipeline}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type CloudObservedPipeline = typeof CloudObservedPipeline.Type;
