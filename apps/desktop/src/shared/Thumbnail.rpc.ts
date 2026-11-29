import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import { DeliveryError } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { Completion } from "../renderer/src/transport/DocumentDelivery.model.js";
import { RpcOptional } from "../renderer/src/transport/RpcField.model.js";
import { RpcObserved } from "../renderer/src/transport/RpcObservation.model.js";
import { DownloadsFailure, LocalPosterRequest } from "./Downloads.model.js";

/**
 * Declares the frozen RPC surface for thumbnail and poster lookup; share this group between handler layers and clients to keep payload, completion and stream contracts aligned.
 *
 * **Example** (Use ThumbnailRpcs with its owner)
 *
 * ```ts
 * import { ThumbnailRpcs } from "./Thumbnail.rpc.js"
 * import * as RpcClient from "effect/rpc/RpcClient"
 * export const make = RpcClient.make(ThumbnailRpcs);
 * // Provide the document-owned RpcClient.Protocol and run make in the client scope.
 * // The resulting typed client exposes only this capability group's declared commands.
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ThumbnailRpcs = RpcGroup.make(
  Rpc.make("Thumbnail.GetThumbnailPath", {
    payload: { url: S.NullOr(S.String).pipe(RpcOptional) },
    success: Completion({ success: S.NullOr(S.String).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Thumbnail.GetLocalPoster", {
    payload: { request: S.NullOr(LocalPosterRequest).pipe(RpcOptional) },
    success: Completion({ success: S.NullOr(S.String).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  })
);
