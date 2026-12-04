import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ShareCaptureRpcs } from "../../shared/ShareCapture.rpc.js";
import { acceptShareCaptureReady } from "../lib/DesktopCapture.layer.js";
import { CaptureDelivery } from "./CapabilityDelivery.service.js";
import { makeCompletionRpc } from "./CompletionRpc.layer.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import { CaptureCardFamily, CaptureMermaidFamily } from "./RegistrationPolicy.model.js";
import type { makeDownloadsStreams } from "../DownloadsStreams.service.js";
import type { CardCommand, MermaidCommand } from "./CapabilityDelivery.model.js";

/**
 * Registers hidden-document commands and validates both exact Ready tokens before native work.
 * **Example** (Read the capture adapter)
 * ```ts
 * import { makeShareCaptureHandlers } from "./ShareCaptureRpc.layer.js";
 * void makeShareCaptureHandlers;
 * ```
 * @category layers
 * @since 0.0.0
 */
export const makeShareCaptureHandlers = (streams: ReturnType<typeof makeDownloadsStreams>) =>
  ShareCaptureRpcs.toLayer(
    Effect.gen(function* () {
      const delivery = yield* CaptureDelivery;
      const server = yield* ElectronRpcServer;
      const complete = yield* makeCompletionRpc();
      return ShareCaptureRpcs.of({
        "ShareCapture.Watch": (_payload, invocation) =>
          Stream.unwrap(
            Effect.map(server.requestLease(invocation.headers), (lease) =>
              streams.watchFamily<CardCommand>(invocation.headers, CaptureCardFamily, (receive) =>
                delivery.listenCard(lease.request.session, receive)
              )
            )
          ),
        "ShareCapture.WatchMermaid": (_payload, invocation) =>
          Stream.unwrap(
            Effect.map(server.requestLease(invocation.headers), (lease) =>
              streams.watchFamily<MermaidCommand>(invocation.headers, CaptureMermaidFamily, (receive) =>
                delivery.listenMermaid(lease.request.session, receive)
              )
            )
          ),
        "ShareCapture.Ready": Effect.fnUntraced(function* ({ message, tokens }, invocation) {
          const subscriptions = yield* streams.owner(invocation.headers);
          yield* acceptShareCaptureReady(subscriptions, tokens, Effect.void);
          const lease = yield* server.requestLease(invocation.headers);
          return yield* complete(invocation.headers, () => delivery.ready(lease.request.session, message), "capture");
        }),
      });
    })
  );
