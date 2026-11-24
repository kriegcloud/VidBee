import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { makeBrowserCookieSession } from "./BrowserCookies.atoms.js";
import { makeDownloadLedger } from "./DownloadLedger.model.js";
import { makeMetadataSession } from "./Metadata.atoms.js";
import type { BrowserCookieSession } from "./BrowserCookies.atoms.js";
import type { DownloadLedger } from "./DownloadLedger.model.js";
import type { MetadataSession } from "./Metadata.atoms.js";

const $I = $DesktopId.create("renderer/src/store/RendererDownloads.service");

/**
 * Owns the one download ledger, the metadata session and the cookie session. Jotai atoms only project it.
 *
 * **Example** (Read the ledger from the service)
 *
 * ```ts
 * import { RendererDownloads } from "./RendererDownloads.service.js"
 * import * as Effect from "effect/Effect"
 * export const generations = RendererDownloads.use((session) => Effect.sync(() => session.ledger.recordsGeneration))
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class RendererDownloads extends Context.Service<
  RendererDownloads,
  {
    readonly cookies: BrowserCookieSession;
    readonly ledger: DownloadLedger;
    readonly metadata: MetadataSession;
  }
>()($I`RendererDownloads`) {}

/**
 * Builds the sessions this layer owns. Callers bind the result into the Jotai projection explicitly.
 *
 * **Example** (Build the download session layer)
 *
 * ```ts
 * import { layer } from "./RendererDownloads.service.js"
 * export const session = layer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(
  RendererDownloads,
  Effect.sync(() =>
    RendererDownloads.of({
      ledger: makeDownloadLedger(),
      metadata: makeMetadataSession(),
      cookies: makeBrowserCookieSession(),
    })
  )
);
