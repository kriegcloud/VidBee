import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BinaryOwners } from "./BinaryRuntime.service.js";
import { makeFfmpegManager } from "./ffmpeg-manager.js";
import { makeGalleryDlManager } from "./gallery-dl-manager.js";
import { makeYtDlpManager } from "./ytdlp-manager.js";
/** Acquires one owner for each binary from the same qualified host inputs.
 * **Example** (Inspect binary composition)
 * ```ts
 * import { desktopBinariesLayer } from "./DesktopBinaries.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(desktopBinariesLayer) // => true
 * ```
 * @category layers
 * @since 0.0.0
 */
export const desktopBinariesLayer = Layer.effect(
  BinaryOwners,
  Effect.gen(function* () {
    const ytdlp = yield* makeYtDlpManager();
    const ffmpeg = yield* makeFfmpegManager();
    const gallery = yield* makeGalleryDlManager();
    return BinaryOwners.of({ ytdlp, ffmpeg, gallery });
  })
);
