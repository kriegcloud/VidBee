import {
  DEFAULT_ASR_TIER,
  DEFAULT_SPEAKER_COUNT,
  isAsrTierId,
  parseAsrTier,
  parseSpeakerCount,
  readTranscriptionOptions,
} from "@vidbee/transcription";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as O from "effect/Option";
import { readTaskCreation } from "./DownloadProjection.program.js";
import type { Task, TaskCreationMetadata } from "@vidbee/task-queue/Task.model";
import type {
  AsrTierId,
  SpeakerCount,
  TranscriptionStage,
  TranscriptSourceKind,
  TranscriptSourceOption,
  TranscriptStageTiming,
} from "@vidbee/transcription";
import type { StoredTranscriptHead } from "@vidbee/transcription/Transcript.model";

/** Library transcription lifecycle state.
 *
 * **Example** (Use the TranscriptListState type)
 *
 * ```ts
 * import type { TranscriptListState } from "./transcript-list-snapshot.js"
 * export type Value = TranscriptListState
 * ```
 *
 * @category type-level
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

/** List row stored for one download. Caption text and word timestamps are absent.
 *
 * **Example** (Use the TranscriptListRecord type)
 *
 * ```ts
 * import type { TranscriptListRecord } from "./transcript-list-snapshot.js"
 * export type Value = TranscriptListRecord
 * ```
 *
 * @category type-level
 * @since 0.0.0
 */
export interface TranscriptListRecord<Kind extends string = "transcript" | "no-speech"> {
  asrTier: string | null;
  createdAt: number;
  id: string;
  language: string | null;
  modelVersion: string;
  resultKind: Kind;
  sourceKind: TranscriptSourceKind;
  updatedAt: number;
}

/** Status-map and `transcript:updated` payload. `sources` stay on the detail snapshot.
 *
 * **Example** (Use the TranscriptListSnapshot type)
 *
 * ```ts
 * import type { TranscriptListSnapshot } from "./transcript-list-snapshot.js"
 * export type Value = TranscriptListSnapshot
 * ```
 *
 * @category type-level
 * @since 0.0.0
 */
export interface TranscriptListSnapshot<
  Kind extends string = "transcript" | "no-speech",
  Stage extends string = TranscriptionStage,
> {
  asrTier: AsrTierId | null;
  creation?: TaskCreationMetadata | undefined;
  downloadTaskId: string;
  error: string | null;
  listState: TranscriptListState;
  record: TranscriptListRecord<Kind> | null;
  rediarize: boolean;
  sourceFilePath: string | null;
  sourceKind: TranscriptSourceKind | null;
  speakerCount: SpeakerCount;
  stage: Stage | null;
  stageHistory: TranscriptStageTiming[];
  title: string | null;
  transcriptId: string | null;
  transcriptionTaskId: string | null;
  updatedAt: number;
}

/**
 * True when this transcription child is relabeling speakers, not running ASR.
 *
 * @param task Active or latest transcription child.
 *
 * **Example** (Use the isRediarizeTask projection)
 *
 * ```ts
 * import { isRediarizeTask } from "./transcript-list-snapshot.js"
 * export const project = isRediarizeTask
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const isRediarizeTask = (task: Task | undefined): boolean =>
  Boolean(task && readTranscriptionOptions(task.input)?.rediarize);

/**
 * Keep an existing transcript visible when a speaker overlay ends without a new commit.
 *
 * @param task Latest transcription child.
 * @param record Current stored transcript, if any.
 */
const listStateFromFinishedRediarize = (
  task: Task,
  record: { resultKind: string } | null
): TranscriptListState | null => {
  if (!(isRediarizeTask(task) && record != null)) {
    return null;
  }
  if (record.resultKind === "no-speech") {
    return "no-speech";
  }
  if (record.resultKind === "transcript") {
    return "completed";
  }
  return null;
};

/**
 * Compact library status from the active task and the listed transcript head.
 *
 * @param task Active or latest transcription child.
 * @param record Selected head, or the latest head when the selected source has no row.
 *
 * **Example** (Use the listStateOf projection)
 *
 * ```ts
 * import { listStateOf } from "./transcript-list-snapshot.js"
 * export const project = listStateOf
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const listStateOf: {
  (record: { resultKind: string } | null): (task: Task | undefined) => TranscriptListState;
  (task: Task | undefined, record: { resultKind: string } | null): TranscriptListState;
} = dual(2, (task: Task | undefined, record: { resultKind: string } | null): TranscriptListState => {
  if (task != null) {
    if (task.status === "queued") {
      return "queued";
    }
    if (task.status === "paused") {
      return task.statusReason === "crash-recovery" ? "running" : "queued";
    }
    if (task.status === "running" || task.status === "processing") {
      return "running";
    }
    if (task.status === "retry-scheduled") {
      return "retry-scheduled";
    }
    if (task.status === "failed") {
      return listStateFromFinishedRediarize(task, record) ?? "failed";
    }
    if (task.status === "cancelled") {
      return listStateFromFinishedRediarize(task, record) ?? "cancelled";
    }
    if (task.status === "completed") {
      const kind = task.output?.transcript?.resultKind ?? record?.resultKind;
      return kind === "no-speech" ? "no-speech" : "completed";
    }
  }
  if (record?.resultKind === "no-speech") {
    return "no-speech";
  }
  if (record?.resultKind === "transcript") {
    return "completed";
  }
  return "none";
});

/**
 * Map a running task's status reason onto a pipeline stage.
 *
 * @param task Active or latest transcription child.
 *
 * **Example** (Use the stageFromTask projection)
 *
 * ```ts
 * import { stageFromTask } from "./transcript-list-snapshot.js"
 * export const project = stageFromTask
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const stageFromTask = (task: Task | undefined): TranscriptionStage | null => {
  if (task == null || (task.status !== "running" && task.status !== "processing")) {
    return null;
  }
  const reason = task.statusReason;
  if (
    reason === "preparing-models" ||
    reason === "preparing-audio" ||
    reason === "detecting-speech" ||
    reason === "diarizing" ||
    reason === "recognizing" ||
    reason === "committing"
  ) {
    return reason;
  }
  return task.status === "processing" ? "committing" : "recognizing";
};

/**
 * Copy the selected head into the list record. Bodies are not included.
 *
 * @param head Selected transcript head, or null when that source has no row.
 *
 * **Example** (Use the listRecordFromHead projection)
 *
 * ```ts
 * import { listRecordFromHead } from "./transcript-list-snapshot.js"
 * export const project = listRecordFromHead
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const listRecordFromHead = <Kind extends string>(
  head: (StoredTranscriptHead & { resultKind: Kind }) | null
): TranscriptListRecord<Kind> | null => {
  if (head == null) {
    return null;
  }
  return {
    asrTier: head.asrTier,
    createdAt: head.createdAt,
    id: head.id,
    language: head.language,
    modelVersion: head.modelVersion,
    resultKind: head.resultKind,
    sourceKind: head.sourceKind,
    updatedAt: head.updatedAt,
  };
};

/** Fields shared by a full snapshot and its list projection. */
interface TranscriptSnapshotCore {
  asrTier: AsrTierId | null;
  creation?: TaskCreationMetadata | undefined;
  downloadTaskId: string;
  error: string | null;
  listState: TranscriptListState;
  record: {
    asrTier: string | null;
    createdAt: number;
    id: string;
    language: string | null;
    modelVersion: string;
    resultKind: "transcript" | "no-speech";
    sourceKind: TranscriptSourceKind;
    updatedAt: number;
  } | null;
  rediarize: boolean;
  sourceFilePath: string | null;
  sourceKind: TranscriptSourceKind | null;
  speakerCount: SpeakerCount;
  stage: TranscriptionStage | null;
  stageHistory: TranscriptStageTiming[];
  title: string | null;
  transcriptId: string | null;
  transcriptionTaskId: string | null;
  updatedAt: number;
}

/**
 * Drop caption bodies and source options before a snapshot crosses IPC.
 *
 * @param snapshot Full in-process snapshot. `record.segments` are ignored.
 *
 * **Example** (Use the toTranscriptListSnapshot projection)
 *
 * ```ts
 * import { toTranscriptListSnapshot } from "./transcript-list-snapshot.js"
 * export const project = toTranscriptListSnapshot
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const toTranscriptListSnapshot = (snapshot: TranscriptSnapshotCore): TranscriptListSnapshot => ({
  asrTier: snapshot.asrTier,
  creation: snapshot.creation,
  downloadTaskId: snapshot.downloadTaskId,
  error: snapshot.error,
  listState: snapshot.listState,
  record:
    snapshot.record != null
      ? {
          asrTier: snapshot.record.asrTier,
          createdAt: snapshot.record.createdAt,
          id: snapshot.record.id,
          language: snapshot.record.language,
          modelVersion: snapshot.record.modelVersion,
          resultKind: snapshot.record.resultKind,
          sourceKind: snapshot.record.sourceKind,
          updatedAt: snapshot.record.updatedAt,
        }
      : null,
  rediarize: snapshot.rediarize,
  sourceFilePath: snapshot.sourceFilePath,
  sourceKind: snapshot.sourceKind,
  speakerCount: snapshot.speakerCount,
  stage: snapshot.stage,
  stageHistory: snapshot.stageHistory,
  title: snapshot.title,
  transcriptId: snapshot.transcriptId,
  transcriptionTaskId: snapshot.transcriptionTaskId,
  updatedAt: snapshot.updatedAt,
});

/** Resolved view used to build either a full snapshot or a list snapshot.
 *
 * **Example** (Use the TranscriptViewModel type)
 *
 * ```ts
 * import type { TranscriptViewModel } from "./transcript-list-snapshot.js"
 * export type Value = TranscriptViewModel
 * ```
 *
 * @category type-level
 * @since 0.0.0
 */
export interface TranscriptViewModel<Kind extends string = "transcript" | "no-speech"> {
  active: Task | undefined;
  download: Task | undefined;
  downloadTaskId: string;
  latest: (StoredTranscriptHead & { resultKind: Kind }) | null;
  selected: (StoredTranscriptHead & { resultKind: Kind }) | null;
  sourceFilePath: string | null;
  sources: TranscriptSourceOption[];
  task: Task | undefined;
  title: string | null;
}

/**
 * Build the library payload from heads already chosen by `resolveTranscriptHeads`.
 *
 * @param view Selection, task, and display fields. No segment rows.
 * @param stage Live stage, if the task is running.
 * @param stageHistory Stage clock for the thinking steps.
 *
 * **Example** (Use the buildTranscriptListSnapshot projection)
 *
 * ```ts
 * import { buildTranscriptListSnapshot } from "./transcript-list-snapshot.js"
 * export const project = buildTranscriptListSnapshot
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const buildTranscriptListSnapshot: {
  <Stage extends string>(
    stage: Stage | null,
    stageHistory: TranscriptStageTiming[]
  ): <Kind extends string>(view: TranscriptViewModel<Kind>) => TranscriptListSnapshot<Kind, Stage>;
  <Kind extends string, Stage extends string>(
    view: TranscriptViewModel<Kind>,
    stage: Stage | null,
    stageHistory: TranscriptStageTiming[]
  ): TranscriptListSnapshot<Kind, Stage>;
} = dual(
  3,
  <Kind extends string, Stage extends string>(
    view: TranscriptViewModel<Kind>,
    stage: Stage | null,
    stageHistory: TranscriptStageTiming[]
  ): TranscriptListSnapshot<Kind, Stage> => {
    const listed = view.selected ?? view.latest;
    const selectedOption = O.getOrUndefined(A.findFirst(view.sources, (item) => item.selected));
    const asrSource = view.selected;
    return {
      asrTier:
        view.active != null
          ? parseAsrTier(view.active.input.options?.asrTier, DEFAULT_ASR_TIER)
          : isAsrTierId(asrSource?.asrTier)
            ? asrSource.asrTier
            : parseAsrTier(view.task?.input.options?.asrTier, DEFAULT_ASR_TIER),
      creation: view.task != null ? readTaskCreation(view.task) : undefined,
      downloadTaskId: view.downloadTaskId,
      error: view.task?.lastError?.rawMessage ?? null,
      listState: listStateOf(view.task, listed),
      record: listRecordFromHead(view.selected),
      rediarize: isRediarizeTask(view.active),
      sourceFilePath: view.sourceFilePath,
      sourceKind: selectedOption?.kind ?? view.selected?.sourceKind ?? (view.task != null ? "asr" : null),
      speakerCount: parseSpeakerCount(view.task?.input.options?.speakerCount, DEFAULT_SPEAKER_COUNT),
      stage,
      stageHistory,
      title: view.title,
      transcriptId: view.selected?.id ?? null,
      transcriptionTaskId: view.task?.id ?? listed?.transcriptionTaskId ?? null,
      updatedAt: Math.max(view.task?.updatedAt ?? 0, listed?.updatedAt ?? 0),
    };
  }
);
