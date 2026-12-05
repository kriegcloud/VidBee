import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { DownloadCookieSource } from "@vidbee/task-queue/Task.model";
import type * as Effect from "effect/Effect";
import type { RemoteCaptionSnapshot } from "../../renderer/src/transport/census/RemoteCaptions.model.js";
import type { MainFailure } from "./DesktopTranscript.errors.js";

const $I = $DesktopId.create("main/lib/RemoteCaptions.service");

/** The extractor returns mutable track and segment lists to existing extension callers.
 * @category models
 * @since 0.0.0
 */
export type ExtractedCaptions = Omit<
  RemoteCaptionSnapshot,
  "status" | "errorCode" | "cookieSources" | "segments" | "tracks"
> & {
  readonly status: "running" | "error" | "completed";
  readonly errorCode: "noCaptions" | "unavailable" | "blocked" | "network" | null;
  readonly cookieSources?: DownloadCookieSource[];
  readonly segments: Array<RemoteCaptionSnapshot["segments"][number]>;
  readonly tracks: Array<RemoteCaptionSnapshot["tracks"][number]>;
};

/** Extraction options shared by queued subtitles and extension callers.
 * @category models
 * @since 0.0.0
 */
export interface CaptionExtractOptions {
  readonly language?: string | undefined;
  readonly languages?: ReadonlyArray<string> | undefined;
  readonly onProcess?: ((child: { kill: () => void; pid?: number }) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** Owns immediate two-extractor admission until temporary directory cleanup finishes.
 * **Example** (Read an extraction operation)
 * ```ts
 * import { RemoteCaptions } from "./RemoteCaptions.service.js"
 * export const read = RemoteCaptions.use(owner => owner.extract("https://example.org/video", {}))
 * ```
 * @category services
 * @since 0.0.0
 */
export class RemoteCaptions extends Context.Service<
  RemoteCaptions,
  {
    readonly extract: (url: string, options: CaptionExtractOptions) => Effect.Effect<ExtractedCaptions, MainFailure>;
  }
>()($I`RemoteCaptions`) {}
