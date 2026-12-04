import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import { PlayerAttachResult } from "../../shared/Downloads.model.js";
import { PlayerRpcs } from "../../shared/Player.rpc.js";
import { carry } from "../lib/MediaFiles.driver.js";
import { Player } from "../lib/Player.service.js";
import { PlayerDelivery } from "./CapabilityDelivery.service.js";
import { makeCompletionRpc } from "./CompletionRpc.layer.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import type { makeDownloadsStreams } from "../DownloadsStreams.service.js";
import type { PlayerCommand } from "./CapabilityDelivery.model.js";

/**
 * Adapts player commands and live observations using the document subscription owner.
 * **Example** (Read the player adapter)
 * ```ts
 * import { makePlayerHandlers } from "./PlayerRpc.layer.js";
 * void makePlayerHandlers;
 * ```
 * @category layers
 * @since 0.0.0
 */
export const makePlayerHandlers = (streams: ReturnType<typeof makeDownloadsStreams>) =>
  PlayerRpcs.toLayer(
    Effect.gen(function* () {
      const service = yield* Player;
      const delivery = yield* PlayerDelivery;
      const server = yield* ElectronRpcServer;
      const complete = yield* makeCompletionRpc();
      return PlayerRpcs.of({
        "Player.Attach": ({ input }, invocation) =>
          complete.mapped(
            invocation.headers,
            () => service.attach(input),
            "file",
            (value) =>
              S.decodeUnknownEffect(PlayerAttachResult)(value).pipe(Effect.mapError((error) => carry("attach", error))),
            { channel: "player.attach", kind: "registrar" }
          ),
        "Player.Detach": (_payload, invocation) =>
          complete(invocation.headers, () => service.detach, "file", { channel: "player.detach", kind: "registrar" }),
        "Player.SyncIconMenu": ({ state }, invocation) =>
          complete(invocation.headers, () => service.syncIconMenu(state), "file", {
            channel: "player.syncIconMenu",
            kind: "registrar",
          }),
        "Player.WatchIconMenu": (_payload, invocation) =>
          // Request authority is resolved before a source callback is acquired.
          importStream(invocation.headers),
      });
      function importStream(headers: Readonly<Record<string, string>>) {
        return Stream.unwrap(
          Effect.map(server.requestLease(headers), (lease) =>
            streams.watchFamily<PlayerCommand>(headers, "player-icon-menu", (receive) =>
              delivery.listen(lease.request.session, receive)
            )
          )
        );
      }
    })
  );
