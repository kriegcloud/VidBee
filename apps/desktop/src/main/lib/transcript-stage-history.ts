import * as A from "effect/Array";
import { dual } from "effect/Function";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { TranscriptStageTiming } from "@vidbee/transcription";

type StageTask = Pick<Task, "status" | "enteredStatusAt"> | undefined;

/** Restore queue and pipeline clocks from persisted task state before worker stages exist.
 *
 * **Example** (Use the transcriptStageHistory projection)
 *
 * ```ts
 * import { transcriptStageHistory } from "./transcript-stage-history.js"
 * export const project = transcriptStageHistory
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const transcriptStageHistory: {
  (stage: string | null, history?: TranscriptStageTiming[]): (task: StageTask) => TranscriptStageTiming[];
  (task: StageTask, stage: string | null, history?: TranscriptStageTiming[]): TranscriptStageTiming[];
} = dual(
  (args) => args.length >= 2 && !A.isArray(args[1]),
  (task: StageTask, stage: string | null, history: TranscriptStageTiming[] = []): TranscriptStageTiming[] => {
    if (task == null) {
      return history;
    }
    if (task.status === "queued" || task.status === "retry-scheduled") {
      return [{ stage: task.status, startedAt: task.enteredStatusAt }];
    }
    if (history.length > 0) {
      return history;
    }
    if (task.status === "running" || task.status === "processing" || task.status === "paused") {
      return [{ stage: stage ?? "preparing-audio", startedAt: task.enteredStatusAt }];
    }
    return [];
  }
);
