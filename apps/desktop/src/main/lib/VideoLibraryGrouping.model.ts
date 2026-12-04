import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("main/lib/VideoLibraryGrouping.model");

/**
 * Original and grouped names for one hard-linked library companion.
 *
 * **Example** (Describe a companion move)
 *
 * ```ts
 * import { LibraryMove } from "./VideoLibraryGrouping.model.js"
 * LibraryMove.make({ from: "/video.mp4", to: "/video/video.mp4" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class LibraryMove extends S.Opaque<LibraryMove, { readonly brand: unique symbol }>()(
  S.Struct({ from: S.String, to: S.String }).pipe(
    $I.annoteSchema("LibraryMove", { description: "Paths retained for ordered library compensation." })
  )
) {}

/**
 * Exact-stem companion suffixes accepted by the existing grouping algorithm.
 *
 * **Example** (Recognize a caption companion)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { LibraryCompanionName } from "./VideoLibraryGrouping.model.js"
 * S.is(LibraryCompanionName)("video.en.vtt")
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LibraryCompanionName = S.String.check(
  S.isPattern(/\.(?:vtt|srt|ass|ssa|lrc|ttml|json|description|jpe?g|png|webp|md)$/i)
).pipe($I.annoteSchema("LibraryCompanionName", { description: "Filename suffix accepted for a grouped companion." }));
/**
 * Accepted companion filename.
 *
 * @category type-level
 * @since 0.0.0
 */
export type LibraryCompanionName = typeof LibraryCompanionName.Type;
