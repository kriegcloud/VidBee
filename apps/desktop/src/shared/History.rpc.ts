import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import { DeliveryError } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { Completion, Token } from "../renderer/src/transport/DocumentDelivery.model.js";
import { RpcArray } from "../renderer/src/transport/RpcField.model.js";
import { RpcObserved } from "../renderer/src/transport/RpcObservation.model.js";
import { DownloadHistoryItem, DownloadHistoryItemInput, DownloadsFailure } from "./Downloads.model.js";

/**
 * Declares the frozen RPC surface for download history reads and mutations; share this group between handler layers and clients to keep payload, completion and stream contracts aligned.
 *
 * **Example** (Use HistoryRpcs with its owner)
 *
 * ```ts
 * import { HistoryRpcs } from "./History.rpc.js"
 * import * as RpcClient from "effect/rpc/RpcClient"
 * export const make = RpcClient.make(HistoryRpcs);
 * // Provide the document-owned RpcClient.Protocol and run make in the client scope.
 * // The resulting typed client exposes only this capability group's declared commands.
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const HistoryRpcs = RpcGroup.make(
  Rpc.make("History.GetHistory", {
    payload: { token: Token },
    success: Completion({ success: RpcArray(DownloadHistoryItem).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("History.GetHistoryById", {
    payload: { id: S.String },
    success: Completion({ success: S.UndefinedOr(DownloadHistoryItem).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("History.AddHistoryItem", {
    payload: { item: DownloadHistoryItemInput },
    success: Completion({ success: S.Void.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("History.RemoveHistoryItem", {
    payload: { id: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("History.RemoveHistoryItems", {
    payload: { ids: RpcArray(S.String) },
    success: Completion({ success: S.Finite.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("History.RemoveHistoryByPlaylistId", {
    payload: { playlistId: S.String },
    success: Completion({ success: S.Finite.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("History.ClearHistory", {
    success: Completion({ success: S.Void.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("History.GetHistoryCount", {
    success: Completion({
      success: S.Struct({
        active: S.Finite,
        completed: S.Finite,
        error: S.Finite,
        cancelled: S.Finite,
        total: S.Finite,
      }).pipe(RpcObserved),
      error: DownloadsFailure,
    }),
    error: DeliveryError,
  })
);
