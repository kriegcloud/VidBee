import { CookieSetupFailureKind } from "@vidbee/downloader-core/Cookie.model";
import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as S from "effect/Schema";
import { BrowserCookiesRpcs } from "../../../shared/BrowserCookies.rpc.js";
import { DesktopRpcClient } from "../transport/ElectronRpcClient.layer.js";
import { acknowledgeCommand, acknowledgementFailure } from "./Downloads.atoms.js";

const $Cookies = $DesktopId.create("renderer/src/store/BrowserCookies.atoms");

/**
 * Names the extension-connection read.
 *
 * **Example** (Accept the connection command)
 *
 * ```ts
 * import { ExtensionConnectionProcedure } from "./BrowserCookies.atoms.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(ExtensionConnectionProcedure)("BrowserCookies.GetExtensionConnection");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ExtensionConnectionProcedure = LiteralKit(["BrowserCookies.GetExtensionConnection"]);

/**
 * One cookie-setup prompt. `downloadId` is omitted when the prompt is not tied to a task.
 *
 * **Example** (Build a prompt without a download id)
 *
 * ```ts
 * import { CookieSetupRequest } from "./BrowserCookies.atoms.js"
 * export const request = CookieSetupRequest.make({ failureKind: "needed" });
 * request.failureKind // => "needed"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class CookieSetupRequest extends S.Class<CookieSetupRequest, { readonly brand: unique symbol }>(
  $Cookies`CookieSetupRequest`
)(
  {
    downloadId: S.String.pipe(S.optional),
    failureKind: CookieSetupFailureKind,
  },
  $Cookies.annoteClass("CookieSetupRequest", {
    description: "Cookie setup prompt requested by a download failure.",
  })
) {}

/**
 * Document-owned cookie prompt state. The request starts null and the auto-prompt flag starts false.
 *
 * **Example** (Read the initial prompt)
 *
 * ```ts
 * import { makeBrowserCookieAtoms } from "./BrowserCookies.atoms.js"
 * import * as AtomRegistry from "effect/reactivity/AtomRegistry"
 * export const registry = AtomRegistry.make();
 * export const atoms = makeBrowserCookieAtoms();
 * registry.get(atoms.request) // => null
 * registry.dispose()
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const makeBrowserCookieAtoms = () => ({
  request: Atom.make<CookieSetupRequest | null>(null).pipe(Atom.keepAlive),
  autoPrompted: Atom.make(false).pipe(Atom.keepAlive),
});

/**
 * Reads the extension connection through the document client. The reply is exposed only after its cuts.
 *
 * **Example** (Name the connection command)
 *
 * ```ts
 * import { readExtensionConnection, ExtensionConnectionProcedure } from "./BrowserCookies.atoms.js"
 * export const procedure = ExtensionConnectionProcedure.literals[0];
 * void readExtensionConnection
 * procedure // => "BrowserCookies.GetExtensionConnection"
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const readExtensionConnection = Effect.fn("BrowserCookies.readExtensionConnection")(function* () {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(BrowserCookiesRpcs);
  return yield* acknowledgeCommand(
    client["BrowserCookies.GetExtensionConnection"]().pipe(Effect.mapError((error) => acknowledgementFailure(error)))
  );
});
