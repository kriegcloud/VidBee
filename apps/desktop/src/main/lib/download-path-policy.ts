import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as Path from "effect/Path";
import * as Str from "effect/String";

/**
 * Inputs for resolving the persisted download directory on startup.
 *
 * @category models
 * @since 0.0.0
 */
export type ResolveStartupDownloadPathOptions = {
  readonly currentPath?: string | undefined | null | false | 0;
  readonly defaultPath: string;
  readonly oldDefaultPath: string;
  readonly portableMode: boolean;
  readonly portableRoot: string;
  readonly previousPortableRoot: string;
};

const isAbsentCurrentPath = (value: ResolveStartupDownloadPathOptions["currentPath"]): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  value === 0 ||
  (typeof value === "string" && Str.isEmpty(value));

const isPathInsideOrEqual = Effect.fn("DownloadPathPolicy.isPathInsideOrEqual")(function* (
  candidate: string,
  root: string
) {
  const path = yield* Path.Path;
  if (!P.isTruthy(candidate) || !P.isTruthy(root)) {
    return false;
  }
  const relativePath = path.relative(path.resolve(root), path.resolve(candidate));
  return (
    relativePath === "" ||
    (relativePath.length > 0 && !Str.startsWith("..")(relativePath) && !path.isAbsolute(relativePath))
  );
});

/**
 * Resolve the persisted download directory on startup while preserving an
 * explicit external path selected by a portable-mode user.
 *
 * **Example** (Confirm the effect is constructible)
 *
 * ```ts
 * import { resolveStartupDownloadPathEffect } from "./download-path-policy.js";
 * import * as Effect from "effect/Effect";
 * Effect.isEffect(
 *   resolveStartupDownloadPathEffect({
 *     defaultPath: "/dl",
 *     oldDefaultPath: "/old",
 *     portableMode: false,
 *     portableRoot: "/r",
 *     previousPortableRoot: "/p",
 *   })
 * ) === true;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveStartupDownloadPathEffect = Effect.fn("DownloadPathPolicy.resolveStartup")(function* (
  options: ResolveStartupDownloadPathOptions
) {
  const path = yield* Path.Path;
  const { currentPath, defaultPath, oldDefaultPath, portableMode, portableRoot, previousPortableRoot } =
    options;
  if (isAbsentCurrentPath(currentPath) || currentPath === oldDefaultPath) {
    return defaultPath;
  }
  if (typeof currentPath !== "string") {
    return defaultPath;
  }
  const retainedPath = currentPath;
  if (!portableMode || previousPortableRoot === undefined || Str.isEmpty(previousPortableRoot)) {
    return retainedPath;
  }
  const priorRoot = previousPortableRoot;
  if (!(yield* isPathInsideOrEqual(retainedPath, priorRoot))) {
    return retainedPath;
  }
  return path.join(portableRoot, path.relative(priorRoot, retainedPath));
});

export { resolveStartupDownloadPath } from "./download-path-policy.entry.js";