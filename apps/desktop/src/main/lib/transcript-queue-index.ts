import * as A from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Option";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { TaskPage } from "@vidbee/task-queue/TaskStore.service";

/** Statuses `findActiveTranscription` treats as an in-flight transcription child. */
const ACTIVE_TRANSCRIPTION = HashSet.fromIterable<string>([
  "queued",
  "running",
  "processing",
  "paused",
  "retry-scheduled",
]);

/** One queue read is enough for the whole library. Larger histories stay one pass. */
const QUEUE_PAGE_LIMIT = 1_000_000;

/** Transcription children for one download, newest first, plus the active child.
 *
 * **Example** (Use the TranscriptQueueChildren type)
 *
 * ```ts
 * import type { TranscriptQueueChildren } from "./transcript-queue-index.js"
 * export type Value = TranscriptQueueChildren
 * ```
 *
 * @category type-level
 * @since 0.0.0
 */
export interface TranscriptQueueChildren {
  active: Task | undefined;
  children: Task[];
}

/**
 * Prefer a running or processing child, then the newest other active child.
 * Matches `findActiveTranscription` when `children` is newest first.
 *
 * @param children Transcription tasks for one download, newest first.
 *
 * **Example** (Use the pickActiveTranscription projection)
 *
 * ```ts
 * import { pickActiveTranscription } from "./transcript-queue-index.js"
 * export const project = pickActiveTranscription
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const pickActiveTranscription = (children: readonly Task[]): Task | undefined =>
  O.getOrUndefined(A.findFirst(children, (task) => task.status === "running" || task.status === "processing")) ??
  O.getOrUndefined(A.findFirst(children, (task) => HashSet.has(ACTIVE_TRANSCRIPTION, task.status)));

/**
 * Read the queue once and group transcription children by parent download.
 * Callers must not call `queue.list({ parentId })` again while building the library.
 *
 * @param queue Desktop task queue.
 *
 * **Example** (Use the readTranscriptQueueIndex projection)
 *
 * ```ts
 * import { readTranscriptQueueIndex } from "./transcript-queue-index.js"
 * export const project = readTranscriptQueueIndex
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const readTranscriptQueueIndex = (queue: {
  readonly list: (options: { cursor: string | null; limit: number }) => TaskPage;
}): { childrenByParent: HashMap.HashMap<string, TranscriptQueueChildren>; tasks: Task[] } => {
  const tasks: Task[] = [];
  let cursor: string | null = null;
  do {
    const page = queue.list({ cursor, limit: QUEUE_PAGE_LIMIT });
    for (const task of page.tasks) {
      tasks.push(task);
    }
    cursor = page.nextCursor;
  } while (cursor);
  let grouped = HashMap.empty<string, Task[]>();
  for (const task of tasks) {
    if (task.kind !== "transcription" || task.parentId == null || task.parentId.length === 0) {
      continue;
    }
    const rows = O.getOrUndefined(HashMap.get(grouped, task.parentId));
    if (rows !== undefined) {
      rows.push(task);
    } else {
      grouped = HashMap.set(grouped, task.parentId, [task]);
    }
  }
  let childrenByParent = HashMap.empty<string, TranscriptQueueChildren>();
  for (const [parentId, rows] of grouped) {
    rows.sort((left, right) => right.createdAt - left.createdAt);
    childrenByParent = HashMap.set(childrenByParent, parentId, {
      active: pickActiveTranscription(rows),
      children: rows,
    });
  }
  return { childrenByParent, tasks };
};
