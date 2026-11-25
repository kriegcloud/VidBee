import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DownloadHistoryItem, DownloadItem, DownloadProgress } from "../../shared/Downloads.model.js";
import { carry } from "./MediaFiles.driver.js";
import type * as Types from "effect/Types";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Path and social-manifest observations supplied by the existing process owner.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface ProjectionHost {
  readonly basename: (path: string) => string;
  readonly social: (task: Task) => Effect.Effect<string | null, MainFailure>;
}

import { cookieSourcesFromArgs } from "@vidbee/downloader-core/yt-dlp-args";
import { projectTaskToLegacy } from "@vidbee/task-queue";
import type { Task, TaskCreationMetadata } from "@vidbee/task-queue";

interface RendererTaskOptions {
  agentConversation?: TaskCreationMetadata["agentConversation"];
  origin: TaskCreationMetadata["origin"];
  selectedFormat?: unknown;
  ytDlpCommand?: string | undefined;
}

/** Ignore incomplete legacy provenance instead of navigating to a guessed conversation. */
function readAgentConversation(value: unknown): TaskCreationMetadata["agentConversation"] {
  if (!P.isObjectOrArray(value)) {
    return undefined;
  }
  const record = {
    downloadId: P.hasProperty(value, "downloadId") ? value.downloadId : undefined,
    threadId: P.hasProperty(value, "threadId") ? value.threadId : undefined,
    promptId: P.hasProperty(value, "promptId") ? value.promptId : undefined,
  };
  if (
    !P.isString(record.downloadId) ||
    record.downloadId.length === 0 ||
    !P.isString(record.threadId) ||
    record.threadId.length === 0 ||
    !P.isString(record.promptId) ||
    record.promptId.length === 0
  )
    return undefined;
  return {
    downloadId: record.downloadId,
    threadId: record.threadId,
    promptId: record.promptId,
  };
}

/** Project creation provenance without exposing executor options.  *
 * **Example** (Read the readTaskCreation operation)
 *
 * ```ts
 * import { readTaskCreation } from "./DownloadProjection.program.js"
 * void readTaskCreation
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export function readTaskCreation(task: Readonly<Task>): TaskCreationMetadata {
  const opts = task.input.options ?? {};
  const hasSubscription = Boolean(task.input.subscriptionId);
  return {
    origin:
      opts.origin === "agent"
        ? "agent"
        : opts.origin === "manual"
          ? "manual"
          : opts.origin === "subscription" || hasSubscription
            ? "subscription"
            : "manual",
    agentConversation: opts.origin === "agent" ? readAgentConversation(opts.agentConversation) : undefined,
  };
}

/** Read persisted creation metadata independently of the task's current lifecycle state. */
const readRendererOptions = (task: Readonly<Task>): RendererTaskOptions => {
  const opts = task.input.options ?? {};
  return {
    ...readTaskCreation(task),
    selectedFormat: opts.selectedFormat,
    ytDlpCommand: typeof opts.ytDlpCommand === "string" ? opts.ytDlpCommand : undefined,
  };
};

/** Describe saved admission settings only when execution provenance is missing. */
const readConfiguredCookieSources = Effect.fn("DownloadProjection.configuredCookies")(
  function* (task: Task) {
    const hasRawArgs = Boolean(task.input.rawArgs?.length);
    if (task.output?.cookieSources !== undefined || hasRawArgs) {
      return undefined;
    }
    const value = task.input.options?.settings;
    if (!P.isObjectOrArray(value)) {
      return undefined;
    }
    const settings = {
      browserForCookies: P.hasProperty(value, "browserForCookies") ? value.browserForCookies : undefined,
      cookiesPath: P.hasProperty(value, "cookiesPath") ? value.cookiesPath : undefined,
      configPath: P.hasProperty(value, "configPath") ? value.configPath : undefined,
      cookieSource: P.hasProperty(value, "cookieSource") ? value.cookieSource : undefined,
    };
    const args = ["--ignore-config"];
    const hasBrowser = Boolean(settings.browserForCookies);
    const hasFile = Boolean(settings.cookiesPath);
    const hasConfig = Boolean(settings.configPath);
    if (hasBrowser && settings.browserForCookies !== "none") {
      const decoded = yield* S.decodeUnknownEffect(S.String)(settings.browserForCookies);
      args.push("--cookies-from-browser", decoded);
    }
    if (hasFile) {
      const decoded = yield* S.decodeUnknownEffect(S.String)(settings.cookiesPath);
      args.push("--cookies", decoded);
    }
    if (hasConfig) {
      const decoded = yield* S.decodeUnknownEffect(S.String)(settings.configPath);
      args.push("--config-location", decoded);
    }
    const sources: unknown[] = cookieSourcesFromArgs(args, {});
    const hasSource = Boolean(settings.cookieSource);
    if (hasFile && hasSource) {
      const index = hasBrowser && settings.browserForCookies !== "none" ? 1 : 0;
      const source = settings.cookieSource;
      sources[index] =
        P.isObjectOrArray(source) || P.isFunction(source)
          ? { ...source }
          : P.isString(source)
            ? { ...Str.split(source, "") }
            : {};
    }
    return sources;
  },
  Effect.mapError((error) => carry("projection.settings", error))
);

/**
 * Expose the task's own media path. Social runs recorded before per-asset
 * reporting only kept the shared manifest, so look their post up in it.
 */
const applyMediaFilePath = Effect.fn("DownloadProjection.mediaPath")(function* (
  item: { filePath?: unknown; savedFileName?: unknown },
  task: Task,
  projected: string | undefined,
  host: ProjectionHost
) {
  const filePath = projected ?? (yield* host.social(task));
  const hasPath = Boolean(filePath);
  if (filePath === null || filePath === undefined || !hasPath) return;
  item.filePath = filePath;
  if (item.savedFileName === null || item.savedFileName === undefined) {
    item.savedFileName = yield* Effect.try({
      try: () => host.basename(filePath),
      catch: (error) => carry("projection.basename", error),
    });
  }
});

const buildProgress = (proj: ReturnType<typeof projectTaskToLegacy>): DownloadProgress | undefined => {
  if (proj.progress === undefined) {
    return undefined;
  }
  return DownloadProgress.make({
    percent: proj.progress.percent,
    indeterminate: proj.progress.indeterminate,
    currentSpeed: proj.progress.currentSpeed,
    eta: proj.progress.eta,
    downloaded: proj.progress.downloaded,
    total: proj.progress.total,
  });
};

/**
 * Project a Task into the renderer's `DownloadItem` shape (active queue
 * snapshot). Use this for `download:queued` / `download:updated` IPC
 * payloads and for `getActiveDownloads()` returns.
 *
 * **Example** (Read the projectActive operation)
 *
 * ```ts
 * import { projectActive } from "./DownloadProjection.program.js"
 * void projectActive
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const projectActive = Effect.fn("DownloadProjection.active")(function* (task: Task, host: ProjectionHost) {
  const proj = yield* Effect.try({
    try: () => projectTaskToLegacy(task),
    catch: (error) => carry("projection.task", error),
  });
  const renderer = yield* Effect.try({
    try: () => readRendererOptions(task),
    catch: (error) => carry("projection.options", error),
  });
  const item: Types.Mutable<(typeof DownloadItem)["~type.make.in"]> = {
    collectionSummary: proj.collectionSummary,
    sourceMediaKind: proj.sourceMediaKind,
    configuredCookieSources: yield* readConfiguredCookieSources(task),
    id: proj.id,
    url: proj.url,
    title: proj.title ?? proj.url,
    type: proj.type,
    status: proj.status,
    createdAt: proj.createdAt,
  };
  if (proj.thumbnail !== undefined) {
    item.thumbnail = proj.thumbnail;
  }
  if (proj.startedAt !== undefined) {
    item.startedAt = proj.startedAt;
  }
  if (proj.completedAt !== undefined) {
    item.completedAt = proj.completedAt;
  }
  if (proj.duration !== undefined) {
    item.duration = proj.duration;
  }
  if (proj.fileSize !== undefined) {
    item.fileSize = proj.fileSize;
  }
  if (proj.savedFileName !== undefined) {
    item.savedFileName = proj.savedFileName;
  }
  yield* applyMediaFilePath(item, task, proj.filePath, host);
  if (proj.resolvedFormatId !== undefined) {
    item.resolvedFormatId = proj.resolvedFormatId;
  }
  if (proj.subtitleStatus !== undefined) {
    item.subtitleStatus = proj.subtitleStatus;
  }
  if (proj.subtitleLanguages !== undefined) {
    item.subtitleLanguages = proj.subtitleLanguages;
  }
  if (proj.cookieSources !== undefined) {
    item.cookieSources = proj.cookieSources;
  }
  if (proj.speed !== undefined) {
    item.speed = proj.speed;
  }
  if (proj.description !== undefined) {
    item.description = proj.description;
  }
  if (proj.channel !== undefined) {
    item.channel = proj.channel;
  }
  if (proj.uploader !== undefined) {
    item.uploader = proj.uploader;
  }
  if (proj.viewCount !== undefined) {
    item.viewCount = proj.viewCount;
  }
  if (proj.tags !== undefined) {
    item.tags = proj.tags;
  }
  if (proj.playlistId !== undefined) {
    item.playlistId = proj.playlistId;
  }
  if (proj.playlistTitle !== undefined) {
    item.playlistTitle = proj.playlistTitle;
  }
  if (proj.playlistIndex !== undefined) {
    item.playlistIndex = proj.playlistIndex;
  }
  if (proj.playlistSize !== undefined) {
    item.playlistSize = proj.playlistSize;
  }
  if (proj.mediaKind !== undefined) {
    item.mediaKind = proj.mediaKind;
  }
  if (proj.batchId !== undefined) {
    item.batchId = proj.batchId;
  }
  if (proj.batchKind !== undefined) {
    item.batchKind = proj.batchKind;
  }
  if (proj.batchTitle !== undefined) {
    item.batchTitle = proj.batchTitle;
  }
  if (proj.batchCategory !== undefined) {
    item.batchCategory = proj.batchCategory;
  }
  if (proj.batchOrder !== undefined) {
    item.batchOrder = proj.batchOrder;
  }
  if (proj.batchSourceCount !== undefined) {
    item.batchSourceCount = proj.batchSourceCount;
  }
  if (proj.batchAssetCount !== undefined) {
    item.batchAssetCount = proj.batchAssetCount;
  }
  if (proj.outputDirectory !== undefined) {
    item.outputDirectory = proj.outputDirectory;
  }
  if (proj.fileCount !== undefined) {
    item.fileCount = proj.fileCount;
  }
  if (proj.downloadedCount !== undefined) {
    item.downloadedCount = proj.downloadedCount;
  }
  if (proj.skippedCount !== undefined) {
    item.skippedCount = proj.skippedCount;
  }
  if (proj.failedCount !== undefined) {
    item.failedCount = proj.failedCount;
  }
  if (proj.totalSize !== undefined) {
    item.totalSize = proj.totalSize;
  }
  if (proj.error !== undefined) {
    item.error = proj.error;
  }
  if (renderer.origin !== undefined) {
    item.origin = renderer.origin;
  }
  item.agentConversation = renderer.agentConversation;
  item.parentId = task.parentId ?? undefined;
  item.taskKind = task.kind;
  if (task.input.subscriptionId !== undefined) {
    item.subscriptionId = task.input.subscriptionId;
  }
  if (renderer.selectedFormat !== undefined) {
    item.selectedFormat = renderer.selectedFormat;
  }
  if (renderer.ytDlpCommand !== undefined) {
    item.ytDlpCommand = renderer.ytDlpCommand;
  }
  const progress = buildProgress(proj);
  if (progress !== undefined) {
    item.progress = progress;
  }
  // NEX-131 §10.A.5 passthrough: surface the kernel-side state markers so
  // the renderer can show paused / retry-scheduled rows distinctly even
  // though the legacy `status` enum collapses both into 'pending'.
  item.internalStatus = task.status;
  if (task.statusReason !== null && task.statusReason !== undefined) {
    item.statusReason = task.statusReason;
  }
  if (task.status === "paused" || task.status === "retry-scheduled") {
    item.subStatus = task.status;
  }
  if (task.nextRetryAt !== null && task.nextRetryAt !== undefined) {
    item.nextRetryAt = task.nextRetryAt;
  }
  item.attempt = task.attempt;
  item.maxAttempts = task.maxAttempts;
  const hasErrorCategory = Boolean(task.lastError?.category);
  if (task.lastError !== null && hasErrorCategory) {
    item.errorCategory = task.lastError.category;
  }
  if (S.is(DownloadItem)(item)) return item;
  return yield* S.decodeUnknownEffect(DownloadItem)(item).pipe(
    Effect.mapError((error) => carry("projection.active", error))
  );
});

/**
 * Project a terminal Task into the renderer's `DownloadHistoryItem` shape.
 * Returns null for non-terminal tasks (those should not surface in history).
 *
 * **Example** (Read the projectHistory operation)
 *
 * ```ts
 * import { projectHistory } from "./DownloadProjection.program.js"
 * void projectHistory
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const projectHistory = Effect.fn("DownloadProjection.history")(function* (task: Task, host: ProjectionHost) {
  const proj = yield* Effect.try({
    try: () => projectTaskToLegacy(task),
    catch: (error) => carry("projection.task", error),
  });
  if (proj.status !== "completed" && proj.status !== "error" && proj.status !== "cancelled") {
    return null;
  }
  const renderer = yield* Effect.try({
    try: () => readRendererOptions(task),
    catch: (error) => carry("projection.options", error),
  });
  const item: Types.Mutable<(typeof DownloadHistoryItem)["~type.make.in"]> = {
    collectionSummary: proj.collectionSummary,
    sourceMediaKind: proj.sourceMediaKind,
    configuredCookieSources: yield* readConfiguredCookieSources(task),
    id: proj.id,
    url: proj.url,
    title: proj.title ?? proj.url,
    type: proj.type,
    status: proj.status,
    createdAt: proj.createdAt,
    startedAt: proj.startedAt,
    downloadedAt: proj.startedAt ?? proj.createdAt,
  };
  if (proj.thumbnail !== undefined) {
    item.thumbnail = proj.thumbnail;
  }
  if (proj.completedAt !== undefined) {
    item.completedAt = proj.completedAt;
  }
  if (proj.duration !== undefined) {
    item.duration = proj.duration;
  }
  if (proj.fileSize !== undefined) {
    item.fileSize = proj.fileSize;
  }
  if (proj.downloadPath !== undefined) {
    item.downloadPath = proj.downloadPath;
  }
  if (proj.savedFileName !== undefined) {
    item.savedFileName = proj.savedFileName;
  }
  yield* applyMediaFilePath(item, task, proj.filePath, host);
  if (proj.resolvedFormatId !== undefined) {
    item.resolvedFormatId = proj.resolvedFormatId;
  }
  if (proj.subtitleStatus !== undefined) {
    item.subtitleStatus = proj.subtitleStatus;
  }
  if (proj.subtitleLanguages !== undefined) {
    item.subtitleLanguages = proj.subtitleLanguages;
  }
  if (proj.cookieSources !== undefined) {
    item.cookieSources = proj.cookieSources;
  }
  if (proj.error !== undefined) {
    item.error = proj.error;
  }
  if (proj.description !== undefined) {
    item.description = proj.description;
  }
  if (proj.channel !== undefined) {
    item.channel = proj.channel;
  }
  if (proj.uploader !== undefined) {
    item.uploader = proj.uploader;
  }
  if (proj.viewCount !== undefined) {
    item.viewCount = proj.viewCount;
  }
  if (proj.tags !== undefined) {
    item.tags = proj.tags;
  }
  if (proj.playlistId !== undefined) {
    item.playlistId = proj.playlistId;
  }
  if (proj.playlistTitle !== undefined) {
    item.playlistTitle = proj.playlistTitle;
  }
  if (proj.playlistIndex !== undefined) {
    item.playlistIndex = proj.playlistIndex;
  }
  if (proj.playlistSize !== undefined) {
    item.playlistSize = proj.playlistSize;
  }
  if (proj.mediaKind !== undefined) {
    item.mediaKind = proj.mediaKind;
  }
  if (proj.batchId !== undefined) {
    item.batchId = proj.batchId;
  }
  if (proj.batchKind !== undefined) {
    item.batchKind = proj.batchKind;
  }
  if (proj.batchTitle !== undefined) {
    item.batchTitle = proj.batchTitle;
  }
  if (proj.batchCategory !== undefined) {
    item.batchCategory = proj.batchCategory;
  }
  if (proj.batchOrder !== undefined) {
    item.batchOrder = proj.batchOrder;
  }
  if (proj.batchSourceCount !== undefined) {
    item.batchSourceCount = proj.batchSourceCount;
  }
  if (proj.batchAssetCount !== undefined) {
    item.batchAssetCount = proj.batchAssetCount;
  }
  if (proj.outputDirectory !== undefined) {
    item.outputDirectory = proj.outputDirectory;
  }
  if (proj.fileCount !== undefined) {
    item.fileCount = proj.fileCount;
  }
  if (proj.downloadedCount !== undefined) {
    item.downloadedCount = proj.downloadedCount;
  }
  if (proj.skippedCount !== undefined) {
    item.skippedCount = proj.skippedCount;
  }
  if (proj.failedCount !== undefined) {
    item.failedCount = proj.failedCount;
  }
  if (proj.totalSize !== undefined) {
    item.totalSize = proj.totalSize;
  }
  if (renderer.origin !== undefined) {
    item.origin = renderer.origin;
  }
  item.agentConversation = renderer.agentConversation;
  item.parentId = task.parentId ?? undefined;
  item.taskKind = task.kind;
  if (task.input.subscriptionId !== undefined) {
    item.subscriptionId = task.input.subscriptionId;
  }
  if (renderer.selectedFormat !== undefined) {
    item.selectedFormat = renderer.selectedFormat;
  }
  if (renderer.ytDlpCommand !== undefined) {
    item.ytDlpCommand = renderer.ytDlpCommand;
  }
  if (S.is(DownloadHistoryItem)(item)) return item;
  return yield* S.decodeUnknownEffect(DownloadHistoryItem)(item).pipe(
    Effect.mapError((error) => carry("projection.history", error))
  );
});

/** Projected progress payload used by `download:progress` IPC events.  *
 * **Example** (Read the projectProgress operation)
 *
 * ```ts
 * import { projectProgress } from "./DownloadProjection.program.js"
 * void projectProgress
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const projectProgress = (task: Readonly<Task>): DownloadProgress | undefined =>
  buildProgress(projectTaskToLegacy(task));
