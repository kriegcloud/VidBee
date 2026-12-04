import { CookieSetupFailureKind } from "@vidbee/downloader-core/Cookie.model";
import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as S from "effect/Schema";
import { BrowserCookiesRpcs } from "../../../shared/BrowserCookies.rpc.js";
import { traceRendererCall } from "../../../shared/RendererTracePolicy.service.js";
import { DesktopRpcClient } from "../transport/ElectronRpcClient.layer.js";
import { acknowledgeCommand, acknowledgementFailure } from "./Downloads.atoms.js";
import type { ExtensionCookieConnection } from "../../../shared/extension-cookies.js";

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
export const ExtensionConnectionProcedure = LiteralKit(["BrowserCookies.GetExtensionConnection"]).pipe(
  $Cookies.annoteSchema("ExtensionConnectionProcedure", {
    description: "Extension-connection read.",
  })
);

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

const initialConnection = (): ExtensionCookieConnection => ({
  connected: false,
  sites: [],
  sources: [],
});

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
  request: Atom.make<Pick<CookieSetupRequest, "downloadId" | "failureKind"> | null>(null).pipe(Atom.keepAlive),
  autoPrompted: Atom.make(false).pipe(Atom.keepAlive),
  connection: Atom.make<ExtensionCookieConnection>(initialConnection()).pipe(Atom.keepAlive),
});

/**
 * One cookie registry. Prompt, auto-prompt guard and extension connection live here together.
 *
 * **Example** (Read the initial connection)
 *
 * ```ts
 * import { makeBrowserCookieSession } from "./BrowserCookies.atoms.js"
 * export const session = makeBrowserCookieSession();
 * session.readConnection().connected // => false
 * session.registry.dispose()
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const makeBrowserCookieSession = () => {
  const atoms = makeBrowserCookieAtoms();
  const registry = AtomRegistry.make();
  return {
    atoms,
    registry,
    readRequest: () => registry.get(atoms.request),
    writeRequest: (
      next: {
        readonly downloadId?: string;
        readonly failureKind: CookieSetupFailureKind;
      } | null
    ) => {
      if (next !== null) CookieSetupRequest.make(next);
      registry.set(atoms.request, next);
    },
    readAutoPrompted: () => registry.get(atoms.autoPrompted),
    writeAutoPrompted: (next: boolean) => {
      registry.set(atoms.autoPrompted, next);
    },
    readConnection: () => registry.get(atoms.connection),
    writeConnection: (next: ExtensionCookieConnection) => {
      registry.set(atoms.connection, next);
    },
  };
};

/**
 * Cookie prompt, guard and extension connection owned by one registry.
 *
 * @category models
 * @since 0.0.0
 */
export type BrowserCookieSession = ReturnType<typeof makeBrowserCookieSession>;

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
export const readExtensionConnection = Effect.fnUntraced(function* () {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(BrowserCookiesRpcs);
  return yield* acknowledgeCommand(
    client["BrowserCookies.GetExtensionConnection"]().pipe(Effect.mapError((error) => acknowledgementFailure(error)))
  );
}, traceRendererCall("BrowserCookies.readExtensionConnection"));
