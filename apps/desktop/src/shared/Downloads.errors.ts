/**
 * Public download operation failure. The class is defined once in `Downloads.model.ts` so its tagged identity stays `shared/Downloads.model`.
 *
 * **Example** (Read the public failure)
 *
 * ```ts
 * import { DownloadsFailure } from "./Downloads.errors.js"
 * void DownloadsFailure
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export { DownloadsFailure, FailureKind } from "./Downloads.model.js";
