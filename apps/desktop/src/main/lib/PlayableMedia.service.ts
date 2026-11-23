import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Context from "effect/Context";
import * as S from "effect/Schema";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/PlayableMedia.service");

/**
 * How a local file became playable in the page.
 *
 * **Example** (Read a playable mode)
 *
 * ```ts
 * import { PlayableMode } from "./PlayableMedia.service.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(PlayableMode)("original");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PlayableMode = LiteralKit(["original", "remux", "transcode"]).pipe(
  $I.annoteSchema("PlayableMode", { description: "Preparation mode for an in-page media file." })
);
/**
 * Decoded playable mode.
 *
 * @category type-level
 * @since 0.0.0
 */
export type PlayableMode = typeof PlayableMode.Type;
/**
 * Prepared media path. The original remux error wins when a fallback transcode also fails.
 *
 * **Example** (Read the prepared-media model)
 *
 * ```ts
 * import { PreparedMedia } from "./PlayableMedia.service.js"
 * void PreparedMedia
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PreparedMedia = S.Struct({
  playablePath: S.String,
  mode: PlayableMode,
}).pipe($I.annoteSchema("PreparedMedia", { description: "Path and mode returned to the player." }));
/**
 * Decoded prepared media.
 *
 * @category type-level
 * @since 0.0.0
 */
export type PreparedMedia = typeof PreparedMedia.Type;
/**
 * Probe, plan and prepare a Chromium-playable file. Preparation has no added conversion deadline.
 *
 * **Example** (Read the playable-media contract)
 *
 * ```ts
 * import { PlayableMedia } from "./PlayableMedia.service.js"
 * void PlayableMedia
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class PlayableMedia extends Context.Service<
  PlayableMedia,
  {
    readonly probe: (ffprobePath: string, filePath: string) => Effect.Effect<PreparedMedia, MainFailure>;
    readonly prepare: (
      ffmpegPath: string,
      filePath: string,
      cacheDir: string
    ) => Effect.Effect<PreparedMedia, MainFailure>;
  }
>()($I`PlayableMedia`) {}
