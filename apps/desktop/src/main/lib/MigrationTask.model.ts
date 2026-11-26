import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { Task, TaskOutput, TaskStatus } from "@vidbee/task-queue/Task.model";

const $I = $DesktopId.create("main/lib/MigrationTask.model");
const MediaKind = LiteralKit(["video", "audio"]);
const Origin = LiteralKit(["manual", "subscription"]);
/**
 * Session states consumed by the one-shot startup conversion.
 *
 * **Example** (Read the legacy status domain)
 *
 * ```ts
 * import { MigrationSessionStatus } from "./MigrationTask.model.js"
 * void MigrationSessionStatus
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MigrationSessionStatus = LiteralKit([
  "pending",
  "downloading",
  "processing",
  "completed",
  "error",
  "cancelled",
]).pipe(
  $I.annoteSchema("MigrationSessionStatus", {
    description: "Saved pre-queue lifecycle states interpreted during recovery.",
  })
);

/**
 * Saved pre-queue lifecycle state.
 * @category type-level
 * @since 0.0.0
 */
export type MigrationSessionStatus = typeof MigrationSessionStatus.Type;
/**
 * Legacy session record; optional properties remain absent until conversion.
 *
 * **Example** (Describe a session input)
 *
 * ```ts
 * import { MigrationSession } from "./MigrationTask.model.js"
 * void MigrationSession
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MigrationSession = S.Struct({
  id: S.String,
  options: S.Struct({
    url: S.String,
    type: MediaKind,
    title: S.optional(S.String),
    thumbnail: S.optional(S.String),
    customDownloadPath: S.optional(S.String),
    customFilenameTemplate: S.optional(S.String),
    format: S.optional(S.String),
    audioFormat: S.optional(S.String),
    audioFormatIds: S.String.pipe(S.Array, S.optional),
    startTime: S.optional(S.String),
    endTime: S.optional(S.String),
    containerFormat: S.optional(S.String),
  }),
  item: S.Struct({
    id: S.String,
    url: S.String,
    title: S.optional(S.String),
    thumbnail: S.optional(S.String),
    type: MediaKind,
    status: MigrationSessionStatus,
    progress: S.optional(S.Struct({ percent: S.optional(S.Finite) })),
    error: S.optional(S.String),
    speed: S.optional(S.String),
    duration: S.optional(S.Finite),
    fileSize: S.optional(S.Finite),
    savedFileName: S.optional(S.String),
    createdAt: S.Finite,
    startedAt: S.optional(S.Finite),
    completedAt: S.optional(S.Finite),
    description: S.optional(S.String),
    channel: S.optional(S.String),
    uploader: S.optional(S.String),
    viewCount: S.optional(S.Finite),
    tags: S.String.pipe(S.Array, S.optional),
    origin: S.optional(Origin),
    subscriptionId: S.optional(S.String),
    playlistId: S.optional(S.String),
    playlistTitle: S.optional(S.String),
    playlistIndex: S.optional(S.Finite),
    playlistSize: S.optional(S.Finite),
  }),
}).pipe(
  $I.annoteSchema("MigrationSession", {
    description: "Persisted session fields observed by the startup task converter.",
  })
);
/**
 * Decoded legacy session fields.
 * @category type-level
 * @since 0.0.0
 */
export type MigrationSession = typeof MigrationSession.Type;
/**
 * Legacy SQLite history row, including nullable persisted metadata.
 *
 * **Example** (Describe a history row)
 *
 * ```ts
 * import { MigrationHistoryRow } from "./MigrationTask.model.js"
 * void MigrationHistoryRow
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MigrationHistoryRow = S.Struct({
  id: S.String,
  url: S.String,
  title: S.String,
  type: S.String,
  status: S.String,
  thumbnail: S.NullOr(S.String),
  download_path: S.NullOr(S.String),
  saved_file_name: S.NullOr(S.String),
  error: S.NullOr(S.String),
  // The converter never consumes these persisted columns. Keep their raw
  // observations instead of rejecting a row on unused SQLite values.
  yt_dlp_command: S.Unknown,
  yt_dlp_log: S.Unknown,
  description: S.NullOr(S.String),
  channel: S.NullOr(S.String),
  uploader: S.NullOr(S.String),
  tags: S.NullOr(S.String),
  origin: S.Unknown,
  subscription_id: S.NullOr(S.String),
  selected_format: S.Unknown,
  playlist_id: S.NullOr(S.String),
  playlist_title: S.NullOr(S.String),
  file_size: S.NullOr(S.Finite),
  duration: S.NullOr(S.Finite),
  completed_at: S.NullOr(S.Finite),
  view_count: S.NullOr(S.Finite),
  playlist_index: S.NullOr(S.Finite),
  playlist_size: S.NullOr(S.Finite),
  downloaded_at: S.Finite,
  sort_key: S.Unknown,
}).pipe(
  $I.annoteSchema("MigrationHistoryRow", {
    description: "Unnormalized legacy history columns before task construction.",
  })
);
/**
 * Decoded legacy history columns.
 * @category type-level
 * @since 0.0.0
 */
export type MigrationHistoryRow = typeof MigrationHistoryRow.Type;

/**
 * Preserves the legacy typed SQLite view without normalizing its column values.
 * The historical converter consumes raw columns only after its status guard;
 * this boundary checks the record shape, leaving those observations to it.
 *
 * **Example** (Observe a stored row)
 *
 * ```ts
 * import { MigrationHistoryObservation } from "./MigrationTask.model.js"
 * import * as S from "effect/Schema"
 * export const observe = S.decodeUnknownSync(MigrationHistoryObservation)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MigrationHistoryObservation = S.declare<MigrationHistoryRow>((value): value is MigrationHistoryRow =>
  S.is(S.Record(S.String, S.Unknown))(value)
).pipe(
  $I.annoteSchema("MigrationHistoryObservation", {
    description: "Uncoerced SQLite record view; the converter owns individual column interpretation.",
  })
);

/**
 * Scalar observations returned by the startup count, marker and table queries.
 * Missing rows and missing properties retain their separate legacy meanings.
 *
 * **Example** (Describe a missing marker)
 *
 * ```ts
 * import { MigrationSqlObservation } from "./MigrationTask.model.js"
 * import * as S from "effect/Schema"
 * S.is(MigrationSqlObservation)(undefined) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MigrationSqlObservation = S.UndefinedOr(
  S.Struct({
    // Coercion, strict equality and truthiness belong to the query consumer.
    n: S.optional(S.Unknown),
    value: S.optional(S.Unknown),
    name: S.optional(S.Unknown),
  })
).pipe($I.annoteSchema("MigrationSqlObservation", { description: "Startup SQLite scalar query observations." }));

/**
 * Decoded scalar query observation.
 * @category type-level
 * @since 0.0.0
 */
export type MigrationSqlObservation = typeof MigrationSqlObservation.Type;

/**
 * SQLite insertion observation, including hosts configured to return bigints.
 *
 * **Example** (Observe an ignored duplicate)
 *
 * ```ts
 * import { MigrationWriteResult } from "./MigrationTask.model.js"
 * MigrationWriteResult.make({ changes: 0 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MigrationWriteResult = S.Struct({ changes: S.Union([S.Finite, S.BigInt]) }).pipe(
  $I.annoteSchema("MigrationWriteResult", { description: "SQLite row-change count used during migration." })
);

/**
 * Decoded SQLite write result.
 * @category type-level
 * @since 0.0.0
 */
export type MigrationWriteResult = typeof MigrationWriteResult.Type;

const sessionStatuses: Readonly<Record<MigrationSession["item"]["status"], TaskStatus>> = {
  pending: "queued",
  downloading: "paused",
  processing: "paused",
  completed: "completed",
  error: "failed",
  cancelled: "cancelled",
};
const terminalStatuses: Readonly<Record<string, TaskStatus | undefined>> = {
  completed: "completed",
  error: "failed",
  cancelled: "cancelled",
};

/**
 * Platform path semantics used only when both legacy components are truthy.
 * @category ports
 * @since 0.0.0
 */
export interface MigrationPaths {
  readonly host: (url: string) => string;
  readonly join: (...parts: ReadonlyArray<string>) => string;
}

const parseTags = (value: string | null): ReadonlyArray<string> | undefined => {
  const hasValue = Boolean(value);
  if (value === null || !hasValue) return undefined;
  const tags = A.filter(A.map(Str.split(value, "\n"), Str.trim), (tag) => tag.length > 0);
  return tags.length > 0 ? tags : undefined;
};
const sessionItemToTaskBody = (s: MigrationSession, now: number, paths: MigrationPaths): Task => {
  const status = sessionStatuses[s.item.status] ?? "queued";
  const isPaused = status === "paused";
  const completedAt = s.item.completedAt ?? null;
  const hasName = Boolean(s.item.savedFileName);
  const hasDirectory = Boolean(s.options.customDownloadPath);
  const hasSubscription = Boolean(s.item.subscriptionId);
  const filePath =
    hasName && hasDirectory && s.item.savedFileName !== undefined && s.options.customDownloadPath !== undefined
      ? paths.join(s.options.customDownloadPath, s.item.savedFileName)
      : (s.item.savedFileName ?? "");
  const hasPath = Boolean(filePath);
  const output: TaskOutput | null =
    status === "completed" && hasPath
      ? {
          filePath,
          size: s.item.fileSize ?? 0,
          durationMs: s.item.duration == null ? null : s.item.duration * 1000,
          sha256: null,
        }
      : null;
  return {
    id: s.id,
    kind: s.item.type === "audio" ? "audio" : "video",
    parentId: null,
    input: {
      url: s.options.url,
      kind: s.options.type === "audio" ? "audio" : "video",
      title: s.item.title,
      thumbnail: s.item.thumbnail,
      subscriptionId: s.item.subscriptionId,
      playlistId: s.item.playlistId,
      playlistIndex: s.item.playlistIndex,
      options: {
        type: s.options.type,
        format: s.options.format,
        audioFormat: s.options.audioFormat,
        audioFormatIds: s.options.audioFormatIds,
        startTime: s.options.startTime,
        endTime: s.options.endTime,
        customDownloadPath: s.options.customDownloadPath,
        customFilenameTemplate: s.options.customFilenameTemplate,
        containerFormat: s.options.containerFormat,
        title: s.item.title,
        thumbnail: s.item.thumbnail,
        description: s.item.description,
        channel: s.item.channel,
        uploader: s.item.uploader,
        viewCount: s.item.viewCount,
        tags: s.item.tags,
        duration: s.item.duration,
        playlistTitle: s.item.playlistTitle,
        playlistSize: s.item.playlistSize,
        downloadPath: s.options.customDownloadPath,
        fileSize: s.item.fileSize,
        startedAt: s.item.startedAt,
        completedAt: s.item.completedAt,
      },
    },
    priority: 0,
    groupKey: hasSubscription ? `sub:${s.item.subscriptionId}` : paths.host(s.options.url),
    status,
    prevStatus: null,
    statusReason: isPaused ? "legacy-recovery" : "legacy-import",
    enteredStatusAt: completedAt ?? s.item.startedAt ?? s.item.createdAt ?? now,
    attempt: 0,
    maxAttempts: isPaused ? 5 : 0,
    nextRetryAt: null,
    progress: {
      // Don't pretend the in-flight progress is still valid; keep nulls so
      // the UI shows "paused, can resume" rather than a frozen percentage.
      percent: status === "completed" ? 1 : null,
      bytesDownloaded: status === "completed" ? (s.item.fileSize ?? null) : null,
      bytesTotal: status === "completed" ? (s.item.fileSize ?? null) : null,
      speedBps: null,
      etaMs: null,
      ticks: 0,
    },
    output,
    lastError:
      status === "failed"
        ? {
            category: "unknown",
            exitCode: null,
            rawMessage: s.item.error ?? "legacy-import",
            uiMessageKey: "errors.legacy_import",
            uiActionHints: [],
            retryable: false,
            suggestedRetryAfterMs: null,
          }
        : null,
    pid: null,
    pidStartedAt: null,
    createdAt: s.item.createdAt ?? now,
    updatedAt: completedAt ?? s.item.startedAt ?? s.item.createdAt ?? now,
  };
};

const historyRowToTaskBody = (row: MigrationHistoryRow, paths: MigrationPaths): Task | null => {
  const status = terminalStatuses[row.status];
  if (status === undefined) {
    return null;
  }
  const hasDirectory = Boolean(row.download_path);
  const hasName = Boolean(row.saved_file_name);
  const hasSubscription = Boolean(row.subscription_id);
  const filePath =
    hasDirectory && hasName && row.download_path !== null && row.saved_file_name !== null
      ? paths.join(row.download_path, row.saved_file_name)
      : (row.download_path ?? "");
  const output: TaskOutput | null =
    status === "completed"
      ? {
          filePath,
          size: row.file_size ?? 0,
          durationMs: row.duration == null ? null : row.duration * 1000,
          sha256: null,
        }
      : null;
  const completedAt = row.completed_at ?? row.downloaded_at;
  return {
    id: row.id,
    kind: row.type === "audio" ? "audio" : "video",
    parentId: null,
    input: {
      url: row.url,
      kind: row.type === "audio" ? "audio" : "video",
      title: row.title,
      thumbnail: row.thumbnail ?? undefined,
      subscriptionId: row.subscription_id ?? undefined,
      playlistId: row.playlist_id ?? undefined,
      playlistIndex: row.playlist_index ?? undefined,
      options: {
        type: row.type === "audio" ? "audio" : "video",
        title: row.title,
        thumbnail: row.thumbnail ?? undefined,
        description: row.description ?? undefined,
        channel: row.channel ?? undefined,
        uploader: row.uploader ?? undefined,
        viewCount: row.view_count ?? undefined,
        tags: parseTags(row.tags),
        duration: row.duration ?? undefined,
        playlistTitle: row.playlist_title ?? undefined,
        playlistSize: row.playlist_size ?? undefined,
        downloadPath: row.download_path ?? undefined,
        fileSize: row.file_size ?? undefined,
        startedAt: row.downloaded_at,
        completedAt,
      },
    },
    priority: 20,
    groupKey: hasSubscription ? `sub:${row.subscription_id}` : paths.host(row.url),
    status,
    prevStatus: null,
    statusReason: "legacy-import",
    enteredStatusAt: completedAt,
    attempt: 0,
    maxAttempts: 0,
    nextRetryAt: null,
    progress: {
      percent: status === "completed" ? 1 : null,
      bytesDownloaded: row.file_size ?? null,
      bytesTotal: row.file_size ?? null,
      speedBps: null,
      etaMs: null,
      ticks: 0,
    },
    output,
    lastError:
      status === "failed"
        ? {
            category: "unknown",
            exitCode: null,
            rawMessage: row.error ?? "legacy-import",
            uiMessageKey: "errors.legacy_import",
            uiActionHints: [],
            retryable: false,
            suggestedRetryAfterMs: null,
          }
        : null,
    pid: null,
    pidStartedAt: null,
    createdAt: row.downloaded_at,
    updatedAt: completedAt,
  };
};

/**
 * Converts a session without reviving progress for recovered work. Explicit undefined fields and legacy timestamps are retained.
 *
 * **Example** (Convert a session)
 *
 * ```ts
 * import { sessionItemToTask } from "./MigrationTask.model.js"
 * void sessionItemToTask
 * ```
 *
 * @category conversions
 * @since 0.0.0
 */
export const sessionItemToTask: {
  (s: MigrationSession, now: number, paths: MigrationPaths): Task;
  (now: number, paths: MigrationPaths): (s: MigrationSession) => Task;
} = dual(3, sessionItemToTaskBody);

/**
 * Converts terminal history only, preserving empty paths and newline tag parsing.
 *
 * **Example** (Convert a history row)
 *
 * ```ts
 * import { historyRowToTask } from "./MigrationTask.model.js"
 * void historyRowToTask
 * ```
 *
 * @category conversions
 * @since 0.0.0
 */
export const historyRowToTask: {
  (row: MigrationHistoryRow, paths: MigrationPaths): Task | null;
  (paths: MigrationPaths): (row: MigrationHistoryRow) => Task | null;
} = dual(2, historyRowToTaskBody);

/**
 * Binds task columns in the existing INSERT order. The driver supplies JSON encoding, retaining field order, omitted optional values and original host exceptions.
 *
 * **Example** (Bind a migrated task)
 *
 * ```ts
 * import { bindMigrationTask } from "./MigrationTask.model.js"
 * void bindMigrationTask
 * ```
 *
 * @category conversions
 * @since 0.0.0
 */
export const bindMigrationTask: {
  (task: Task, stringify: (value: unknown) => string | undefined): ReadonlyArray<unknown>;
  (stringify: (value: unknown) => string | undefined): (task: Task) => ReadonlyArray<unknown>;
} = dual(
  2,
  (task: Task, stringify: (value: unknown) => string | undefined): ReadonlyArray<unknown> => [
    task.id,
    task.kind,
    task.parentId,
    task.status,
    task.prevStatus,
    task.statusReason,
    task.enteredStatusAt,
    task.priority,
    task.groupKey,
    task.attempt,
    task.maxAttempts,
    task.nextRetryAt,
    task.pid,
    task.pidStartedAt,
    task.createdAt,
    task.updatedAt,
    stringify(task.input),
    stringify(task.progress),
    task.output === null ? null : stringify(task.output),
    task.lastError === null ? null : stringify(task.lastError),
  ]
);
