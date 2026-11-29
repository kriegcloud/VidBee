import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("main/lib/VideoLibraryPublication.model");

/**
 * Digest and unnormalized generation observation recorded after successful Markdown publication.
 *
 * **Example** (Recognize an owned result)
 *
 * ```ts
 * import { OwnedVideoResult } from "./VideoLibraryPublication.model.js"
 * import * as S from "effect/Schema"
 * S.is(OwnedVideoResult)({ hash: "digest", createdAt: 1800000000000 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const OwnedVideoResult = S.Struct({ hash: S.String, createdAt: S.Unknown }).pipe(
  $I.annoteSchema("OwnedVideoResult", {
    description: "Content digest and retained generation value written by the library owner.",
  })
);
/**
 * Persisted ownership entry.
 *
 * @category type-level
 * @since 0.0.0
 */
export type OwnedVideoResult = typeof OwnedVideoResult.Type;

/**
 * Parsed manifest root retained while updating one generated answer. Fields are
 * interpreted only at the original access and mutation positions.
 *
 * **Example** (Keep unrelated manifest metadata)
 *
 * ```ts
 * import { VideoResultManifest } from "./VideoLibraryPublication.model.js"
 * import * as S from "effect/Schema"
 * S.is(VideoResultManifest)({ "overview.md": { hash: "digest", createdAt: 1 } })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoResultManifest = S.Unknown.pipe(
  $I.annoteSchema("VideoResultManifest", {
    description: "Ordered manifest properties retained across a single publication.",
  })
);
/**
 * Uninterpreted manifest root, including malformed stored scalar values.
 *
 * @category type-level
 * @since 0.0.0
 */
export type VideoResultManifest = typeof VideoResultManifest.Type;
