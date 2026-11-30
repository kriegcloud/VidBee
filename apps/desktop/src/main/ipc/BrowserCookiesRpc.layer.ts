import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import { BrowserCookiesRpcs } from "../../shared/BrowserCookies.rpc.js";
import { ExtensionConnection } from "../../shared/Downloads.model.js";
import { BrowserCookies } from "../lib/BrowserCookies.service.js";
import { carry } from "../lib/MediaFiles.driver.js";
import { makeCompletionRpc } from "./CompletionRpc.layer.js";
import type { ExtensionConnectionObservation } from "../lib/ExtensionCookies.service.js";

const connectionReply = <E, R>(operation: string, effect: Effect.Effect<ExtensionConnectionObservation, E, R>) =>
  effect.pipe(
    Effect.flatMap((value) =>
      S.decodeUnknownEffect(S.toType(ExtensionConnection))(value).pipe(
        // The view decode establishes its opaque nested types. Carry that proof
        // to this exact observation without reading its properties a second time.
        Effect.flatMap(() =>
          S.decodeUnknownEffect(S.declare((observed: unknown): observed is ExtensionConnection => observed === value))(
            value
          )
        ),
        Effect.mapError((original) => carry(operation, original))
      )
    )
  );

/**
 * Adapts the native BrowserCookies service to completion replies without activating it.
 *
 * **Example** (Read the makeBrowserCookiesHandlers adapter)
 *
 * ```ts
 * import { makeBrowserCookiesHandlers } from "./BrowserCookiesRpc.layer.js";
 * void makeBrowserCookiesHandlers;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const makeBrowserCookiesHandlers = BrowserCookiesRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* BrowserCookies;
    const complete = yield* makeCompletionRpc();
    return BrowserCookiesRpcs.of({
      "BrowserCookies.ListInstalledBrowsers": (_payload, invocation) =>
        complete(invocation.headers, () => service.listInstalledBrowsers, "cookie", {
          channel: "browserCookies.listInstalledBrowsers",
          kind: "decorator",
        }),
      "BrowserCookies.GetExtensionConnection": (_payload, invocation) =>
        complete.mapped(
          invocation.headers,
          () => service.getExtensionConnection,
          "cookie",
          (value) => connectionReply("getExtensionConnection", Effect.succeed(value)),
          { channel: "browserCookies.getExtensionConnection", kind: "decorator" }
        ),
      "BrowserCookies.SetExtensionSourceOrder": ({ sourceIds }, invocation) =>
        complete.mapped(
          invocation.headers,
          () => service.setExtensionSourceOrder(sourceIds),
          "cookie",
          (value) => connectionReply("setExtensionSourceOrder", Effect.succeed(value)),
          { channel: "browserCookies.setExtensionSourceOrder", kind: "decorator" }
        ),
      "BrowserCookies.RemoveExtensionSource": ({ sourceId }, invocation) =>
        complete.mapped(
          invocation.headers,
          () => service.removeExtensionSource(sourceId),
          "cookie",
          (value) => connectionReply("removeExtensionSource", Effect.succeed(value)),
          { channel: "browserCookies.removeExtensionSource", kind: "decorator" }
        ),
      "BrowserCookies.InspectCookieHealth": ({ input }, invocation) =>
        complete(invocation.headers, () => service.inspectCookieHealth(input), "cookie"),
      "BrowserCookies.GetBrowserProfilePath": ({ browser }, invocation) =>
        complete(
          invocation.headers,
          () => service.getBrowserProfilePath(typeof browser === "string" ? browser : ""),
          "cookie",
          { channel: "browserCookies.getBrowserProfilePath", kind: "decorator" }
        ),
      "BrowserCookies.ValidateBrowserProfilePath": ({ browser, profilePath }, invocation) =>
        complete(
          invocation.headers,
          () => service.validateBrowserProfilePath(typeof browser === "string" ? browser : "", profilePath),
          "cookie",
          { channel: "browserCookies.validateBrowserProfilePath", kind: "decorator" }
        ),
    });
  })
);
