import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as P from "effect/Predicate";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { carry, tryHost } from "./MediaFiles.driver.js";
import type { resolveDownloadTaskKind } from "@vidbee/downloader-core";
import type { DownloadRuntimeSettings } from "@vidbee/downloader-core/Download.model";
import type { resolveSocialSource, SocialMediaOptions } from "@vidbee/downloader-core/social-media";
import type { Task, TaskStatus } from "@vidbee/task-queue/Task.model";
import type { AppSettings, DownloadOptions } from "../../shared/types/index.js";
import type { MainFailure } from "./MainFailure.errors.js";
import type { applyAutoVideoDownloadPath } from "./path-resolver.js";

const startHostBody = (operation: string, run: () => Promise<void>, onError: (error: unknown) => void) =>
  Effect.try({
    try: () => {
      void run().catch(onError);
    },
    catch: (original) => carry(operation, original),
  });

/**
 * Start one host action synchronously and observe its eventual rejection without awaiting it.
 * A synchronous throw still fails the caller; the rejection callback runs on the host Promise turn.
 *
 * **Example** (Create a detached primitive action)
 *
 * ```ts
 * import { startHost } from "./DownloadsControl.driver.js";
 * const action = startHost("pause", () => Promise.resolve(), () => {});
 * void action;
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const startHost: {
  (
    run: () => Promise<void>,
    onError: (error: unknown) => void
  ): (operation: string) => Effect.Effect<void, MainFailure>;
  (operation: string, run: () => Promise<void>, onError: (error: unknown) => void): Effect.Effect<void, MainFailure>;
} = Object.defineProperty(dual(3, startHostBody), "name", { value: "startHost" });

/**
 * Preserve the Promise continuation between each legacy cancel-all acknowledgement.
 *
 * **Example** (Resume on the next host microtask)
 *
 * ```ts
 * import { controlTurn } from "./DownloadsControl.driver.js";
 * const continuation = controlTurn;
 * void continuation;
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const controlTurn: Effect.Effect<void> = Effect.callback((resume) => {
  queueMicrotask(() => resume(Effect.void));
});

/**
 * Existing cancellation file owner and queue primitives borrowed by cleanup.
 *
 * @category models
 * @since 0.0.0
 */
export interface CancelledPartsHost {
  readonly deleteParts: (directory: string, basenames: ReadonlyArray<string>) => Promise<unknown>;
  readonly getTaskLog: (id: string) => Promise<string | null>;
  readonly targets: (input: {
    readonly downloadDir: string;
    readonly filePath: string | null | undefined;
    readonly log: string | null;
    readonly outputTemplate: string | null;
  }) => ReadonlyArray<{ readonly directory: string; readonly basenames: ReadonlyArray<string> }>;
  readonly warn: (message: string, original: unknown) => void;
}

/**
 * Remove partials serially after cancellation, with the historical subtitle guard
 * and one warning boundary around log lookup, target planning and deletion.
 *
 * **Example** (Read the cancellation cleanup program)
 *
 * ```ts
 * import { removeCancelledPartialFiles } from "./DownloadsControl.driver.js";
 * void removeCancelledPartialFiles;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const removeCancelledPartialFiles = Effect.fn("Downloads.removeCancelledPartialFiles")(function* (
  task: Readonly<Task>,
  host: CancelledPartsHost
) {
  const operation = "Downloads.removeCancelledPartialFiles";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => carry(operation, original) });
  const subtitles = yield* sync(() => task.kind === "subtitles");
  if (subtitles) return;
  const cleanup = Effect.fn("Downloads.cleanupParts")(function* () {
    const options = yield* sync(() => task.input.options ?? {});
    const configured = yield* sync(() => {
      let directory = "";
      if (typeof options.customDownloadPath === "string") directory = options.customDownloadPath;
      else if (typeof options.downloadPath === "string") directory = options.downloadPath;
      return Str.trim(directory);
    });
    const log = yield* tryHost(operation, () => host.getTaskLog(task.id));
    const targets = yield* sync(() =>
      host.targets({
        downloadDir: configured,
        filePath: task.output?.filePath,
        log,
        outputTemplate: typeof options.customFilenameTemplate === "string" ? options.customFilenameTemplate : null,
      })
    );
    for (const target of targets) {
      yield* tryHost(operation, () => host.deleteParts(target.directory, target.basenames));
    }
  });
  yield* cleanup().pipe(
    Effect.catch((failure) =>
      sync(() => host.warn("download-facade: failed to remove cancelled partial files", failure.original))
    )
  );
});

/**
 * Primitive settings and codec capabilities for the existing task-input boundary.
 *
 * @category models
 * @since 0.0.0
 */
export interface TaskInputHost {
  readonly parseSocialOptions: (value: unknown) => SocialMediaOptions;
  readonly readSettings: () => AppSettings;
  readonly resolveKind: typeof resolveDownloadTaskKind;
  readonly resolveSource: typeof resolveSocialSource;
  readonly runtimeSettings: (settings: AppSettings) => DownloadRuntimeSettings;
}

const trimOptional = (value: string | null | undefined): string | undefined =>
  value == null ? undefined : Str.trim(value);

const buildDownloadTaskInputBody = (id: string, options: DownloadOptions, host: TaskInputHost) => {
  const settings = host.readSettings();
  const downloadPath = trimOptional(options.customDownloadPath) || settings.downloadPath || "";
  return {
    url: options.url,
    kind: P.isTruthy(options.singleVideo) ? options.type : host.resolveKind(options.url, options.type),
    subscriptionId: options.subscriptionId,
    title: options.title,
    thumbnail: options.thumbnail,
    options: {
      type: options.type,
      singleVideo: options.singleVideo,
      socialMedia: P.isTruthy(host.resolveSource(options.url))
        ? host.parseSocialOptions(options.socialMedia ?? {})
        : undefined,
      sourceMediaKind:
        P.isTruthy(host.resolveSource(options.url)) && !P.isTruthy(options.singleVideo)
          ? options.socialMedia?.media === "images"
            ? "image"
            : options.socialMedia?.media === "videos"
              ? "video"
              : "mixed"
          : undefined,
      format: options.format,
      audioFormat: options.audioFormat,
      audioFormatIds: options.audioFormatIds,
      startTime: options.startTime,
      endTime: options.endTime,
      customDownloadPath: options.customDownloadPath || downloadPath,
      customFilenameTemplate: options.customFilenameTemplate,
      containerFormat: options.containerFormat,
      settings: host.runtimeSettings(settings),
      clientId: id,
      origin: options.origin ?? "manual",
      tags: options.tags,
      downloadPath,
      description: options.description,
      channel: options.channel,
      uploader: options.uploader,
      viewCount: options.viewCount,
      duration: options.duration,
      selectedFormat: options.selectedFormat,
      batchId: options.batchId,
      batchKind: P.isTruthy(options.batchId) ? "social-media" : undefined,
      batchTitle: options.batchTitle,
      batchOrder: options.batchOrder,
    },
  };
};

/**
 * Construct queue input without dropping explicit undefined properties or the
 * original metadata, array and selected-format references.
 *
 * **Example** (Read the shared task-input builder)
 *
 * ```ts
 * import { buildDownloadTaskInput } from "./DownloadsControl.driver.js";
 * void buildDownloadTaskInput;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildDownloadTaskInput: {
  (options: DownloadOptions, host: TaskInputHost): (id: string) => ReturnType<typeof buildDownloadTaskInputBody>;
  (id: string, options: DownloadOptions, host: TaskInputHost): ReturnType<typeof buildDownloadTaskInputBody>;
} = Object.defineProperty(dual(3, buildDownloadTaskInputBody), "name", { value: "buildDownloadTaskInput" });
/**
 * Borrow the existing directory reservation owner and synchronous filesystem.
 * The commit capability stores the successor of the selected index.
 *
 * @category models
 * @since 0.0.0
 */
export interface SequentialFilenameHost {
  readonly commit: (directory: string, selectedIndex: number) => void;
  readonly listNames: (directory: string) => ReadonlyArray<string>;
  readonly readSettings: () => AppSettings;
  readonly reserved: (directory: string) => number | undefined;
}

const reserveDownloadIndexBody = (directory: string, host: SequentialFilenameHost): number => {
  let max = -1;
  try {
    for (const name of host.listNames(directory)) {
      const match = /^(\d+)\./.exec(name);
      if (match === null) continue;
      const index = Number.parseInt(match[1] ?? "", 10);
      if (Number.isFinite(index) && index > max) max = index;
    }
  } catch {
    // The historical directory scan treats missing/unreadable destinations as empty.
  }
  const reserved = host.reserved(directory) ?? 0;
  const next = Math.max(max + 1, reserved);
  host.commit(directory, next);
  return next;
};

/**
 * Select the next filename from both current directory contents and the borrowed
 * reservation owner, treating an unreadable directory as empty.
 *
 * **Example** (Read sequential selection)
 *
 * ```ts
 * import { reserveDownloadIndex } from "./DownloadsControl.driver.js";
 * void reserveDownloadIndex;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const reserveDownloadIndex: {
  (host: SequentialFilenameHost): (directory: string) => ReturnType<typeof reserveDownloadIndexBody>;
  (directory: string, host: SequentialFilenameHost): ReturnType<typeof reserveDownloadIndexBody>;
} = Object.defineProperty(dual(2, reserveDownloadIndexBody), "name", { value: "reserveDownloadIndex" });
const applyDownloadSequentialFilenameBody = (
  options: DownloadOptions,
  host: SequentialFilenameHost
): DownloadOptions => {
  const settings = host.readSettings();
  if (!P.isTruthy(settings.sequentialFilenames) || P.isTruthy(trimOptional(options.customFilenameTemplate)))
    return options;
  const directory = trimOptional(options.customDownloadPath) || settings.downloadPath || "";
  if (directory.length === 0) return options;
  return { ...options, customFilenameTemplate: `${reserveDownloadIndex(directory, host)}.%(ext)s` };
};

/**
 * Preserve identity for explicit templates, disabled numbering and empty paths;
 * otherwise reserve once and attach the sequential output template.
 *
 * **Example** (Read sequential filename preparation)
 *
 * ```ts
 * import { applyDownloadSequentialFilename } from "./DownloadsControl.driver.js";
 * void applyDownloadSequentialFilename;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const applyDownloadSequentialFilename: {
  (host: SequentialFilenameHost): (options: DownloadOptions) => ReturnType<typeof applyDownloadSequentialFilenameBody>;
  (options: DownloadOptions, host: SequentialFilenameHost): ReturnType<typeof applyDownloadSequentialFilenameBody>;
} = Object.defineProperty(dual(2, applyDownloadSequentialFilenameBody), "name", {
  value: "applyDownloadSequentialFilename",
});

/**
 * Existing metadata owner and synchronous providers used by awaited preparation.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadPreparationHost extends TaskInputHost {
  readonly applyPath: typeof applyAutoVideoDownloadPath;
  readonly hydrate: (options: DownloadOptions) => Promise<DownloadOptions>;
  readonly mkdir: (directory: string) => void;
  readonly warn: (message: string, original: unknown) => void;
}

/**
 * Hydrate eligible media, resolve its destination, create that directory and
 * snapshot task input in the original order. Directory failures only warn.
 *
 * **Example** (Read awaited admission preparation)
 *
 * ```ts
 * import { prepareDownloadInput } from "./DownloadsControl.driver.js";
 * void prepareDownloadInput;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const prepareDownloadInput = Effect.fn("Downloads.prepareDownloadInput")(function* (
  id: string,
  options: DownloadOptions,
  host: DownloadPreparationHost,
  adopt: (run: () => DownloadOptions | Promise<DownloadOptions>) => Promise<DownloadOptions>
) {
  const operation = "Downloads.prepareDownloadInput";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => carry(operation, original) });
  // Keep the async-return adoption at this Promise-provider boundary. A fixed
  // number of yields cannot preserve both resolved and held provider timing.
  const hydrated = yield* tryHost(operation, () =>
    adopt(() => (host.resolveKind(options.url, options.type) === options.type ? host.hydrate(options) : options))
  );
  const resolved = yield* sync(() => host.applyPath(hydrated, host.readSettings()));
  yield* sync(() => {
    const directory = resolved.customDownloadPath;
    if (directory === undefined || directory.length === 0) return;
    try {
      host.mkdir(directory);
    } catch (original) {
      host.warn("download-facade: failed to ensure download directory", original);
    }
  });
  return yield* sync(() => buildDownloadTaskInput(id, resolved, host));
});

/**
 * Borrow pending-state identity, queue operations and publication from the
 * existing facade owner. Acquisition callbacks preserve receiver binding.
 *
 * @category models
 * @since 0.0.0
 */
export interface InteractiveDownloadHost extends DownloadPreparationHost, SequentialFilenameHost {
  readonly acquireAdd: () => (
    request: import("@vidbee/task-queue/TaskQueue.model").AddTaskRequest
  ) => Promise<{ readonly id: string }>;
  readonly cancel: (id: string) => Promise<void>;
  readonly cancelled: () => boolean;
  readonly emitError: (id: string, error: Error) => void;
  readonly emitRemoved: (id: string) => void;
  readonly error: (message: string, original: unknown) => void;
  readonly expand: (url: string) => Promise<string>;
  readonly finalize: () => void;
  readonly priority: NonNullable<import("@vidbee/task-queue/TaskQueue.model").AddTaskRequest["priority"]>;
  readonly startQueue: () => Promise<void>;
}

/**
 * Continue an already published and registered optimistic start. Cancellation
 * checks bracket each admitted host await, and identity cleanup always runs.
 *
 * **Example** (Read the interactive continuation)
 *
 * ```ts
 * import { continueInteractiveDownload } from "./DownloadsControl.driver.js";
 * void continueInteractiveDownload;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const continueInteractiveDownload = Effect.fn("Downloads.continueInteractiveDownload")(function* (
  id: string,
  options: DownloadOptions,
  host: InteractiveDownloadHost,
  adopt: (run: () => DownloadOptions | Promise<DownloadOptions>) => Promise<DownloadOptions>
) {
  const operation = "Downloads.continueInteractiveDownload";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => carry(operation, original) });
  const work = Effect.fn("Downloads.admitInteractiveDownload")(function* () {
    yield* tryHost(operation, () => host.startQueue());
    if (yield* sync(() => host.cancelled())) return;
    const snapshot = yield* sync(() => ({ ...options }));
    const url = yield* tryHost(operation, () => host.expand(options.url));
    const resolvedOptions = { ...snapshot, url };
    if (yield* sync(() => host.cancelled())) return;
    const hydrated = yield* tryHost(operation, () =>
      adopt(() =>
        host.resolveKind(resolvedOptions.url, resolvedOptions.type) === resolvedOptions.type
          ? host.hydrate(resolvedOptions)
          : resolvedOptions
      )
    );
    if (yield* sync(() => host.cancelled())) return;
    const pathResolved = yield* sync(() =>
      P.isTruthy(host.resolveSource(hydrated.url)) && !P.isTruthy(hydrated.singleVideo)
        ? hydrated
        : host.applyPath(hydrated, host.readSettings())
    );
    const finalOptions = yield* sync(() => applyDownloadSequentialFilename(pathResolved, host));
    yield* sync(() => {
      const directory = finalOptions.customDownloadPath;
      if (directory === undefined || directory.length === 0) return;
      try {
        host.mkdir(directory);
      } catch (original) {
        host.warn("download-facade: failed to ensure download directory", original);
      }
    });
    const add = yield* sync(() => host.acquireAdd());
    const result = yield* tryHost(operation, () =>
      add({
        id,
        input: buildDownloadTaskInput(id, finalOptions, host),
        groupKey:
          P.isTruthy(host.resolveSource(finalOptions.url)) && !P.isTruthy(finalOptions.singleVideo)
            ? `social:${host.resolveSource(finalOptions.url)?.platform}`
            : undefined,
        priority: host.priority,
      })
    );
    if (yield* sync(() => result.id !== id)) {
      yield* sync(() => host.emitRemoved(id));
      return;
    }
    if (yield* sync(() => host.cancelled())) yield* tryHost(operation, () => host.cancel(id));
  });
  yield* work().pipe(
    Effect.catch((failure) =>
      sync(() => {
        if (host.cancelled()) return;
        host.error("download-facade: startDownload failed", failure.original);
        host.emitError(id, failure.original instanceof Error ? failure.original : new Error(String(failure.original)));
      })
    ),
    Effect.ensuring(Effect.sync(() => host.finalize()))
  );
});

/**
 * Read only the existing queue and pending owner during synchronous admission.
 *
 * @category models
 * @since 0.0.0
 */
export interface InteractiveAdmissionHost {
  readonly duplicateExists: (input: import("@vidbee/task-queue/Task.model").TaskInput) => boolean;
  readonly pendingExists: (id: string) => boolean;
  readonly pendingIdentities: () => ReadonlyArray<{ readonly identity: string | null }>;
  readonly taskExists: (id: string) => boolean;
}

const canAdmitInteractiveDownloadBody = (
  id: string,
  input: import("@vidbee/task-queue/Task.model").TaskInput,
  identity: string | null,
  host: InteractiveAdmissionHost
): boolean =>
  !(
    host.taskExists(id) ||
    host.duplicateExists(input) ||
    host.pendingExists(id) ||
    (P.isTruthy(identity) && Arr.some(host.pendingIdentities(), (pending) => pending.identity === identity))
  );

/**
 * Reject persisted and pending duplicates in the original short-circuit order,
 * before any optimistic publication or metadata work.
 *
 * **Example** (Read the synchronous admission predicate)
 *
 * ```ts
 * import { canAdmitInteractiveDownload } from "./DownloadsControl.driver.js";
 * void canAdmitInteractiveDownload;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const canAdmitInteractiveDownload: {
  (
    input: import("@vidbee/task-queue/Task.model").TaskInput,
    identity: string | null,
    host: InteractiveAdmissionHost
  ): (id: string) => boolean;
  (
    id: string,
    input: import("@vidbee/task-queue/Task.model").TaskInput,
    identity: string | null,
    host: InteractiveAdmissionHost
  ): boolean;
} = Object.defineProperty(dual(4, canAdmitInteractiveDownloadBody), "name", { value: "canAdmitInteractiveDownload" });

const activeReadStatuses = HashSet.fromIterable<TaskStatus>([
  "queued",
  "running",
  "processing",
  "paused",
  "retry-scheduled",
]);

/**
 * Borrow queue reads, projection and diagnostics from the existing facade owner.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadReadsHost<Item extends { readonly createdAt: number }> {
  readonly applyConcurrency: () => void;
  readonly debug: (message: string, details: { readonly id: string; readonly updates: Partial<Item> }) => void;
  readonly isLibrary: (kind: Task["kind"]) => boolean;
  readonly list: (options: { readonly limit: number; readonly cursor: string | null }) => {
    readonly tasks: ReadonlyArray<Readonly<Task>>;
    readonly nextCursor: string | null;
  };
  readonly project: (task: Readonly<Task>) => Item;
  readonly stats: () => { readonly running: number; readonly queued: number };
}

/**
 * Share synchronous facade reads and settings diagnostics without adding a Promise boundary.
 *
 * **Example** (Read the shared synchronous programs)
 *
 * ```ts
 * import { makeDownloadReads } from "./DownloadsControl.driver.js";
 * void makeDownloadReads;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeDownloadReads = <Item extends { readonly createdAt: number }>(host: DownloadReadsHost<Item>) => ({
  getQueueStatus: (): { active: number; pending: number } => {
    const stats = host.stats();
    return { active: stats.running, pending: stats.queued };
  },
  getActiveDownloads: (): Item[] => {
    const active: Item[] = [];
    let cursor: string | null = null;
    do {
      const page = host.list({ limit: 200, cursor });
      for (const task of page.tasks) {
        if (HashSet.has(activeReadStatuses, task.status) && host.isLibrary(task.kind)) active.push(host.project(task));
      }
      cursor = page.nextCursor;
    } while (cursor);
    return active.sort((a, b) => b.createdAt - a.createdAt);
  },
  updateMaxConcurrent: (max: number): void => {
    if (typeof max !== "number" || max <= 0) return;
    host.applyConcurrency();
  },
  updateDownloadInfo: (id: string, updates: Partial<Item>): void => {
    if (Record.keys(updates).length === 0) return;
    host.debug("download-facade: updateDownloadInfo dropped", { id, updates });
  },
});
