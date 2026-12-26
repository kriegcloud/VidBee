import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";
import * as Record from "effect/Record";
import type { getCookieSetupFailureKind } from "@vidbee/downloader-core/cookie-setup";

/**
 * Translation keys of the texts about browser cookies.
 *
 * **Example** (Reject other keys)
 *
 * ```ts
 * import { CookieSetupGuidance } from "./DownloadParseError.model.js"
 * import * as S from "effect/Schema"
 * S.is(CookieSetupGuidance)("download.title") // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CookieSetupGuidance = LiteralKit([
  "download.cookiesSetupMacFiles",
  "download.cookiesSetupLocked",
  "download.cookiesSetupDecrypt",
  "download.cookiesSetupFileInvalid",
  "download.cookiesSetupKeyring",
  "download.cookiesSetupStale",
  "download.cookiesSetupNeeded",
]);

type CookieGuidanceKey = typeof CookieSetupGuidance.Type;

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
  <A>(kind: CookieFailureKind, t: (key: CookieGuidanceKey) => A): A;
  <A>(t: (key: CookieGuidanceKey) => A): (kind: CookieFailureKind) => A;
} = dual(2, <A>(kind: CookieFailureKind, t: (key: CookieGuidanceKey) => A): A => {
  const keyByKind: Record<CookieFailureKind, CookieGuidanceKey> = {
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
