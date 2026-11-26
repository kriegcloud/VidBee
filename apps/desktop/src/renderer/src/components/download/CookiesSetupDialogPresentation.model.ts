import { dual } from "effect/Function";
import * as Record from "effect/Record";
import type { CookieSetupFailureKind } from "@vidbee/downloader-core/cookie-setup";

const cookiesSetupFailureKey: Record<CookieSetupFailureKind, string> = {
  "macos-files-permission": "download.cookiesSetupMacFiles",
  "browser-locked": "download.cookiesSetupLocked",
  "browser-decrypt": "download.cookiesSetupDecrypt",
  "file-invalid": "download.cookiesSetupFileInvalid",
  "linux-keyring": "download.cookiesSetupKeyring",
  stale: "download.cookiesSetupStale",
  needed: "download.cookiesSetupNeeded",
};

const cookiesSetupFailureDescriptionBody = (
  kind: CookieSetupFailureKind,
  t: (key: string, options?: Record<string, string>) => string
): string =>
  t(
    typeof kind === "string" && Record.has(cookiesSetupFailureKey, kind)
      ? cookiesSetupFailureKey[kind]
      : "download.cookiesSetupNeeded"
  );

/**
 * Dialog description for a classified cookie-setup failure.
 *
 * **Example** (Stale cookies)
 *
 * ```ts
 * import { cookiesSetupFailureDescription } from "./CookiesSetupDialogPresentation.model.js"
 * void cookiesSetupFailureDescription
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookiesSetupFailureDescription: {
  (kind: CookieSetupFailureKind, t: (key: string, options?: Record<string, string>) => string): string;
  (t: (key: string, options?: Record<string, string>) => string): (kind: CookieSetupFailureKind) => string;
} = dual(2, cookiesSetupFailureDescriptionBody);

/**
 * Whether the cookies dialog may offer a download retry action.
 *
 * **Example** (Ready health with a download id)
 *
 * ```ts
 * import { cookiesSetupDialogCanRetry } from "./CookiesSetupDialogPresentation.model.js"
 * cookiesSetupDialogCanRetry("id", true) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookiesSetupDialogCanRetry: {
  (downloadId: string | null | undefined, healthReady: boolean): boolean;
  (healthReady: boolean): (downloadId: string | null | undefined) => boolean;
} = dual(
  2,
  (downloadId: string | null | undefined, healthReady: boolean): boolean => Boolean(downloadId) && healthReady
);
