import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Str from "effect/String";
import { carry } from "./MediaFiles.driver.js";
import { makeVideoChains } from "./VideoLibraryChains.program.js";
import { makeVideoResults } from "./VideoLibraryResults.program.js";
import { makeVideoSynchronization } from "./VideoLibrarySynchronization.program.js";
import type { TaskQueueEvent } from "@vidbee/task-queue/Events.model";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { MainFailure } from "./MainFailure.errors.js";
import type { VideoChainHost } from "./VideoLibraryChains.program.js";
import type {
  VideoAgentResultInput,
  VideoLegacyResultRow,
  VideoPromptResultInput,
} from "./VideoLibraryResults.model.js";
import type { VideoResultsHost } from "./VideoLibraryResults.program.js";
import type { VideoSynchronizationHost } from "./VideoLibrarySynchronization.program.js";

/**
 * Existing chat-store reads, borrowed once after its dynamic module acquisition.
 * @category ports
 * @since 0.0.0
 */
export interface VideoBackfillStore {
  readonly get: (id: string, options: { readonly sessionEntries: false }) => VideoAgentResultInput | null | undefined;
  readonly listVideoThreads: (downloadId: string) => ReadonlyArray<{ readonly id: string }>;
}

/**
 * Borrowed queue and callback installation. Composition starts callback effects
 * in the application owner, preserving synchronous event lookup failures before
 * the detached backfill catch and keeping caller departures independent.
 * @category ports
 * @since 0.0.0
 */
export interface VideoBackfillQueue {
  readonly get: (id: string) => Task | undefined;
  readonly list: (query: { readonly limit: number }) => { readonly tasks: ReadonlyArray<Task> };
  readonly subscribe: (listener: (event: TaskQueueEvent) => Effect.Effect<void, MainFailure>) => void;
}

/**
 * Startup acquisition, one shared chain owner and result publication operations.
 * Each action runs inside the same chains used by live result callers.
 * @category ports
 * @since 0.0.0
 */
export interface VideoBackfillHost {
  readonly agent: (thread: VideoAgentResultInput) => Effect.Effect<void, MainFailure>;
  /** Await of each startup backfill, including rejection propagation. */
  readonly backfilled?: Effect.Effect<void>;
  readonly database: () => { readonly rows: (id: string) => ReadonlyArray<VideoLegacyResultRow> };
  readonly prompt: (snapshot: VideoPromptResultInput) => Effect.Effect<void, MainFailure>;
  readonly queue: () => VideoBackfillQueue | undefined;
  /** Rejected async backfill continuation before detached warning delivery. */
  readonly rejected: Effect.Effect<void>;
  readonly schedule: (id: string, action: Effect.Effect<void, MainFailure>) => Effect.Effect<void, MainFailure>;
  readonly store: Effect.Effect<VideoBackfillStore, MainFailure>;
  /** Compatibility installs its synchronous event projection before detaching work. */
  readonly subscribe?: (queue: VideoBackfillQueue, backfill: (id: string) => Effect.Effect<void, MainFailure>) => void;
  readonly synchronize: (id: string) => Effect.Effect<void, MainFailure>;
  readonly warn: (failure: MainFailure) => Effect.Effect<void, MainFailure>;
}

/**
 * Resolves completed queue events before detaching backfill. Lookup failures
 * remain synchronous at a compatibility event callback boundary.
 *
 * **Example** (Project a completed event)
 *
 * ```ts
 * import { videoBackfillEventId } from "./VideoLibraryBackfill.program.js"
 * export const project = videoBackfillEventId
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const videoBackfillEventId: {
  (queue: Pick<VideoBackfillQueue, "get">, event: TaskQueueEvent): string | undefined;
  (event: TaskQueueEvent): (queue: Pick<VideoBackfillQueue, "get">) => string | undefined;
} = dual(2, (queue: Pick<VideoBackfillQueue, "get">, event: TaskQueueEvent): string | undefined => {
  if (event.type !== "transition" || event.to !== "completed") return undefined;
  const task = queue.get(event.taskId);
  const id = task?.kind === "transcription" ? task.parentId : task?.id;
  const hasId = Boolean(id);
  return id === undefined || id === null || !hasId ? undefined : id;
});

/**
 * Replays stored answers without inference after grouping each completed video.
 * Subscribe before the initial queue snapshot, visit rows and threads serially,
 * and resolve completed transcription events to their parent video. Startup
 * failures escape; detached backfill failures publish the original warning.
 * Repeated starts retain their original separate subscriptions and snapshots.
 *
 * **Example** (Bind startup backfill)
 *
 * ```ts
 * import { startVideoBackfill } from "./VideoLibraryBackfill.program.js"
 * import type { VideoBackfillHost } from "./VideoLibraryBackfill.program.js"
 * export const start = (host: VideoBackfillHost) => startVideoBackfill(host)
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const startVideoBackfill = Effect.fnUntraced(function* (host: VideoBackfillHost) {
  const queue = yield* observeBackfill(host.queue);
  if (queue === undefined) return;
  const store = yield* host.store;
  const selected = yield* prepareVideoBackfill(host, queue, store);
  const tasks = yield* observeBackfill(selected.tasks);
  for (const task of tasks) {
    if (task.kind === "video" && task.status === "completed")
      yield* selected.backfill(task.id).pipe(Effect.onExit(() => host.backfilled ?? Effect.void));
  }
});

const observeBackfill = <A>(read: () => A) =>
  Effect.try({ try: read, catch: (original) => carry("library.backfill", original) });

/**
 * Shared post-store startup slices. Subscription precedes the initial snapshot.
 *
 * **Example** (Borrow the preparation program)
 * ```ts
 * import { prepareVideoBackfill } from "./VideoLibraryBackfill.program.js"
 * void prepareVideoBackfill
 * ```
 * @category programs
 * @since 0.0.0
 */
export const prepareVideoBackfill = Effect.fnUntraced(function* (
  host: VideoBackfillHost,
  queue: VideoBackfillQueue,
  store: VideoBackfillStore
) {
  const observe = observeBackfill;
  const database = yield* observe(host.database);
  const backfill = Effect.fnUntraced(function* (downloadId: string) {
    yield* host.schedule(downloadId, host.synchronize(downloadId));
    const rows = yield* observe(() => database.rows(downloadId));
    for (const row of rows) {
      yield* host.prompt({
        downloadId,
        promptId: row.prompt_id,
        text: row.text,
        status: "completed",
        updatedAt: row.updated_at,
      });
    }
    const headers = yield* observe(() => store.listVideoThreads(downloadId));
    for (const header of headers) {
      const thread = yield* observe(() => store.get(header.id, { sessionEntries: false }));
      if (thread !== undefined && thread !== null) yield* host.agent(thread);
    }
  });
  const event = Effect.fn("VideoLibrary.backfillEvent")(function* (event: TaskQueueEvent) {
    const id = yield* observe(() => videoBackfillEventId(queue, event));
    if (id === undefined) return;
    yield* backfill(id).pipe(Effect.catch((failure) => host.rejected.pipe(Effect.andThen(host.warn(failure)))));
  });
  yield* observe(() => (host.subscribe === undefined ? queue.subscribe(event) : host.subscribe(queue, backfill)));
  return {
    backfill,
    tasks: () => queue.list({ limit: Number.MAX_SAFE_INTEGER }).tasks,
  };
});

/**
 * Primitive suppliers for the shared library application owner. Queue and
 * database reads remain lazy; constructing the owner acquires neither resource.
 * @category ports
 * @since 0.0.0
 */
export interface VideoLibraryHost {
  readonly backfill: Omit<VideoBackfillHost, "agent" | "prompt" | "schedule" | "synchronize">;
  readonly chains: VideoChainHost;
  readonly results: Omit<VideoResultsHost, "synchronize">;
  readonly synchronization: VideoSynchronizationHost;
}

/**
 * Composes synchronization, result publication and backfill over one scoped
 * per-download chain registry. Startup and live callers use the same save
 * operations; ignored chat and incomplete prompt results never enter a chain.
 * Repeated startup keeps the existing subscription policy without allocating a
 * second registry. The application scope owns admitted work independently of
 * each waiting caller.
 *
 * **Example** (Acquire a shared library owner)
 *
 * ```ts
 * import { makeVideoLibraryHost } from "./VideoLibraryBackfill.program.js"
 * import type { VideoLibraryHost } from "./VideoLibraryBackfill.program.js"
 * export const bind = (host: VideoLibraryHost) => makeVideoLibraryHost(host)
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeVideoLibraryHost = Effect.fn("VideoLibrary.makeHost")(function* (host: VideoLibraryHost) {
  const synchronize = yield* makeVideoSynchronization(host.synchronization);
  const schedule = yield* makeVideoChains(host.chains);
  const results = makeVideoResults({ ...host.results, synchronize });
  const agent = Effect.fnUntraced(function* (thread: VideoAgentResultInput) {
    if (thread.promptId === "chat") return;
    yield* schedule(thread.downloadId, results.agent(thread));
  });
  const prompt = Effect.fnUntraced(function* (snapshot: VideoPromptResultInput) {
    if (snapshot.status !== "completed" || Str.isEmpty(Str.trim(snapshot.text))) return;
    yield* schedule(snapshot.downloadId, results.prompt(snapshot));
  });
  return {
    agent,
    prompt,
    synchronize,
    start: startVideoBackfill({
      ...host.backfill,
      agent,
      prompt,
      schedule,
      synchronize: (id) => synchronize(id, []),
    }),
  };
});
