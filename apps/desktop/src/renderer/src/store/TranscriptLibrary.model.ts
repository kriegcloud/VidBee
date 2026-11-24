import { LiteralKit } from "@vidbee/schema/LiteralKit";
import type { TaskCreationMetadata } from "@vidbee/task-queue";
import type { SpeakerCount } from "@vidbee/transcription/asr";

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

/** @category models @since 0.0.0 */
export interface TranscriptSpeakerView {
  readonly displayName: string;
  readonly id: string;
  readonly sortIndex: number;
  readonly speakerKey: string;
}

/** @category models @since 0.0.0 */
export interface TranscriptWordView {
  readonly endMs: number;
  readonly startMs: number;
  readonly text: string;
}

/** @category models @since 0.0.0 */
export interface TranscriptSegmentView {
  readonly confidence: number | null;
  readonly endMs: number;
  readonly id: string;
  readonly sortIndex: number;
  readonly speakerId: string | null;
  readonly startMs: number;
  readonly text: string;
  readonly words?: TranscriptWordView[];
}

/** @category models @since 0.0.0 */
export interface TranscriptSnapshotView {
  readonly asrTier?: string | null;
  readonly bodyStale?: boolean;
  readonly bodyUpdatedAt?: number;
  readonly creation?: TaskCreationMetadata;
  readonly downloadTaskId: string;
  readonly error: string | null;
  readonly listState: TranscriptListState;
  readonly record: {
    readonly asrTier?: string | null;
    readonly createdAt?: number;
    readonly id: string;
    readonly language?: string | null;
    readonly modelVersion?: string;
    readonly resultKind: TranscriptResultKind;
    readonly segments?: TranscriptSegmentView[];
    readonly segmentsLoaded?: boolean;
    readonly sourceKind?: TranscriptBodySourceKind;
    readonly speakers?: TranscriptSpeakerView[];
    readonly updatedAt?: number;
  } | null;
  readonly rediarize?: boolean;
  readonly sourceFilePath: string | null;
  readonly sourceKind?: TranscriptBodySourceKind | null;
  readonly sources?: Array<{
    auto: boolean;
    key: string;
    kind: TranscriptBodySourceKind;
    language: string | null;
    languageCode: string | null;
    selected: boolean;
  }>;
  readonly speakerCount?: SpeakerCount;
  readonly stage: string | null;
  readonly stageHistory?: Array<{ stage: string; startedAt: number }>;
  readonly title?: string | null;
  readonly transcriptId: string | null;
  readonly transcriptionTaskId: string | null;
  readonly updatedAt?: number;
}
