import * as Effect from "effect/Effect";
import { ThumbnailRpcs } from "../../shared/Thumbnail.rpc.js";
import { Thumbnail } from "../lib/Thumbnail.service.js";
import { makeCompletionRpc } from "./CompletionRpc.layer.js";

/**
 * Adapts the native Thumbnail service to completion replies without activating it.
 *
 * **Example** (Read the makeThumbnailHandlers adapter)
 *
 * ```ts
 * import { makeThumbnailHandlers } from "./ThumbnailRpc.layer.js";
 * void makeThumbnailHandlers;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const makeThumbnailHandlers = ThumbnailRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* Thumbnail;
    const complete = yield* makeCompletionRpc();
    return ThumbnailRpcs.of({
      "Thumbnail.GetThumbnailPath": ({ url }, invocation) =>
        complete(invocation.headers, () => service.getThumbnailPath(typeof url === "string" ? url : null), "file", {
          channel: "thumbnail.getThumbnailPath",
          kind: "registrar",
        }),
      "Thumbnail.GetLocalPoster": ({ request }, invocation) =>
        complete(invocation.headers, () => service.getLocalPoster(request), "file", {
          channel: "thumbnail.getLocalPoster",
          kind: "registrar",
        }),
    });
  })
);
