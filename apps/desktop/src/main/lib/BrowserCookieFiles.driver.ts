import { parseBrowserCookiesSetting } from "@vidbee/downloader-core/browser-cookies-setting";
import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";

const $I = $DesktopId.create("main/lib/BrowserCookieFiles.driver");

/**
 * Result of opening one cookie database. A denial is remembered when nothing else is readable.
 *
 * **Example** (Name the three probe results)
 *
 * ```ts
 * import { CookieDatabaseProbe } from "./BrowserCookieFiles.driver.js"
 * import * as S from "effect/Schema"
 * S.is(CookieDatabaseProbe)("denied") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CookieDatabaseProbe = LiteralKit(["denied", "missing", "ok"]).pipe(
  $I.annoteSchema("CookieDatabaseProbe", { description: "Cookie database open result." })
);
/**
 * Decoded cookie database probe.
 *
 * @category type-level
 * @since 0.0.0
 */
export type CookieDatabaseProbe = typeof CookieDatabaseProbe.Type;

import {
  getBrowserCookieDatabaseName,
  getBrowserCookieDatabaseRelativeSegments,
  getBrowserProfileBaseDirs,
  getBrowserProfileCandidates,
} from "@vidbee/downloader-core/cookie-browser-paths";
import {
  COOKIE_BROWSER_IDS,
  getMaxCookiesFileBytes,
  inspectNetscapeCookies,
  isBrowserCookieReadSupported,
  looksLikeNetscapeCookies,
  MACOS_BROWSER_COOKIE_PERMISSION_MESSAGE,
} from "@vidbee/downloader-core/cookie-setup";
import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { resolvePathWithHome } from "../utils/HomePath.service.js";
import { cookieSampleKind } from "./CookieSample.model.js";
import type { CookieHealth, InstalledCookieBrowser } from "@vidbee/downloader-core/cookie-setup";

/**
 * Filesystem observations for browser cookie profiles. Tests supply a fixture; production supplies Node.
 *
 * @category services
 * @since 0.0.0
 */
export interface BrowserCookieFiles {
  readonly exists: (target: string) => boolean;
  readonly home: string;
  readonly includesSeparator: (target: string) => boolean;
  readonly isAbsolute: (target: string) => boolean;
  readonly isDirectory: (target: string) => boolean;
  readonly join: (...parts: ReadonlyArray<string>) => string;
  readonly listDirectories: (target: string) => ReadonlyArray<string>;
  readonly now: () => number;
  readonly openRead: (target: string) => CookieDatabaseProbe;
  readonly platform: string;
  readonly readSample: (target: string) => { readonly head: Uint8Array; readonly size: number } | undefined;
  readonly readText: (target: string) => string | undefined;
}

/**
 * True when a filesystem error is a permission denial.
 *
 * **Example** (Recognize a permission denial)
 *
 * ```ts
 * import { isFsPermissionDenied } from "./BrowserCookieFiles.driver.js"
 * isFsPermissionDenied({ code: "EACCES" }) // => true
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const isFsPermissionDenied = (error: unknown): boolean => {
  if (error === null || error === undefined || typeof error !== "object" || !("code" in error)) return false;
  const code = String(error.code);
  return code === "EACCES" || code === "EPERM";
};

const hostOf = (files: BrowserCookieFiles) => ({
  home: () => files.home,
  join: (...parts: ReadonlyArray<string>) => files.join(...parts),
});
const present = (value: string | undefined): value is string => value !== undefined && value.length > 0;
const normalizeProfileInput = (value: string): string => Str.replace(/^['"]|['"]$/g, "")(Str.trim(value));
const pickFirstDirectory = (files: BrowserCookieFiles, paths: ReadonlyArray<string>): string => {
  for (const candidate of paths) if (files.isDirectory(candidate)) return candidate;
  return "";
};
const findFirefoxProfilePath = (files: BrowserCookieFiles, profilesDir: string): string => {
  if (!files.isDirectory(profilesDir)) return "";
  const entries = [...files.listDirectories(profilesDir)].sort((left, right) => Str.localeCompare(right)(left));
  const preferred =
    Option.getOrUndefined(Arr.findFirst(entries, (name) => Str.endsWith(".default-release")(name))) ??
    Option.getOrUndefined(Arr.findFirst(entries, (name) => Str.endsWith(".default")(name))) ??
    entries[0];
  return present(preferred) ? files.join(profilesDir, preferred) : "";
};

/**
 * Probe cookie database candidates in order. The first readable file wins; a denial is remembered.
 *
 * **Example** (Stop at the first readable database)
 *
 * ```ts
 * import { probeCookieDatabasePaths } from "./BrowserCookieFiles.driver.js"
 * probeCookieDatabasePaths.name // => "probeCookieDatabasePaths"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const probeCookieDatabasePaths: {
  (files: Pick<BrowserCookieFiles, "openRead">, cookieDbPaths: ReadonlyArray<string>): CookieDatabaseProbe;
  (cookieDbPaths: ReadonlyArray<string>): (files: Pick<BrowserCookieFiles, "openRead">) => CookieDatabaseProbe;
} = dual(
  2,
  (files: Pick<BrowserCookieFiles, "openRead">, cookieDbPaths: ReadonlyArray<string>): CookieDatabaseProbe => {
    let sawPermissionDenied = false;
    for (const cookieDbPath of cookieDbPaths) {
      const probe = files.openRead(cookieDbPath);
      if (probe === "ok") return "ok";
      if (probe === "denied") sawPermissionDenied = true;
    }
    return sawPermissionDenied ? "denied" : "missing";
  }
);

const resolveBrowserProfileDirectoryData = (files: BrowserCookieFiles, browser: string, profile: string): string => {
  const platform = files.platform;
  const home = files.home;
  const normalizedInput = normalizeProfileInput(profile);
  const resolvedInput = resolvePathWithHome(normalizedInput, hostOf(files));
  if (present(resolvedInput) && files.isDirectory(resolvedInput)) return resolvedInput;
  if (browser === "firefox") {
    const profilesDir = getBrowserProfileBaseDirs(platform, home, browser)[0];
    let firefoxProfile = "";
    try {
      firefoxProfile = present(profilesDir) ? findFirefoxProfilePath(files, profilesDir) : "";
    } catch {
      // The access probe catches Firefox enumeration failures; profile discovery does not.
    }
    if (present(firefoxProfile)) return firefoxProfile;
  }
  if (present(normalizedInput)) {
    for (const baseDir of getBrowserProfileBaseDirs(platform, home, browser)) {
      const candidate = files.join(baseDir, normalizedInput);
      if (files.isDirectory(candidate)) return candidate;
    }
  }
  return pickFirstDirectory(files, getBrowserProfileCandidates(platform, home, browser));
};

/**
 * Resolve a stored profile name or path without reading the owner's home.
 *
 * **Example** (Keep the resolver named)
 *
 * ```ts
 * import { resolveBrowserProfileDirectory } from "./BrowserCookieFiles.driver.js"
 * resolveBrowserProfileDirectory.name // => "resolveBrowserProfileDirectory"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveBrowserProfileDirectory: {
  (files: BrowserCookieFiles, browser: string, profile: string): string;
  (browser: string, profile: string): (files: BrowserCookieFiles) => string;
} = dual(3, resolveBrowserProfileDirectoryData);

/**
 * Absolute cookie database paths inside a resolved profile directory.
 *
 * **Example** (Name the database path helper)
 *
 * ```ts
 * import { browserCookieDatabasePaths } from "./BrowserCookieFiles.driver.js"
 * browserCookieDatabasePaths.name // => "browserCookieDatabasePaths"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const browserCookieDatabasePaths: {
  (files: BrowserCookieFiles, browser: string, profileDir: string): ReadonlyArray<string>;
  (browser: string, profileDir: string): (files: BrowserCookieFiles) => ReadonlyArray<string>;
} = dual(
  3,
  (files: BrowserCookieFiles, browser: string, profileDir: string): ReadonlyArray<string> =>
    Arr.map(getBrowserCookieDatabaseRelativeSegments(browser), (segments) => files.join(profileDir, ...segments))
);

const browserHealth = (
  browser: string,
  reason: "macos-files-permission" | "missing-cookie-db" | "missing-profile" | "unsupported-browser" | undefined,
  status: "invalid" | "ok"
): CookieHealth =>
  reason === undefined
    ? { browser, source: "browser", status, sites: [] }
    : { browser, reason, source: "browser", status, sites: [] };

const inspectBrowserCookieAccessData = (files: BrowserCookieFiles, browser: string, profile: string): CookieHealth => {
  const platform = files.platform;
  if (!isBrowserCookieReadSupported(platform, browser)) return browserHealth(browser, "unsupported-browser", "invalid");
  const resolvedProfile = resolveBrowserProfileDirectory(files, browser, profile);
  if (!present(resolvedProfile)) return browserHealth(browser, "missing-profile", "invalid");
  const probe = probeCookieDatabasePaths(files, browserCookieDatabasePaths(files, browser, resolvedProfile));
  if (probe === "ok") return browserHealth(browser, undefined, "ok");
  if (probe === "denied" && platform === "darwin") return browserHealth(browser, "macos-files-permission", "invalid");
  return browserHealth(browser, "missing-cookie-db", "invalid");
};

/**
 * Inspect whether a browser profile can be read. The caller supplies every path observation.
 *
 * **Example** (Reject an unsupported browser before any probe)
 *
 * ```ts
 * import { inspectBrowserCookieAccess } from "./BrowserCookieFiles.driver.js"
 * inspectBrowserCookieAccess.name // => "inspectBrowserCookieAccess"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const inspectBrowserCookieAccess: {
  (files: BrowserCookieFiles, browser: string, profile: string): CookieHealth;
  (browser: string, profile: string): (files: BrowserCookieFiles) => CookieHealth;
} = dual(3, inspectBrowserCookieAccessData);

/**
 * Build the classifiable macOS cookie error.
 *
 * **Example** (Name the blocked browser)
 *
 * ```ts
 * import * as Str from "effect/String"
 * import { formatMacosBrowserCookiePermissionError } from "./BrowserCookieFiles.driver.js"
 * Str.includes("chrome cookies database")(formatMacosBrowserCookiePermissionError("chrome")) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const formatMacosBrowserCookiePermissionError = (browser?: string): string => {
  const trimmed = browser === undefined ? "" : Str.trim(browser);
  const label = trimmed.length > 0 && browser !== "none" && browser !== undefined ? browser : "browser";
  return `ERROR: could not find ${label} cookies database\n${MACOS_BROWSER_COOKIE_PERMISSION_MESSAGE}`;
};

const probeConfiguredBrowserCookieAccessData = (
  files: BrowserCookieFiles,
  browserForCookies: string | undefined
): string | null => {
  if (files.platform !== "darwin") return null;
  const { browser, profile } = parseBrowserCookiesSetting(browserForCookies);
  if (browser === undefined || browser.length === 0 || browser === "none") return null;
  const health = inspectBrowserCookieAccess(files, browser, profile);
  if (health.reason === "macos-files-permission") return formatMacosBrowserCookiePermissionError(health.browser);
  return null;
};

/**
 * Probe the configured browser source. Only a macOS Files & Folders denial returns text.
 *
 * **Example** (Ignore non-macOS hosts)
 *
 * ```ts
 * import { probeConfiguredBrowserCookieAccess } from "./BrowserCookieFiles.driver.js"
 * probeConfiguredBrowserCookieAccess.name // => "probeConfiguredBrowserCookieAccess"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const probeConfiguredBrowserCookieAccess: {
  (files: BrowserCookieFiles, browserForCookies: string | undefined): string | null;
  (browserForCookies: string | undefined): (files: BrowserCookieFiles) => string | null;
} = dual(2, probeConfiguredBrowserCookieAccessData);

/**
 * Detect installed browsers that have a profile directory.
 *
 * **Example** (Name the installed-browser scan)
 *
 * ```ts
 * import { listInstalledBrowsers } from "./BrowserCookieFiles.driver.js"
 * listInstalledBrowsers.name // => "listInstalledBrowsers"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const listInstalledBrowsers = (files: BrowserCookieFiles): Array<InstalledCookieBrowser> => {
  const platform = files.platform;
  const home = files.home;
  const installed: Array<InstalledCookieBrowser> = [];
  for (const browser of COOKIE_BROWSER_IDS) {
    const baseDirs = getBrowserProfileBaseDirs(platform, home, browser);
    if (!Arr.some(baseDirs, (dir) => files.isDirectory(dir))) continue;
    installed.push({ id: browser, supported: isBrowserCookieReadSupported(platform, browser) });
  }
  return installed;
};

const browserProfilePathData = (files: BrowserCookieFiles, browser: string): string => {
  const hasBrowser = Boolean(browser);
  if (!hasBrowser || browser === "none") return "";
  const home = files.home;
  const platform = files.platform;
  const candidates = getBrowserProfileCandidates(platform, home, browser);
  if (browser === "firefox") {
    const profilesDir = getBrowserProfileBaseDirs(platform, home, browser)[0];
    const profilePath = present(profilesDir) ? findFirefoxProfilePath(files, profilesDir) : "";
    return present(profilePath) ? profilePath : pickFirstDirectory(files, candidates);
  }
  return pickFirstDirectory(files, candidates);
};

/**
 * Resolve the default profile path. An unknown browser returns an empty string.
 *
 * **Example** (Name the profile path helper)
 *
 * ```ts
 * import { browserProfilePath } from "./BrowserCookieFiles.driver.js"
 * browserProfilePath.name // => "browserProfilePath"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const browserProfilePath: {
  (files: BrowserCookieFiles, browser: string): string;
  (browser: string): (files: BrowserCookieFiles) => string;
} = dual(2, browserProfilePathData);

const validateBrowserProfileData = (
  files: BrowserCookieFiles,
  browser: string,
  profilePath: string
): { readonly reason?: string; readonly valid: boolean } => {
  const hasBrowser = Boolean(browser);
  if (!hasBrowser || browser === "none") return { valid: false, reason: "browserUnsupported" };
  const normalizedInput = normalizeProfileInput(profilePath);
  if (normalizedInput.length === 0) return { valid: false, reason: "empty" };
  const resolvedInput = resolvePathWithHome(normalizedInput, hostOf(files));
  if (present(resolvedInput) && files.isDirectory(resolvedInput)) {
    const cookieDb = files.join(resolvedInput, getBrowserCookieDatabaseName(browser));
    if (browser === "firefox" && !files.exists(cookieDb)) return { valid: false, reason: "cookiesFileNotFound" };
    return { valid: true };
  }
  const looksLikePath =
    resolvedInput !== undefined && (files.isAbsolute(resolvedInput) || files.includesSeparator(resolvedInput));
  if (looksLikePath) return { valid: false, reason: "pathNotFound" };
  const baseDirs = getBrowserProfileBaseDirs(files.platform, files.home, browser);
  if (baseDirs.length === 0) return { valid: false, reason: "browserUnsupported" };
  for (const baseDir of baseDirs) {
    if (baseDir.length === 0) continue;
    if (files.isDirectory(files.join(baseDir, normalizedInput))) return { valid: true };
  }
  return { valid: false, reason: "profileNotFound" };
};

/**
 * Validate a stored profile path or name.
 *
 * **Example** (Reject an empty profile)
 *
 * ```ts
 * import { validateBrowserProfile } from "./BrowserCookieFiles.driver.js"
 * validateBrowserProfile.name // => "validateBrowserProfile"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const validateBrowserProfile: {
  (
    files: BrowserCookieFiles,
    browser: string,
    profilePath: string
  ): { readonly reason?: string; readonly valid: boolean };
  (
    browser: string,
    profilePath: string
  ): (files: BrowserCookieFiles) => { readonly reason?: string; readonly valid: boolean };
} = dual(3, validateBrowserProfileData);

/**
 * Preserve the retained cookie-file failure payload, including its property order.
 *
 * **Example** (Report a missing cookie file)
 * ```ts
 * import { cookieFileFailure } from "./BrowserCookieFiles.driver.js";
 * cookieFileFailure("cookies.txt", "missing-file");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const cookieFileFailure: {
  (cookiesPath: string, reason: "invalid-format" | "missing-file"): CookieHealth;
  (reason: "invalid-format" | "missing-file"): (cookiesPath: string) => CookieHealth;
} = dual(
  2,
  (cookiesPath: string, reason: "invalid-format" | "missing-file"): CookieHealth => ({
    cookiesPath,
    reason,
    source: "file",
    status: "invalid",
    sites: [],
  })
);

/**
 * Classify the original bounded cookie-file sample before a full text read.
 *
 * **Example** (Reject a binary sample)
 * ```ts
 * import { invalidCookieSample } from "./BrowserCookieFiles.driver.js";
 * invalidCookieSample(new Uint8Array([0]));
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const invalidCookieSample = (head: Uint8Array): boolean => cookieSampleKind(head) !== "text";

const inspectCookiesFileHealthData = (files: BrowserCookieFiles, cookiesPath: string): CookieHealth => {
  const expanded = resolvePathWithHome(cookiesPath, hostOf(files));
  const resolvedPath = present(expanded) ? expanded : cookiesPath;
  const sample = files.readSample(resolvedPath);
  if (sample === undefined) return cookieFileFailure(resolvedPath, "missing-file");
  if (sample.size > getMaxCookiesFileBytes()) return cookieFileFailure(resolvedPath, "invalid-format");
  if (invalidCookieSample(sample.head)) return cookieFileFailure(resolvedPath, "invalid-format");
  const text = files.readText(resolvedPath);
  if (text === undefined) return cookieFileFailure(resolvedPath, "missing-file");
  if (!looksLikeNetscapeCookies(text)) return cookieFileFailure(resolvedPath, "invalid-format");
  return inspectNetscapeCookies(text, files.now(), resolvedPath);
};

/**
 * Inspect a Netscape cookies file from the supplied reads.
 *
 * **Example** (Report a missing file)
 *
 * ```ts
 * import { inspectCookiesFileHealth } from "./BrowserCookieFiles.driver.js"
 * inspectCookiesFileHealth.name // => "inspectCookiesFileHealth"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const inspectCookiesFileHealth: {
  (files: BrowserCookieFiles, cookiesPath: string): CookieHealth;
  (cookiesPath: string): (files: BrowserCookieFiles) => CookieHealth;
} = dual(2, inspectCookiesFileHealthData);
