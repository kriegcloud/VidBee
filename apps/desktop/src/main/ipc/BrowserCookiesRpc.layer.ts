import * as Effect from "effect/Effect";
import { BrowserCookiesRpcs } from "../../shared/BrowserCookies.rpc.js";
import { BrowserCookies } from "../lib/BrowserCookies.service.js";
import { makeCompletionRpc } from "./CompletionRpc.layer.js";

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
        complete(invocation.headers, () => service.listInstalledBrowsers, "cookie"),
      "BrowserCookies.GetExtensionConnection": (_payload, invocation) =>
        complete(invocation.headers, () => service.getExtensionConnection, "cookie"),
      "BrowserCookies.SetExtensionSourceOrder": ({ sourceIds }, invocation) =>
        complete(invocation.headers, () => service.setExtensionSourceOrder(sourceIds), "cookie"),
      "BrowserCookies.RemoveExtensionSource": ({ sourceId }, invocation) =>
        complete(invocation.headers, () => service.removeExtensionSource(sourceId), "cookie"),
      "BrowserCookies.InspectCookieHealth": ({ input }, invocation) =>
        complete(invocation.headers, () => service.inspectCookieHealth(input), "cookie"),
      "BrowserCookies.GetBrowserProfilePath": ({ browser }, invocation) =>
        complete(
          invocation.headers,
          () => service.getBrowserProfilePath(typeof browser === "string" ? browser : ""),
          "cookie"
        ),
      "BrowserCookies.ValidateBrowserProfilePath": ({ browser, profilePath }, invocation) =>
        complete(
          invocation.headers,
          () => service.validateBrowserProfilePath(typeof browser === "string" ? browser : "", profilePath),
          "cookie"
        ),
    });
  })
);
