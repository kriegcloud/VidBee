import * as C from "@vidbee/downloader-core/Cookie.model";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import { DeliveryError } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { Completion } from "../renderer/src/transport/DocumentDelivery.model.js";
import { RpcArray } from "../renderer/src/transport/RpcField.model.js";
import { RpcObserved } from "../renderer/src/transport/RpcObservation.model.js";
import { DownloadsFailure, ExtensionConnection, Validation } from "./Downloads.model.js";

/**
 * Declares the frozen RPC surface for installed browser and cookie-source operations; share this group between handler layers and clients to keep payload, completion and stream contracts aligned.
 *
 * **Example** (Use BrowserCookiesRpcs with its owner)
 *
 * ```ts
 * import { BrowserCookiesRpcs } from "./BrowserCookies.rpc.js"
 * import * as RpcClient from "effect/rpc/RpcClient"
 * export const make = RpcClient.make(BrowserCookiesRpcs);
 * // Provide the document-owned RpcClient.Protocol and run make in the client scope.
 * // The resulting typed client exposes only this capability group's declared commands.
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const BrowserCookiesRpcs = RpcGroup.make(
  Rpc.make("BrowserCookies.ListInstalledBrowsers", {
    success: Completion({ success: RpcArray(C.InstalledCookieBrowser).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("BrowserCookies.GetExtensionConnection", {
    success: Completion({ success: ExtensionConnection.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("BrowserCookies.SetExtensionSourceOrder", {
    payload: { sourceIds: RpcArray(S.String) },
    success: Completion({ success: ExtensionConnection.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("BrowserCookies.RemoveExtensionSource", {
    payload: { sourceId: S.String },
    success: Completion({ success: ExtensionConnection.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("BrowserCookies.InspectCookieHealth", {
    payload: { input: S.Struct({ browser: S.String, profile: S.String, cookiesPath: S.String }) },
    success: Completion({ success: C.CookieHealth.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("BrowserCookies.GetBrowserProfilePath", {
    payload: { browser: S.String },
    success: Completion({ success: S.String.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("BrowserCookies.ValidateBrowserProfilePath", {
    payload: { browser: S.String, profilePath: S.String },
    success: Completion({ success: Validation.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  })
);
