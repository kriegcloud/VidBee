import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tryHost } from "./MediaFiles.driver.js";
import { ThumbnailCache } from "./ThumbnailCache.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Lookup used by the thumbnail cache owner. Deadline and publication stay behind this call.
 *
 * @category models
 * @since 0.0.0
 */
export interface ThumbnailLookup {
  readonly pathFor: (url: string) => Promise<string | null>;
}

/**
 * Thumbnail cache service. A thrown lookup stays the original failure.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./ThumbnailCache.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(layer({ pathFor: () => Promise.resolve(null) })) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (lookup: ThumbnailLookup) =>
  Layer.sync(ThumbnailCache, () =>
    ThumbnailCache.of({
      pathFor: Effect.fn("ThumbnailCache.pathFor")(function* (
        url: string
      ): Effect.fn.Return<string | null, MainFailure> {
        return yield* tryHost("thumbnail", () => lookup.pathFor(url));
      }),
    })
  );
