import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { BrowserCookiesRpcs } from "../../shared/BrowserCookies.rpc.js";
import { FilesRpcs } from "../../shared/Files.rpc.js";
import { HistoryRpcs } from "../../shared/History.rpc.js";
import { PlayerRpcs } from "../../shared/Player.rpc.js";
import { ShareCaptureRpcs } from "../../shared/ShareCapture.rpc.js";
import { ThumbnailRpcs } from "../../shared/Thumbnail.rpc.js";
import { History } from "../lib/History.service.js";
import { ApplicationOperations } from "../runtime/ApplicationOperations.service.js";
import { makeBrowserCookiesHandlers } from "./BrowserCookiesRpc.layer.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import { makeFilesHandlers } from "./FilesRpc.layer.js";
import { makeHistoryRpcHandlers } from "./HistoryRpc.layer.js";
import { makePlayerHandlers } from "./PlayerRpc.layer.js";
import { makeShareCaptureHandlers } from "./ShareCaptureRpc.layer.js";
import { makeThumbnailHandlers } from "./ThumbnailRpc.layer.js";
import type { makeDownloadsStreams } from "../DownloadsStreams.service.js";

/**
 * The additional groups available to the inert server option.
 * **Example** (Inspect all additional procedure declarations)
 * ```ts
 * import { CapabilityRpcs } from "./CapabilityRpc.layer.js";
 * CapabilityRpcs.requests.size;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const CapabilityRpcs = HistoryRpcs.merge(
  FilesRpcs,
  ThumbnailRpcs,
  PlayerRpcs,
  BrowserCookiesRpcs,
  ShareCaptureRpcs
);

/**
 * Composes every new handler over shared services and the downloads registration ledger.
 * History ownership is resolved for each authenticated logical client.
 * **Example** (Read the capability handler composition)
 * ```ts
 * import { makeCapabilityHandlers } from "./CapabilityRpc.layer.js";
 * void makeCapabilityHandlers;
 * ```
 * @category layers
 * @since 0.0.0
 */
export const makeCapabilityHandlers = (streams: ReturnType<typeof makeDownloadsStreams>) => {
  const history = HistoryRpcs.toLayer(
    Effect.gen(function* () {
      const server = yield* ElectronRpcServer;
      const operations = yield* ApplicationOperations;
      const historyService = yield* History;
      const invoke = Effect.fnUntraced(function* (headers: Readonly<Record<string, string>>) {
        const subscriptions = yield* streams.owner(headers);
        const lease = yield* server.requestLease(headers);
        return yield* makeHistoryRpcHandlers({
          subscriptions,
          operations,
          originAccount: Str.split(lease.request.session, "/")[0] ?? "",
        }).pipe(Effect.provideService(History, historyService));
      });
      return HistoryRpcs.of({
        "History.GetHistory": (payload, invocation) =>
          Effect.flatMap(invoke(invocation.headers), (handlers) => handlers["History.GetHistory"](payload)),
        "History.GetHistoryById": (payload, invocation) =>
          Effect.flatMap(invoke(invocation.headers), (handlers) => handlers["History.GetHistoryById"](payload)),
        "History.AddHistoryItem": (payload, invocation) =>
          Effect.flatMap(invoke(invocation.headers), (handlers) => handlers["History.AddHistoryItem"](payload)),
        "History.RemoveHistoryItem": (payload, invocation) =>
          Effect.flatMap(invoke(invocation.headers), (handlers) => handlers["History.RemoveHistoryItem"](payload)),
        "History.RemoveHistoryItems": (payload, invocation) =>
          Effect.flatMap(invoke(invocation.headers), (handlers) => handlers["History.RemoveHistoryItems"](payload)),
        "History.RemoveHistoryByPlaylistId": (payload, invocation) =>
          Effect.flatMap(invoke(invocation.headers), (handlers) =>
            handlers["History.RemoveHistoryByPlaylistId"](payload)
          ),
        "History.ClearHistory": (_payload, invocation) =>
          Effect.flatMap(invoke(invocation.headers), (handlers) => handlers["History.ClearHistory"]()),
        "History.GetHistoryCount": (_payload, invocation) =>
          Effect.flatMap(invoke(invocation.headers), (handlers) => handlers["History.GetHistoryCount"]()),
      });
    })
  );
  return Layer.mergeAll(
    history,
    makeFilesHandlers,
    makeThumbnailHandlers,
    makeBrowserCookiesHandlers,
    makePlayerHandlers(streams),
    makeShareCaptureHandlers(streams)
  );
};
