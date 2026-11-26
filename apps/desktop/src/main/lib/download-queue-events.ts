import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import type {
  LogEvent,
  ProgressEvent,
  SnapshotChangedEvent,
  TaskRemovedEvent,
  TransitionEvent,
} from "@vidbee/task-queue/Events.model";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { DownloadItem, DownloadProgress } from "../../shared/types/index.js";

const $I = $DesktopId.create("main/lib/download-queue-events");

/**
 * Task statuses whose next admission should surface as a fresh active row.
 *
 * **Example** (Inspect the surfaced statuses)
 *
 * ```ts
 * import { SurfacedDownloadStatus } from "./download-queue-events.js";
 * SurfacedDownloadStatus.literals[0] === "failed";
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SurfacedDownloadStatus = LiteralKit(["failed", "cancelled"]).pipe(
  $I.annoteSchema("SurfacedDownloadStatus", {
    description: "Statuses that precede a fresh queue row on the next admission.",
  })
);

type PriorStatus = string | null;

/**
 * Fresh adds and manual retries from failed/cancelled should appear as active queue rows. Resume from paused stays on the existing row.
 *
 * **Example** (Surface a new row after failure)
 *
 * ```ts
 * import { shouldSurfaceQueuedDownload } from "./download-queue-events.js";
 * export const surface = shouldSurfaceQueuedDownload("failed");
 * surface === true;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldSurfaceQueuedDownload = (from: PriorStatus): boolean => {
  const status = from;
  return status === null || from === "failed" || from === "cancelled";
};

/**
 * Borrow the existing queue, buffer and EventEmitter observations without allocating state.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadQueueEventsHost {
  readonly appendLog: (previous: string, chunk: string) => string;
  readonly cancelled: (id: string) => void;
  readonly cleanup: (task: Readonly<Task>) => Promise<void>;
  readonly completed: (id: string) => void;
  readonly deleteLog: (id: string) => void;
  readonly failed: (id: string, error: Error) => void;
  readonly getLog: (id: string) => string | undefined;
  readonly getTask: (id: string) => Readonly<Task> | undefined;
  readonly isLibrary: (kind: Task["kind"]) => boolean;
  readonly log: (id: string, chunk: string) => void;
  readonly progress: (id: string, value: DownloadProgress) => void;
  readonly projectProgress: (task: Readonly<Task>) => DownloadProgress | undefined;
  readonly projectTask: (task: Readonly<Task>) => DownloadItem;
  readonly queued: (item: DownloadItem) => void;
  readonly removed: (id: string) => void;
  readonly setLog: (id: string, value: string) => void;
  readonly started: (id: string) => void;
  readonly surfaceQueued: (from: string | null) => boolean;
  readonly updated: (id: string, item: DownloadItem) => void;
}

/**
 * Interpret queue observations on the emitting stack, preserving projection, cleanup and reentry order.
 * The composition shell registers these callbacks on the existing queue and retains its traversal policy.
 *
 * **Example** (Read the synchronous event interpreter)
 *
 * ```ts
 * import { makeDownloadQueueHandlers } from "./download-queue-events.js";
 * void makeDownloadQueueHandlers;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const makeDownloadQueueHandlers = (host: DownloadQueueEventsHost) => ({
  removed: (event: TaskRemovedEvent): void => {
    host.deleteLog(event.taskId);
    host.removed(event.taskId);
  },
  snapshot: (event: SnapshotChangedEvent): void => {
    if (!host.isLibrary(event.task.kind)) return;
    const item = host.projectTask(event.task);
    host.updated(item.id, item);
  },
  transition: (event: TransitionEvent): void => {
    const task = host.getTask(event.taskId);
    const hasTask = Boolean(task);
    if (task === undefined || !hasTask || !host.isLibrary(task.kind)) return;
    const item = host.projectTask(task);
    if (event.to === "queued") {
      if (host.surfaceQueued(event.from)) {
        host.deleteLog(event.taskId);
        host.queued(item);
      }
    } else if (event.to === "running") {
      host.started(event.taskId);
    } else if (event.to === "completed") {
      host.deleteLog(event.taskId);
      host.completed(event.taskId);
    } else if (event.to === "failed") {
      host.deleteLog(event.taskId);
      const message = task.lastError?.rawMessage ?? "Download failed";
      host.failed(event.taskId, new Error(message));
    } else if (event.to === "cancelled") {
      host.deleteLog(event.taskId);
      void host.cleanup(task);
      host.cancelled(event.taskId);
    }
  },
  progress: (event: ProgressEvent): void => {
    const task = host.getTask(event.taskId);
    const hasTask = Boolean(task);
    if (task === undefined || !hasTask) return;
    const progress = host.projectProgress(task);
    const hasProgress = Boolean(progress);
    if (progress !== undefined && hasProgress) host.progress(event.taskId, progress);
  },
  log: (event: LogEvent): void => {
    const chunk = `${event.line}\n`;
    const buffer = host.appendLog(host.getLog(event.taskId) ?? "", chunk);
    host.setLog(event.taskId, buffer);
    host.log(event.taskId, chunk);
  },
});
