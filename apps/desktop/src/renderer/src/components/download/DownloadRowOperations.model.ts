import { normalizeSavedFileName } from "@vidbee/downloader-core/download-file";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Str from "effect/String";

/** JavaScript truthiness as a boolean, so zero and empty strings stay absent. */
const present = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === "" || value === 0) return false;
  if (typeof value === "number" && (Number.isNaN(value) || Object.is(value, -0))) return false;
  return true;
};

type DownloadRecordShape = {
  readonly savedFileName?: string | null;
  readonly selectedFormat?: { readonly ext?: string | null } | null;
  readonly type?: string;
};

/**
 * Try each candidate path until one operation succeeds.
 *
 * **Example** (Second path wins)
 *
 * ```ts
 * import { tryFileOperationPaths } from "./DownloadRowOperations.model.js"
 * void tryFileOperationPaths
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const tryFileOperationPaths: {
  (
    paths: readonly string[],
    operation: (filePath: string) => Effect.Effect<boolean, never>
  ): Effect.Effect<boolean, never>;
  (
    operation: (filePath: string) => Effect.Effect<boolean, never>
  ): (paths: readonly string[]) => Effect.Effect<boolean, never>;
} = dual(2, (paths: readonly string[], operation: (filePath: string) => Effect.Effect<boolean, never>) =>
  Effect.gen(function* () {
    for (const filePath of paths) {
      const success = yield* operation(filePath);
      if (success) return true;
    }
    return false;
  })
);

/**
 * Lower-case extension from a saved file name when one is present.
 *
 * **Example** (Strip and lower a video file)
 *
 * ```ts
 * import { savedFileExtension } from "./DownloadRowOperations.model.js"
 * savedFileExtension("clip.MP4") // => "mp4"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const savedFileExtension = (fileName?: string): string | undefined => {
  const normalized = normalizeSavedFileName(fileName);
  if (!present(normalized)) return undefined;
  const text = normalized as string;
  if (!Str.includes(".")(text)) return undefined;
  const segments = Str.split(".")(text);
  const ext = segments[segments.length - 1];
  return present(ext) ? Str.toLowerCase(ext as string) : undefined;
};

/**
 * Pick the extension a row displays, matching legacy save/selection/type fallback.
 *
 * **Example** (Audio without a saved name)
 *
 * ```ts
 * import { resolveDownloadExtensionModel } from "./DownloadRowOperations.model.js"
 * resolveDownloadExtensionModel({ type: "audio" }) // => "mp3"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveDownloadExtensionModel = (download: DownloadRecordShape): string => {
  const savedExt = savedFileExtension(download.savedFileName ?? undefined);
  if (present(savedExt)) return savedExt as string;
  const selectedExt = download.selectedFormat?.ext;
  if (present(selectedExt)) return Str.toLowerCase(selectedExt as string);
  return download.type === "audio" ? "mp3" : "mp4";
};

/**
 * Milliseconds the list waits before giving up on a focus restore.
 *
 * **Example** (Focus timeout)
 *
 * ```ts
 * import { downloadListFocusRestoreTimeoutMs } from "./DownloadRowOperations.model.js"
 * downloadListFocusRestoreTimeoutMs // => 2000
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadListFocusRestoreTimeoutMs = 2000 as const;

/**
 * Source filter choices shown in the unified history toolbar.
 *
 * **Example** (Manual label key)
 *
 * ```ts
 * import { downloadHistorySourceFilterOptions } from "./DownloadRowOperations.model.js"
 * downloadHistorySourceFilterOptions[1][1] // => "download.createdManually"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const downloadHistorySourceFilterOptions = [
  ["all", "download.allSources"],
  ["manual", "download.createdManually"],
  ["agent", "download.createdByAgent"],
  ["subscription", "download.createdBySubscription"],
] as const;

/**
 * Filter key consumed by the unified history source filter.
 *
 * **Example** (Manual source key)
 *
 * ```ts
 * import type { DownloadHistorySourceFilter } from "./DownloadRowOperations.model.js"
 * const filter: DownloadHistorySourceFilter = "manual"
 * filter // => "manual"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadHistorySourceFilter = (typeof downloadHistorySourceFilterOptions)[number][0];

/**
 * Confirm-dialog actions the history view may queue before destructive bulk work.
 *
 * **Example** (Delete a selection)
 *
 * ```ts
 * import type { DownloadHistoryConfirmAction } from "./DownloadRowOperations.model.js"
 * const action: DownloadHistoryConfirmAction = { type: "delete-selected", ids: ["a"] }
 * action.type // => "delete-selected"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadHistoryConfirmAction =
  | { readonly type: "delete-selected"; readonly ids: string[] }
  | { readonly type: "delete-playlist"; readonly playlistId: string; readonly title: string; readonly ids: string[] };

/**
 * Stable ordering for unique string ids.
 *
 * **Example** (Drop duplicate tail)
 *
 * ```ts
 * import { uniqueStringIds } from "./DownloadRowOperations.model.js"
 * uniqueStringIds(["a", "b", "a"]) // => ["a", "b"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const uniqueStringIds = (ids: readonly string[]): readonly string[] => {
  const seen: string[] = [];
  for (const id of ids) {
    if (!Arr.contains(seen, id)) seen.push(id);
  }
  return seen;
};
