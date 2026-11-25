import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import { carry } from "./MediaFiles.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Synchronous observations supplied by the existing source-file composition.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface SourceSelectionHost {
  readonly exists: (path: string) => boolean;
  readonly extension: (path: string) => string;
  readonly join: (directory: string, name: string) => string;
  readonly size: (path: string) => number;
  readonly social: (task: Task) => Effect.Effect<string | null, MainFailure>;
}

const mediaExtensions = HashSet.fromIterable([
  ".mp4",
  ".m4v",
  ".mkv",
  ".webm",
  ".mov",
  ".avi",
  ".flv",
  ".ts",
  ".m4a",
  ".mp3",
  ".aac",
  ".opus",
  ".ogg",
  ".wav",
  ".flac",
]);

const selectBody = Effect.fn("SourceSelection.resolve")(function* (task: Task, host: SourceSelectionHost) {
  const fileOk = (path: string | null | undefined): Effect.Effect<boolean, MainFailure> => {
    const hasPath = Boolean(path);
    if (path === null || path === undefined || !hasPath) return Effect.succeed(false);
    return Effect.try({
      try: () => host.exists(path) && host.size(path) > 0,
      catch: (original) => carry("source.probe", original),
    });
  };
  if (task.kind === "subtitles") return null;
  const output = task.output;
  const hasDirectory = Boolean(output?.outputDirectory);
  if (hasDirectory) {
    const summary = output?.collectionSummary;
    const hasSummary = Boolean(summary);
    const singleItem =
      summary !== undefined && hasSummary ? summary.posts <= 1 && summary.videos <= 1 : (output?.fileCount ?? 0) <= 1;
    if (!singleItem) return null;
    const candidate =
      task.kind === "social-media" && output?.filePath === summary?.manifestPath
        ? yield* host.social(task)
        : output?.filePath;
    const present = yield* fileOk(candidate);
    if (candidate === undefined || candidate === null || !present) return null;
    const extension = yield* Effect.try({
      try: () => host.extension(candidate),
      catch: (original) => carry("source.extension", original),
    });
    return HashSet.has(mediaExtensions, Str.toLowerCase(extension)) ? candidate : null;
  }
  const present = yield* fileOk(output?.filePath);
  if (output !== null && present) return output.filePath;
  const opts = task.input.options ?? {};
  const downloadPath = P.isString(opts.downloadPath) ? opts.downloadPath : null;
  const custom = P.isString(opts.customDownloadPath) ? opts.customDownloadPath : null;
  const saved = P.isString(opts.savedFileName) ? opts.savedFileName : null;
  const dir = custom || downloadPath;
  const hasCandidate = Boolean(dir && saved);
  if (dir !== null && saved !== null && hasCandidate) {
    const candidate = yield* Effect.try({
      try: () => host.join(dir, saved),
      catch: (original) => carry("source.join", original),
    });
    if (yield* fileOk(candidate)) return candidate;
  }
  return null;
});

/**
 * Selects the one saved audio/video source, retaining probe order, collection
 * exclusions and the legacy fallback path. Host failures retain the original thrown value in MainFailure.
 *
 * **Example** (Bind source observations)
 *
 * ```ts
 * import { selectSourceFile } from "./SourceSelection.model.js"
 * import type { SourceSelectionHost } from "./SourceSelection.model.js"
 * export const bind = (host: SourceSelectionHost) => selectSourceFile(host)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const selectSourceFile: {
  (host: SourceSelectionHost): (task: Task) => Effect.Effect<string | null, MainFailure>;
  (task: Task, host: SourceSelectionHost): Effect.Effect<string | null, MainFailure>;
} = dual(2, selectBody);
