import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { CookieHealth, InstalledCookieBrowser } from "@vidbee/downloader-core/Cookie.model";
import type * as Effect from "effect/Effect";
import type { Validation } from "../../shared/Downloads.model.js";
import type { ExtensionConnectionObservation } from "./ExtensionCookies.service.js";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/BrowserCookies.service");

/**
 * Native browser-cookie reads and preference writes. Empty profile paths remain successful strings.
 *
 * **Example** (Read the browser-cookie contract)
 *
 * ```ts
 * import { BrowserCookies } from "./BrowserCookies.service.js"
 * void BrowserCookies
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class BrowserCookies extends Context.Service<
  BrowserCookies,
  {
    readonly listInstalledBrowsers: Effect.Effect<
      ReadonlyArray<InstalledCookieBrowser>,
      MainFailure | LegacyOwnerRejection
    >;
    readonly getExtensionConnection: Effect.Effect<ExtensionConnectionObservation, MainFailure | LegacyOwnerRejection>;
    readonly setExtensionSourceOrder: (
      sourceIds: ReadonlyArray<string>
    ) => Effect.Effect<ExtensionConnectionObservation, MainFailure | LegacyOwnerRejection>;
    readonly removeExtensionSource: (
      sourceId: string
    ) => Effect.Effect<ExtensionConnectionObservation, MainFailure | LegacyOwnerRejection>;
    readonly inspectCookieHealth: (input: {
      readonly browser?: string | null | undefined;
      readonly profile?: string | null | undefined;
      readonly cookiesPath?: string | null | undefined;
    }) => Effect.Effect<CookieHealth, MainFailure>;
    readonly getBrowserProfilePath: (browser: string) => Effect.Effect<string, MainFailure | LegacyOwnerRejection>;
    readonly validateBrowserProfilePath: (
      browser: string,
      profilePath: string
    ) => Effect.Effect<Validation, MainFailure | LegacyOwnerRejection>;
  }
>()($I`BrowserCookies`) {}
