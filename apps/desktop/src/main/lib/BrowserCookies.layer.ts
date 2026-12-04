import { unconfiguredCookieHealth } from "@vidbee/downloader-core/cookie-setup";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { Validation } from "../../shared/Downloads.model.js";
import {
  browserProfilePath,
  inspectBrowserCookieAccess,
  inspectCookiesFileHealth,
  listInstalledBrowsers,
  validateBrowserProfile,
} from "./BrowserCookieFiles.driver.js";
import { BrowserCookies } from "./BrowserCookies.service.js";
import { ExtensionCookies } from "./ExtensionCookies.service.js";
import { tryLegacySync } from "./LegacyRejection.driver.js";
import { carry } from "./MediaFiles.driver.js";
import type { CookieHealth } from "@vidbee/downloader-core/Cookie.model";
import type { ExtensionConnection } from "../../shared/Downloads.model.js";
import type { BrowserCookieFiles } from "./BrowserCookieFiles.driver.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Borrowed selected extension methods; cookie health retains its unchanged legacy recovery contract.
 * @category type-level
 * @since 0.0.0
 */
export interface BrowserCookiesConnection {
  readonly connection: BrowserCookies["Service"]["getExtensionConnection"];
  readonly health: ExtensionCookies["Service"]["health"];
  readonly remove: BrowserCookies["Service"]["removeExtensionSource"];
  readonly setOrder: BrowserCookies["Service"]["setExtensionSourceOrder"];
}

const attempt =
  (operation: string) =>
  <A>(run: () => A): Effect.Effect<A, MainFailure> =>
    Effect.try({ try: run, catch: (original) => carry(operation, original) });
const validationOf = (result: { readonly reason?: string; readonly valid: boolean }) =>
  result.reason === undefined ? Validation.make({ valid: result.valid }) : Validation.make(result);

const fromOwners = <R>(files: BrowserCookieFiles, connection: Effect.Effect<BrowserCookiesConnection, never, R>) => {
  const make = Effect.fnUntraced(function* () {
    const extension = yield* connection;
    const inspect = Effect.fnUntraced(function* (input: {
      readonly browser?: string | null | undefined;
      readonly cookiesPath?: string | null | undefined;
      readonly profile?: string | null | undefined;
    }) {
      const extensionHealth = yield* extension.health;
      const hasExtension = Boolean(extensionHealth);
      if (hasExtension && extensionHealth !== null) return extensionHealth;
      const cookiesPath = Str.trim(input.cookiesPath ?? "");
      if (cookiesPath.length > 0)
        return yield* attempt("inspectCookieHealth")(() => inspectCookiesFileHealth(files, cookiesPath));
      const browser = Str.trim(input.browser ?? "");
      if (browser.length === 0 || browser === "none") return unconfiguredCookieHealth();
      return yield* attempt("inspectCookieHealth")(() =>
        inspectBrowserCookieAccess(files, browser, input.profile ?? "")
      );
    });
    return BrowserCookies.of({
      getBrowserProfilePath: Effect.fnUntraced(function* (browser: string) {
        return yield* tryLegacySync({
          operation: "getBrowserProfilePath",
          body: () => browserProfilePath(files, browser),
        });
      }),
      getExtensionConnection: extension.connection,
      inspectCookieHealth: inspect,
      listInstalledBrowsers: tryLegacySync({
        operation: "listInstalledBrowsers",
        body: () => listInstalledBrowsers(files),
      }),
      removeExtensionSource: extension.remove,
      setExtensionSourceOrder: extension.setOrder,
      validateBrowserProfilePath: Effect.fnUntraced(function* (browser: string, profilePath: string) {
        return yield* tryLegacySync({
          operation: "validateBrowserProfilePath",
          body: () => validationOf(validateBrowserProfile(files, browser, profilePath)),
        });
      }),
    });
  });
  return Layer.effect(BrowserCookies, make());
};

/**
 * Browser cookie owner. Profile reads come from the injected file driver, and extension health comes from the shared cookie bridge.
 *
 * **Example** (Build the browser cookie layer)
 *
 * ```ts
 * import { browserCookiesLayer } from "./BrowserCookies.layer.js"
 * browserCookiesLayer.name // => "browserCookiesLayer"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const browserCookiesLayer = (files: BrowserCookieFiles) => fromOwners(files, ExtensionCookies);

/**
 * Borrows the existing extension connection owner without allocating a session table.
 * **Example** (Read the borrowed-owner constructor)
 * ```ts
 * import { browserCookiesOwnersLayer } from "./BrowserCookies.layer.js";
 * void browserCookiesOwnersLayer;
 * ```
 * @category layers
 * @since 0.0.0
 */
export const browserCookiesOwnersLayer = (options: {
  readonly files: BrowserCookieFiles;
  readonly connection: BrowserCookiesConnection;
}) => fromOwners(options.files, Effect.succeed(options.connection));

/**
 * Empty profile paths remain successful strings. This alias keeps the health result visible to callers.
 *
 * @category type-level
 * @since 0.0.0
 */
export type BrowserCookieHealth = CookieHealth | ExtensionConnection;
