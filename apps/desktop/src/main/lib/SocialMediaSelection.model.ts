import { selectPrimarySocialFile, socialManifestPostKeyPrefix } from "@vidbee/downloader-core/social-media";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import { carry } from "./MediaFiles.driver.js";
import type { SocialAssetFile } from "@vidbee/downloader-core/social-media";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Readonly manifest observations and the existing warning sink.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface SocialMediaSelectionHost {
  readonly exists: (path: string) => boolean;
  readonly read: (manifest: string, prefix: string) => Effect.Effect<ReadonlyArray<SocialAssetFile>, MainFailure>;
  readonly warn: (message: string, error: unknown) => void;
}

/**
 * Creates the process-owner cache for completed legacy social tasks. A cached
 * null is retained; ineligible tasks and an existence-probe throw are not cached.
 * Only manifest reading and primary selection are inside the warning boundary.
 *
 * **Example** (Bind readonly manifest observations)
 *
 * ```ts
 * import { makeSocialMediaSelection } from "./SocialMediaSelection.model.js"
 * import type { SocialMediaSelectionHost } from "./SocialMediaSelection.model.js"
 * export const bind = (host: SocialMediaSelectionHost) => makeSocialMediaSelection(host)
 * ```
 *
 * @category factories
 * @since 0.0.0
 */
export const makeSocialMediaSelection = (
  host: SocialMediaSelectionHost
): ((task: Task) => Effect.Effect<string | null, MainFailure>) => {
  let resolved = HashMap.empty<string, string | null>();
  return Effect.fn("SocialMediaSelection.resolve")(function* (task: Task) {
    const output = task.output;
    const manifestPath = output?.collectionSummary?.manifestPath;
    const hasManifest = Boolean(manifestPath);
    if (
      task.kind !== "social-media" ||
      task.status !== "completed" ||
      manifestPath === undefined ||
      !hasManifest ||
      output?.filePath !== manifestPath
    )
      return null;
    const cached = HashMap.get(resolved, task.id);
    if (O.isSome(cached)) return cached.value;
    const prefix = socialManifestPostKeyPrefix(task.input.url);
    let filePath: string | null = null;
    const hasPrefix = Boolean(prefix);
    if (
      prefix !== null &&
      hasPrefix &&
      (yield* Effect.try({
        try: () => host.exists(manifestPath),
        catch: (original) => carry("manifest.exists", original),
      }))
    ) {
      filePath = yield* host.read(manifestPath, prefix).pipe(
        Effect.map(selectPrimarySocialFile),
        Effect.catch((error) =>
          Effect.try({
            try: () => {
              host.warn("[social-media-file] failed to read collection manifest", error.original);
              return null;
            },
            catch: (original) => carry("manifest.warn", original),
          })
        )
      );
    }

    resolved = HashMap.set(resolved, task.id, filePath);
    return filePath;
  });
};
