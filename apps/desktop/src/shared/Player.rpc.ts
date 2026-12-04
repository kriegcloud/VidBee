import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import { DeliveryError } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { Completion, Subscription } from "../renderer/src/transport/DocumentDelivery.model.js";
import { RpcObserved } from "../renderer/src/transport/RpcObservation.model.js";
import { AppIconMenuState, DownloadsFailure, PlayerAttachInput, PlayerAttachResult } from "./Downloads.model.js";

/**
 * Declares the frozen RPC surface for player attachment and controls; share this group between handler layers and clients to keep payload, completion and stream contracts aligned.
 *
 * **Example** (Use PlayerRpcs with its owner)
 *
 * ```ts
 * import { PlayerRpcs } from "./Player.rpc.js"
 * import * as RpcClient from "effect/rpc/RpcClient"
 * export const make = RpcClient.make(PlayerRpcs);
 * // Provide the document-owned RpcClient.Protocol and run make in the client scope.
 * // The resulting typed client exposes only this capability group's declared commands.
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PlayerRpcs = RpcGroup.make(
  Rpc.make("Player.Attach", {
    payload: { input: PlayerAttachInput },
    success: Completion({ success: PlayerAttachResult.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Player.Detach", {
    success: Completion({ success: S.Void.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Player.SyncIconMenu", {
    payload: { state: AppIconMenuState },
    success: Completion({ success: S.Void.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Player.WatchIconMenu", {
    success: S.Literals(["next", "previous", "toggle"]).pipe(RpcObserved, Subscription),
    error: S.Union([DownloadsFailure, DeliveryError]),
    stream: true,
  })
);
