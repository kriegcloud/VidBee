import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import { DeliveryError } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { Completion, Subscription, Token } from "../renderer/src/transport/DocumentDelivery.model.js";
import { RpcArray } from "../renderer/src/transport/RpcField.model.js";
import { RpcObserved } from "../renderer/src/transport/RpcObservation.model.js";
import { DownloadsFailure, MermaidPayload, SharePayload, ShareReady } from "./Downloads.model.js";

/**
 * Declares the frozen RPC surface for share capture registration and acknowledgements; share this group between handler layers and clients to keep payload, completion and stream contracts aligned.
 *
 * **Example** (Use ShareCaptureRpcs with its owner)
 *
 * ```ts
 * import { ShareCaptureRpcs } from "./ShareCapture.rpc.js"
 * import * as RpcClient from "effect/rpc/RpcClient"
 * export const make = RpcClient.make(ShareCaptureRpcs);
 * // Provide the document-owned RpcClient.Protocol and run make in the client scope.
 * // The resulting typed client exposes only this capability group's declared commands.
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ShareCaptureRpcs = RpcGroup.make(
  Rpc.make("ShareCapture.Watch", {
    success: S.Struct({ requestId: S.Finite, payload: SharePayload }).pipe(RpcObserved, Subscription),
    error: S.Union([DownloadsFailure, DeliveryError]),
    stream: true,
  }),
  Rpc.make("ShareCapture.WatchMermaid", {
    success: S.Struct({ requestId: S.Finite, payload: MermaidPayload }).pipe(RpcObserved, Subscription),
    error: S.Union([DownloadsFailure, DeliveryError]),
    stream: true,
  }),
  Rpc.make("ShareCapture.Ready", {
    payload: { message: ShareReady, tokens: RpcArray(Token) },
    success: Completion({ success: S.Void.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  })
);
