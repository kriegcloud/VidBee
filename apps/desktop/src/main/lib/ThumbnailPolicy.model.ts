import type { LocalPosterRequest } from "../../shared/Downloads.model.js";

type PosterInput = Pick<LocalPosterRequest, "filePath" | "directory">;

/**
 * Preserve the legacy URL truthiness guard before reading the cache.
 *
 * **Example** (Empty URLs do not acquire the cache)
 * ```ts
 * import { hasThumbnailUrl } from "./ThumbnailPolicy.model.js";
 * hasThumbnailUrl("") === false;
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const hasThumbnailUrl = (url: string | null | undefined): url is string => Boolean(url);

/**
 * Preserve the short-circuit property reads of the legacy poster guard.
 *
 * **Example** (Either source is sufficient)
 * ```ts
 * import { hasPosterInput } from "./ThumbnailPolicy.model.js";
 * hasPosterInput({ directory: "/media" }) === true;
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const hasPosterInput = (request: PosterInput | null | undefined): request is PosterInput =>
  Boolean(request?.filePath || request?.directory);
