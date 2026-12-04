import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { CookieHealth } from "@vidbee/downloader-core/Cookie.model";
import type { DownloadRuntimeSettings } from "@vidbee/downloader-core/Download.model";
import type * as Effect from "effect/Effect";
import type { ExtensionCookieConnection } from "../../shared/extension-cookies.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/ExtensionCookies.service");

/**
 * Internal extension observation before transport validation. Keep the borrowed
 * provider object and defer its field reads to the consumer's original boundary.
 * @category type-level
 * @since 0.0.0
 */
export type ExtensionConnectionObservation = ExtensionCookieConnection;

/**
 * Cookie bridge beyond the browser RPC: settings overlay, connect, wait, fulfil and clear. HTTP envelopes stay in the legacy adapter.
 *
 * **Example** (Read the extension-cookie contract)
 *
 * ```ts
 * import { ExtensionCookies } from "./ExtensionCookies.service.js"
 * void ExtensionCookies
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class ExtensionCookies extends Context.Service<
  ExtensionCookies,
  {
    readonly connection: Effect.Effect<ExtensionConnectionObservation, MainFailure>;
    readonly setOrder: (sourceIds: ReadonlyArray<string>) => Effect.Effect<ExtensionConnectionObservation, MainFailure>;
    readonly remove: (sourceId: string) => Effect.Effect<ExtensionConnectionObservation, MainFailure>;
    readonly health: Effect.Effect<CookieHealth | null, MainFailure>;
    readonly applySettings: (
      url: string,
      settings?: DownloadRuntimeSettings
    ) => Effect.Effect<DownloadRuntimeSettings | undefined, MainFailure>;
    readonly clear: Effect.Effect<void, MainFailure>;
    readonly connect: (input: { readonly origin: string; readonly token: string }) => Effect.Effect<void, MainFailure>;
    readonly waitForCookies: (url: string) => Effect.Effect<Uint8Array | null, MainFailure>;
    readonly fulfil: (body: Uint8Array) => Effect.Effect<void, MainFailure>;
  }
>()($I`ExtensionCookies`) {}
