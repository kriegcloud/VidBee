import type { TaskCreationMetadata } from "@vidbee/task-queue";
import type { SpeakerCount } from "@vidbee/transcription/asr";

/**
 * Compact transcript list status for library rows.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptListState =
  | "none"
  | "queued"
  | "running"
  | "completed"
  | "no-speech"
  | "failed"
  | "cancelled"
  | "retry-scheduled";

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
    readonly resultKind: "no-speech" | "transcript";
    readonly segments?: TranscriptSegmentView[];
    readonly segmentsLoaded?: boolean;
    readonly sourceKind?: "asr" | "captions";
    readonly speakers?: TranscriptSpeakerView[];
    readonly updatedAt?: number;
  } | null;
  readonly rediarize?: boolean;
  readonly sourceFilePath: string | null;
  readonly sourceKind?: "asr" | "captions" | null;
  readonly sources?: Array<{
    auto: boolean;
    key: string;
    kind: "asr" | "captions";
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
