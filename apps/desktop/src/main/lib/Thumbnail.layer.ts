import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { LocalPoster } from "./LocalPoster.service.js";
import { Thumbnail } from "./Thumbnail.service.js";
import { ThumbnailCache } from "./ThumbnailCache.service.js";
import type { LocalPosterRequest } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const present = (value: string | null | undefined): value is string =>
  value !== undefined && value !== null && Str.isNonEmpty(value);

const hasPosterInput = (request: LocalPosterRequest | null | undefined): request is LocalPosterRequest =>
  request !== undefined && request !== null && (present(request.filePath) || present(request.directory));

const compose = Effect.fn("Thumbnail.compose")(function* () {
  const cache = yield* ThumbnailCache;
  const poster = yield* LocalPoster;
  return Thumbnail.of({
    getThumbnailPath: Effect.fn("Thumbnail.getThumbnailPath")(function* (
      url?: string | null
    ): Effect.fn.Return<string | null, MainFailure> {
      if (url === undefined || url === null || Str.isEmpty(url)) return null;
      return yield* cache.pathFor(url);
    }),
    getLocalPoster: Effect.fn("Thumbnail.getLocalPoster")(function* (
      request?: LocalPosterRequest | null
    ): Effect.fn.Return<string | null, MainFailure> {
      if (!hasPosterInput(request)) return null;
      return yield* poster.pathFor(request);
    }),
  });
});

/**
 * Thumbnail and poster service over the cache and poster owners.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./Thumbnail.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(layer) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(Thumbnail, compose().pipe(Effect.withSpan("Thumbnail.compose")));
