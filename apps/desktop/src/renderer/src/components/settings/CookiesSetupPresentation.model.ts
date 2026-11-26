import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as Record from "effect/Record";
import type { CookieHealth } from "@vidbee/downloader-core/cookie-setup";

/**
 * Translation callback used by cookie setup presentation helpers.
 *
 * **Example** (Echo key)
 *
 * ```ts
 * import type { CookiesTranslateFn } from "./CookiesSetupPresentation.model.js"
 * const t: CookiesTranslateFn = (key) => key
 * t("settings.cookiesSetup.statusOk") // => "settings.cookiesSetup.statusOk"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type CookiesTranslateFn = (key: string, options?: Record<string, string>) => string;

const present = (value: string | undefined): value is string => Boolean(value);

/**
 * Shared settings label for a cookie browser id.
 *
 * **Example** (None option)
 *
 * ```ts
 * import { cookieBrowserLabel } from "./CookiesSetupPresentation.model.js"
 * cookieBrowserLabel("none", (key) => key) // => "settings.none"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookieBrowserLabel: {
  (browser: string, t: CookiesTranslateFn): string;
  (t: CookiesTranslateFn): (browser: string) => string;
} = dual(2, (browser: string, t: CookiesTranslateFn): string => {
  if (!present(browser) || browser === "none") return t("settings.none");
  return t(`settings.browserOptions.${browser}`);
});

/**
 * Status badge label for the current cookie health.
 *
 * **Example** (Expired cookies)
 *
 * ```ts
 * import { cookieHealthBadgeLabel } from "./CookiesSetupPresentation.model.js"
 * void cookieHealthBadgeLabel
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookieHealthBadgeLabel: {
  (health: CookieHealth, t: CookiesTranslateFn): string;
  (t: CookiesTranslateFn): (health: CookieHealth) => string;
} = dual(2, (health: CookieHealth, t: CookiesTranslateFn): string => {
  const labelByStatus: Record<CookieHealth["status"], string> = {
    ok: "settings.cookiesSetup.statusOk",
    expired: "settings.cookiesSetup.statusExpired",
    empty: "settings.cookiesSetup.statusEmpty",
    invalid: "settings.cookiesSetup.statusInvalid",
    unconfigured: "settings.cookiesSetup.statusNotConfigured",
  };
  return t(
    typeof health.status === "string" && Record.has(labelByStatus, health.status)
      ? labelByStatus[health.status]
      : "settings.cookiesSetup.statusNotConfigured"
  );
});

/**
 * Badge variant for the current cookie health status.
 *
 * **Example** (Invalid cookies)
 *
 * ```ts
 * import { cookieHealthBadgeVariant } from "./CookiesSetupPresentation.model.js"
 * void cookieHealthBadgeVariant
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookieHealthBadgeVariant = (health: CookieHealth): "default" | "destructive" | "outline" => {
  if (health.status === "ok") return "default";
  if (health.status === "expired" || health.status === "invalid") return "destructive";
  return "outline";
};

const cookiesSourceLabelBody = (
  health: CookieHealth,
  extensionBrowser: string | undefined,
  t: CookiesTranslateFn
): string => {
  if (health.source === "extension") {
    const browser = health.browser ?? extensionBrowser;
    return present(browser)
      ? t("settings.cookiesSetup.statusUsingExtension", {
          browser: cookieBrowserLabel(browser, t),
        })
      : t("settings.cookiesSetup.extensionTitle");
  }
  if (health.source === "browser" && present(health.browser)) {
    return t("settings.cookiesSetup.statusUsingBrowser", {
      browser: cookieBrowserLabel(health.browser, t),
    });
  }
  if (health.source === "file") {
    return t("settings.cookiesSetup.statusUsingFile");
  }
  return t("settings.cookiesSetup.statusNotConfigured");
};

/**
 * Label for the cookie source the next download will use.
 *
 * **Example** (Extension bridge)
 *
 * ```ts
 * import { cookiesSourceLabel } from "./CookiesSetupPresentation.model.js"
 * void cookiesSourceLabel
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookiesSourceLabel: {
  (health: CookieHealth, extensionBrowser: string | undefined, t: CookiesTranslateFn): string;
  (extensionBrowser: string | undefined, t: CookiesTranslateFn): (health: CookieHealth) => string;
} = dual(3, cookiesSourceLabelBody);

const cookiesHealthDescriptionBody = (health: CookieHealth, t: CookiesTranslateFn): string => {
  if (health.status === "unconfigured") {
    return t("settings.cookiesSetup.statusNotConfiguredHint");
  }
  if (health.source === "extension") {
    if (health.status === "empty") {
      return t("settings.cookiesSetup.healthEmptyExtension");
    }
    return t("settings.cookiesSetup.healthOkExtension", {
      browser: cookieBrowserLabel(health.browser ?? "", t),
    });
  }
  if (health.status === "expired") {
    return t("settings.cookiesSetup.healthExpired");
  }
  if (health.status === "empty") {
    return t("settings.cookiesSetup.healthEmpty");
  }
  if (health.status === "invalid") {
    if (health.reason === "unsupported-browser") {
      return t("settings.cookiesSetup.healthUnsupportedBrowser");
    }
    if (health.source === "file") {
      return t("settings.cookiesSetup.healthInvalidFile");
    }
    if (health.reason === "macos-files-permission") {
      return t("settings.cookiesSetup.healthMacosFilesPermission");
    }
    if (health.reason === "missing-cookie-db") {
      return t("settings.cookiesSetup.profileMissingDb");
    }
    return t("settings.cookiesSetup.healthInvalidBrowser");
  }
  if (health.source === "browser" && present(health.browser)) {
    return t("settings.cookiesSetup.healthOkBrowser", {
      browser: cookieBrowserLabel(health.browser, t),
    });
  }
  if (health.sites.length > 0) {
    return t("settings.cookiesSetup.healthOkFile", {
      sites: Arr.join(
        Arr.map(health.sites, (site) => site.label),
        ", "
      ),
    });
  }
  return t("settings.cookiesSetup.healthOkFileGeneric");
};

/**
 * Human-readable explanation of the current cookie source.
 *
 * **Example** (Unconfigured)
 *
 * ```ts
 * import { cookiesHealthDescription } from "./CookiesSetupPresentation.model.js"
 * void cookiesHealthDescription
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookiesHealthDescription: {
  (health: CookieHealth, t: CookiesTranslateFn): string;
  (t: CookiesTranslateFn): (health: CookieHealth) => string;
} = dual(2, cookiesHealthDescriptionBody);
