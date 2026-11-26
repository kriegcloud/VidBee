import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import { carry } from "./MediaFiles.driver.js";
import { SourceFiles } from "./SourceFiles.service.js";
import { VideoLibrary } from "./VideoLibrary.service.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { Path } from "effect/Path";
import type { MainFailure } from "./MainFailure.errors.js";
import type { VideoSkillDocument } from "./VideoLibrary.service.js";

/**
 * Borrowed queue operations used while grouping an owned video.
 * @category ports
 * @since 0.0.0
 */
export interface VideoSynchronizationQueue {
  readonly get: (id: string) => Task | undefined;
  readonly relocate: (from: string, to: string) => Effect.Effect<void, MainFailure>;
}

/**
 * Synchronous settings, filesystem and SQL observations. The database supplier
 * is acquired only after ownership checks, preserving the original guard order.
 * @category ports
 * @since 0.0.0
 */
export interface VideoSynchronizationHost {
  readonly database: () => {
    readonly running: (id: string) => unknown;
    readonly relocateTranscript: (from: string, to: string) => void;
  };
  /** Successful group await continuation supplied by the application boundary. */
  readonly grouped: Effect.Effect<void>;
  /** Rejected group await continuation retained by the Promise facade. */
  readonly groupRejected?: Effect.Effect<void>;
  readonly paths: Path;
  readonly queue: () => VideoSynchronizationQueue | undefined;
  readonly realpath: (file: string) => string;
  readonly root: () => unknown;
  readonly saved: (downloadId: string, skill: string, file: string) => void;
}

/**
 * Groups completed owned videos after the active-agent guard. Queue references
 * move before transcript references; transcript failure reverses the queue move,
 * and a failed reverse move takes precedence. Documents publish serially after
 * grouping succeeds. This operation owns no queue, connection or runtime.
 *
 * **Example** (Bind the synchronization host)
 *
 * ```ts
 * import { makeVideoSynchronization } from "./VideoLibrarySynchronization.program.js"
 * import type { VideoSynchronizationHost } from "./VideoLibrarySynchronization.program.js"
 * export const bind = (host: VideoSynchronizationHost) => makeVideoSynchronization(host)
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeVideoSynchronization = Effect.fn("VideoLibrary.makeSynchronization")(function* (
  host: VideoSynchronizationHost
) {
  const sources = yield* SourceFiles;
  const library = yield* VideoLibrary;
  const observe = <A>(operation: string, read: () => A) =>
    Effect.try({ try: read, catch: (original) => carry(operation, original) });
  return Effect.fn("VideoLibrary.synchronize")(function* (
    downloadId: string,
    documents: ReadonlyArray<VideoSkillDocument>
  ) {
    const queue = yield* observe("library.queue", host.queue);
    const task = yield* observe("library.task", () => queue?.get(downloadId));
    if (queue === undefined || task === undefined) return;
    if (task.kind !== "video" || task.status !== "completed") return;
    const source = yield* sources.resolve(task);
    if (source === null || Str.isEmpty(source)) return;
    const root = yield* observe("library.root", host.root);
    if (!P.isString(root) || Str.isEmpty(root)) return;
    const relative = yield* observe("library.ownership", () =>
      host.paths.relative(host.realpath(root), host.realpath(source))
    );
    if (Str.isEmpty(relative) || Str.startsWith("..")(relative) || host.paths.isAbsolute(relative)) return;
    const database = yield* observe("library.database", host.database);
    const running = yield* observe("library.running", () => database.running(downloadId));
    const hasRunning = Boolean(running);
    if (hasRunning) return;
    const media = yield* library
      .groupVideo(
        source,
        Effect.fn("VideoLibrary.relocateReferences")(function* (from, to) {
          yield* queue.relocate(from, to);
          yield* observe("library.relocateTranscript", () => database.relocateTranscript(from, to)).pipe(
            Effect.tapError(() => queue.relocate(to, from))
          );
        })
      )
      .pipe(Effect.tapError(() => host.groupRejected ?? Effect.void));
    // The historical group operation is awaited even when its grouped-file
    // branch performs no asynchronous I/O. Publish only after that boundary.
    yield* host.grouped;
    for (const document of documents) {
      const file = yield* library.writeSkillDocument(media, document);
      if (file !== null && !Str.isEmpty(file)) {
        yield* observe("library.saved", () => host.saved(downloadId, document.skill, file));
      }
    }
  });
});
