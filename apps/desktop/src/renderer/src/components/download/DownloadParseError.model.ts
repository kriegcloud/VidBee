import { dual } from "effect/Function";
import * as Record from "effect/Record";
import type { getCookieSetupFailureKind } from "@vidbee/downloader-core/cookie-setup";

type TranslateFn = (key: string) => string;

type CookieFailureKind = NonNullable<ReturnType<typeof getCookieSetupFailureKind>>;

/**
 * User-facing copy for a classified cookie setup failure.
 *
 * **Example** (Stale browser cookies)
 *
 * ```ts
 * import { cookieFailureGuidanceCopy } from "./DownloadParseError.model.js"
 * cookieFailureGuidanceCopy("stale", (key) => key) // => "download.cookiesSetupStale"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookieFailureGuidanceCopy: {
  (kind: CookieFailureKind, t: TranslateFn): string;
  (t: TranslateFn): (kind: CookieFailureKind) => string;
} = dual(2, (kind: CookieFailureKind, t: TranslateFn): string => {
  const keyByKind: Record<CookieFailureKind, string> = {
    "macos-files-permission": "download.cookiesSetupMacFiles",
    "browser-locked": "download.cookiesSetupLocked",
    "browser-decrypt": "download.cookiesSetupDecrypt",
    "file-invalid": "download.cookiesSetupFileInvalid",
    "linux-keyring": "download.cookiesSetupKeyring",
    stale: "download.cookiesSetupStale",
    needed: "download.cookiesSetupNeeded",
  };
  return t(typeof kind === "string" && Record.has(keyByKind, kind) ? keyByKind[kind] : "download.cookiesSetupNeeded");
});
