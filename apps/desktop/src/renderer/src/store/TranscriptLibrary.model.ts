import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { TaskCreationMetadata } from "@vidbee/task-queue/Task.model";
import { SpeakerCount } from "@vidbee/transcription/Literal.model";
import * as S from "effect/Schema";

/**
 * Compact transcript list status for library rows.
 *
 * **Example** (Decode a completed row)
 *
 * ```ts
 * import { TranscriptListState } from "./TranscriptLibrary.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * const decoded = S.decodeUnknownResult(TranscriptListState)("completed")
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TranscriptListState = LiteralKit([
  "none",
  "queued",
  "running",
  "completed",
  "no-speech",
  "failed",
  "cancelled",
  "retry-scheduled",
]);

/**
 * Decoded library row status.
 *
 * @category type-level
 * @since 0.0.0
 */
export type TranscriptListState = typeof TranscriptListState.Type;

/**
 * Whether a transcript record is speech or an empty result.
 *
 * **Example** (Transcript body)
 *
 * ```ts
 * import { TranscriptResultKind } from "./TranscriptLibrary.model.js"
 * TranscriptResultKind.pipe // schema exists
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TranscriptResultKind = LiteralKit(["no-speech", "transcript"]);

/** @category type-level @since 0.0.0 */
export type TranscriptResultKind = typeof TranscriptResultKind.Type;

/**
 * Source selected for transcript body text.
 *
 * **Example** (Automatic speech recognition)
 *
 * ```ts
 * import { TranscriptBodySourceKind } from "./TranscriptLibrary.model.js"
 * import * as S from "effect/Schema"
 * S.decodeUnknownSync(TranscriptBodySourceKind)("asr") // => "asr"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TranscriptBodySourceKind = LiteralKit(["asr", "captions"]);

/** @category type-level @since 0.0.0 */
export type TranscriptBodySourceKind = typeof TranscriptBodySourceKind.Type;

/**
 * Speaker row in a transcript record.
 *
 * **Example** (Decode a speaker row)
 *
 * ```ts
 * import { TranscriptSpeakerView } from "./TranscriptLibrary.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * const decoded = S.decodeUnknownResult(TranscriptSpeakerView)({
 *   displayName: "Host",
 *   id: "sp-1",
 *   sortIndex: 0,
 *   speakerKey: "speaker_0"
 * })
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TranscriptSpeakerView = S.Struct({
  displayName: S.String,
  id: S.String,
  sortIndex: S.Int,
  speakerKey: S.String,
});

/** @category type-level @since 0.0.0 */
export type TranscriptSpeakerView = typeof TranscriptSpeakerView.Type;

/**
 * Timed token in a transcript segment.
 *
 * **Example** (Decode a word)
 *
 * ```ts
 * import { TranscriptWordView } from "./TranscriptLibrary.model.js"
 * import * as S from "effect/Schema"
 * S.decodeUnknownSync(TranscriptWordView)({ endMs: 2, startMs: 1, text: "hi" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TranscriptWordView = S.Struct({
  endMs: S.Finite,
  startMs: S.Finite,
  text: S.String,
});

/** @category type-level @since 0.0.0 */
export type TranscriptWordView = typeof TranscriptWordView.Type;

/**
 * Segment row used by playback and export views.
 *
 * **Example** (Decode a segment)
 *
 * ```ts
 * import { TranscriptSegmentView } from "./TranscriptLibrary.model.js"
 * import * as S from "effect/Schema"
 * const row = {
 *   confidence: 1,
 *   endMs: 1000,
 *   id: "seg-1",
 *   sortIndex: 0,
 *   speakerId: null,
 *   startMs: 0,
 *   text: "hello"
 * }
 * S.decodeUnknownSync(TranscriptSegmentView)(row).text // => "hello"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TranscriptSegmentView = S.Struct({
  confidence: S.NullOr(S.Finite),
  endMs: S.Finite,
  id: S.String,
  sortIndex: S.Int,
  speakerId: S.NullOr(S.String),
  startMs: S.Finite,
  text: S.String,
  words: TranscriptWordView.pipe(S.Array, S.mutable, S.optional),
});

/** @category type-level @since 0.0.0 */
export type TranscriptSegmentView = typeof TranscriptSegmentView.Type;

const TranscriptSourceOption = S.Struct({
  auto: S.Boolean,
  key: S.String,
  kind: TranscriptBodySourceKind,
  language: S.NullOr(S.String),
  languageCode: S.NullOr(S.String),
  selected: S.Boolean,
});

const TranscriptRecordView = S.Struct({
  asrTier: S.String.pipe(S.NullOr, S.optional),
  createdAt: S.Finite.pipe(S.optional),
  id: S.String,
  language: S.String.pipe(S.NullOr, S.optional),
  modelVersion: S.String.pipe(S.optional),
  resultKind: TranscriptResultKind,
  segments: TranscriptSegmentView.pipe(S.Array, S.mutable, S.optional),
  segmentsLoaded: S.Boolean.pipe(S.optional),
  sourceKind: TranscriptBodySourceKind.pipe(S.optional),
  speakers: TranscriptSpeakerView.pipe(S.Array, S.mutable, S.optional),
  updatedAt: S.Finite.pipe(S.optional),
});

/**
 * Transcript detail snapshot consumed by renderer stores.
 *
 * **Example** (Decode a row)
 *
 * ```ts
 * import { TranscriptSnapshotView } from "./TranscriptLibrary.model.js"
 * import * as S from "effect/Schema"
 * const snap = {
 *   downloadTaskId: "task-a",
 *   error: null,
 *   listState: "completed",
 *   record: null,
 *   sourceFilePath: null,
 *   stage: null,
 *   transcriptId: null,
 *   transcriptionTaskId: null
 * }
 * S.decodeUnknownSync(TranscriptSnapshotView)(snap).downloadTaskId // => "task-a"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TranscriptSnapshotView = S.Struct({
  asrTier: S.String.pipe(S.NullOr, S.optional),
  bodyStale: S.Boolean.pipe(S.optional),
  bodyUpdatedAt: S.Finite.pipe(S.optional),
  creation: TaskCreationMetadata.pipe(S.optional, S.mutableKey),
  downloadTaskId: S.String,
  error: S.NullOr(S.String),
  listState: TranscriptListState,
  record: S.NullOr(TranscriptRecordView),
  rediarize: S.Boolean.pipe(S.optional),
  sourceFilePath: S.NullOr(S.String),
  sourceKind: TranscriptBodySourceKind.pipe(S.NullOr, S.optional),
  sources: TranscriptSourceOption.pipe(S.Array, S.mutable, S.optional),
  speakerCount: SpeakerCount.pipe(S.optional),
  stage: S.NullOr(S.String),
  stageHistory: S.Struct({ stage: S.String, startedAt: S.Finite }).pipe(S.Array, S.mutable, S.optional),
  title: S.String.pipe(S.NullOr, S.optional),
  transcriptId: S.NullOr(S.String),
  transcriptionTaskId: S.NullOr(S.String),
  updatedAt: S.Finite.pipe(S.optional),
});

/** @category type-level @since 0.0.0 */
export type TranscriptSnapshotView = typeof TranscriptSnapshotView.Type;
