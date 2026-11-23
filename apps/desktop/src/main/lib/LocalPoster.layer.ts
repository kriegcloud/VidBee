import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { LocalPoster } from "./LocalPoster.service.js";
import { tryHost } from "./MediaFiles.driver.js";
import type { LocalPosterRequest } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Poster lookup. A recognized missing file stays missing.
 *
 * @category models
 * @since 0.0.0
 */
export interface PosterLookup {
  readonly pathFor: (request: LocalPosterRequest) => Promise<string | null>;
}

/**
 * Local poster service over an injected lookup.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./LocalPoster.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(layer({ pathFor: () => Promise.resolve(null) })) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (lookup: PosterLookup) =>
  Layer.sync(LocalPoster, () =>
    LocalPoster.of({
      pathFor: Effect.fn("LocalPoster.pathFor")(function* (
        request: LocalPosterRequest
      ): Effect.fn.Return<string | null, MainFailure> {
        return yield* tryHost("poster", () => lookup.pathFor(request));
      }),
    })
  );
