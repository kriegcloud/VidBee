import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import * as S from "effect/Schema";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/VideoLibrary.service");

/**
 * Skill answer written beside a grouped video.
 *
 * **Example** (Read the skill document model)
 *
 * ```ts
 * import { VideoSkillDocument } from "./VideoLibrary.service.js"
 * void VideoSkillDocument
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoSkillDocument = S.Struct({
  skill: S.String,
  text: S.String,
  title: S.String,
  sourceUrl: S.String.pipe(S.optional),
  model: S.String.pipe(S.optional),
  runId: S.String,
  createdAt: S.Finite,
}).pipe($I.annoteSchema("VideoSkillDocument", { description: "Skill answer stored with a grouped video." }));
/**
 * Decoded skill document.
 *
 * @category type-level
 * @since 0.0.0
 */
export type VideoSkillDocument = typeof VideoSkillDocument.Type;
/**
 * Groups a video with its companions and publishes a skill document. Relocation is an Effect, and compensation stays inside the implementation.
 *
 * **Example** (Read the video-library contract)
 *
 * ```ts
 * import { VideoLibrary } from "./VideoLibrary.service.js"
 * void VideoLibrary
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class VideoLibrary extends Context.Service<
  VideoLibrary,
  {
    readonly groupVideo: (
      source: string,
      relocate: (from: string, to: string) => Effect.Effect<void, MainFailure>
    ) => Effect.Effect<string, MainFailure>;
    readonly writeSkillDocument: (
      media: string,
      document: VideoSkillDocument
    ) => Effect.Effect<string | null, MainFailure>;
  }
>()($I`VideoLibrary`) {}
