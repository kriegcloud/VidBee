import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as Option from "effect/Option";

/**
 * Agent run status values referenced by download-row chips (mirrors shared AgentRunStatus).
 *
 * **Example** (Running status)
 *
 * ```ts
 * import { AgentTaskRunStatus } from "./AgentTaskIndicatorPresentation.model.js"
 * AgentTaskRunStatus.Type // => "running" | "completed" | ...
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const AgentTaskRunStatus = LiteralKit(["running", "completed", "aborted", "error", "interrupted"]);
/**
 * Agent run status inferred from {@link AgentTaskRunStatus}.
 *
 * @category models
 * @since 0.0.0
 */
export type AgentTaskRunStatus = typeof AgentTaskRunStatus.Type;

/**
 * Distinct model chips rendered before overflow moves to the tooltip.
 *
 * **Example** (Max stacked chips)
 *
 * ```ts
 * import { agentTaskIndicatorMaxStackedChips } from "./AgentTaskIndicatorPresentation.model.js"
 * agentTaskIndicatorMaxStackedChips // => 3
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const agentTaskIndicatorMaxStackedChips = 3 as const;

/**
 * Model id recorded for VidBee Cloud runs.
 *
 * **Example** (Cloud model id)
 *
 * ```ts
 * import { agentTaskVidbeeCloudModelId } from "./AgentTaskIndicatorPresentation.model.js"
 * agentTaskVidbeeCloudModelId // => "vidbee-cloud"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const agentTaskVidbeeCloudModelId = "vidbee-cloud" as const;

/**
 * Chip status keys shown on download rows for agent runs.
 *
 * **Example** (Failed chip key)
 *
 * ```ts
 * import { AgentTaskStatusKey } from "./AgentTaskIndicatorPresentation.model.js"
 * AgentTaskStatusKey.Type // => "running" | "completed" | "failed" | "stopped"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const AgentTaskStatusKey = LiteralKit(["running", "completed", "failed", "stopped"]);
/**
 * Chip status key inferred from {@link AgentTaskStatusKey}.
 *
 * @category models
 * @since 0.0.0
 */
export type AgentTaskStatusKey = typeof AgentTaskStatusKey.Type;

const agentTaskStatusKeyLookup: Record<AgentTaskRunStatus, AgentTaskStatusKey> = {
  running: "running",
  completed: "completed",
  error: "failed",
  aborted: "stopped",
  interrupted: "stopped",
};

/**
 * Normalize agent run status to download-row chip status keys.
 *
 * **Example** (Error maps to failed)
 *
 * ```ts
 * import { agentTaskStatusKey } from "./AgentTaskIndicatorPresentation.model.js"
 * agentTaskStatusKey("error") // => "failed"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const agentTaskStatusKey = (status: AgentTaskRunStatus): AgentTaskStatusKey => agentTaskStatusKeyLookup[status];

/**
 * Tooltip status text classes keyed by chip status.
 *
 * **Example** (Running class)
 *
 * ```ts
 * import { agentTaskStatusTextClass } from "./AgentTaskIndicatorPresentation.model.js"
 * agentTaskStatusTextClass.running // => "text-primary"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const agentTaskStatusTextClass: Record<AgentTaskStatusKey, string> = {
  running: "text-primary",
  completed: "opacity-70",
  failed: "text-destructive",
  stopped: "opacity-70",
};

type AgentTaskNameInput = {
  readonly promptId: string;
  readonly title: string;
};

const taskTitlePresent = (value: unknown): boolean => Boolean(value);

const agentTaskFallbackTitleBody = (
  task: AgentTaskNameInput,
  chatPromptId: string,
  t: (key: string) => string
): string => {
  if (task.promptId === chatPromptId) {
    return taskTitlePresent(task.title) ? task.title : t("transcript.promptHistoryChat");
  }
  return taskTitlePresent(task.title) ? task.title : t("transcript.promptHistoryChat");
};

/**
 * Resolve the visible agent task label without loading prompt metadata.
 *
 * **Example** (Use stored title)
 *
 * ```ts
 * import { agentTaskFallbackTitle } from "./AgentTaskIndicatorPresentation.model.js"
 * agentTaskFallbackTitle({ promptId: "p", title: "Summarize" }, "chat", (k) => k) // => "Summarize"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const agentTaskFallbackTitle: {
  (task: AgentTaskNameInput, chatPromptId: string, t: (key: string) => string): string;
  (chatPromptId: string, t: (key: string) => string): (task: AgentTaskNameInput) => string;
} = dual(3, agentTaskFallbackTitleBody);

/**
 * Deduplicate stacked chips by stable icon identity, preserving first-seen order.
 *
 * **Example** (Keep first duplicate)
 *
 * ```ts
 * import { agentTaskDistinctChipIndices } from "./AgentTaskIndicatorPresentation.model.js"
 * agentTaskDistinctChipIndices([{ key: "a" }, { key: "a" }, { key: "b" }], 3) // => [0, 2]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const agentTaskDistinctChipIndices: {
  <A>(rows: ReadonlyArray<{ readonly key: A }>, max: number): ReadonlyArray<number>;
  <A>(max: number): (rows: ReadonlyArray<{ readonly key: A }>) => ReadonlyArray<number>;
} = dual(2, <A>(rows: ReadonlyArray<{ readonly key: A }>, max: number): ReadonlyArray<number> => {
  const indices: number[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const key = rows[index]?.key;
    if (key === undefined) continue;
    const first = Option.getOrNull(Arr.findFirstIndex(rows, (row) => row.key === key));
    if (first === null || first !== index) continue;
    indices.push(index);
    if (indices.length >= max) break;
  }
  return indices;
});
