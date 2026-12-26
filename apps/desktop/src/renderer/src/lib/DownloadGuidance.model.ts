import { getCookieSetupFailureKind } from "@vidbee/downloader-core/cookie-setup";
import { failureCause } from "@vidbee/downloader-core/DownloadFailure.model";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { classify } from "@vidbee/task-queue/classifier";
import { ErrorCategory } from "@vidbee/task-queue/Task.model";
import * as A from "effect/Array";
import { dual, identity } from "effect/Function";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { CookieSetupGuidance, cookieFailureGuidanceCopy } from "../components/download/DownloadParseError.model.js";
import type { Predicate } from "effect/Predicate";

/**
 * Translation keys of the failure texts. Each text tells the person what to do next.
 *
 * **Example** (Reject other keys)
 *
 * ```ts
 * import { DownloadErrorGuidance } from "./DownloadGuidance.model.js"
 * import * as S from "effect/Schema"
 * S.is(DownloadErrorGuidance)("download.title") // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadErrorGuidance = LiteralKit([
  ...CookieSetupGuidance.literals,
  "download.errorGuidance.browserCheck",
  "download.errorGuidance.rateLimited",
  "download.errorGuidance.geoBlocked",
  "download.errorGuidance.notFound",
  "download.errorGuidance.formatUnavailable",
  "download.errorGuidance.noMedia",
  "download.errorGuidance.drm",
  "download.errorGuidance.diskFull",
  "download.errorGuidance.permissionDenied",
  "download.errorGuidance.toolMissing",
  "download.errorGuidance.processing",
  "download.errorGuidance.network",
  "download.errorGuidance.stalled",
  "download.errorGuidance.outputMissing",
  "download.errorGuidance.unknown",
]);

type GuidanceKey = typeof DownloadErrorGuidance.Type;

interface Failure {
  readonly category: ErrorCategory;
  readonly text: string;
}

const says =
  (...parts: ReadonlyArray<string>): Predicate<Failure> =>
  ({ text }) => {
    const lowerText = Str.toLowerCase(text);
    return A.some(parts, (part) => Str.includes(part)(lowerText));
  };

/**
 * The notice above the list and the row name a lost connection by the same rule. A category gives the better reason,
 * except "ffmpeg", which any log with the name of that program gets.
 */
const lostConnection: Predicate<Failure> = ({ category, text }) =>
  (category === "unknown" || category === "ffmpeg" || category === "network-transient") &&
  Option.exists(failureCause(text), (cause) => cause.kind === "network");

/** Texts that say more than the failure category. The first rule that fits wins. */
const TEXT_RULES: ReadonlyArray<{ readonly key: GuidanceKey; readonly fits: Predicate<Failure> }> = [
  {
    key: "download.errorGuidance.browserCheck",
    fits: says("cloudflare challenge", "cloudflare captcha", "challengeerror"),
  },
  { key: "download.errorGuidance.formatUnavailable", fits: says("requested format is not available") },
  {
    key: "download.errorGuidance.drm",
    fits: says("this video is drm protected", "requested site is known to use drm protection"),
  },
  {
    key: "download.errorGuidance.processing",
    fits: says("invalid data found when processing input", "postprocessing: conversion failed!"),
  },
  { key: "download.errorGuidance.network", fits: lostConnection },
  { key: "download.errorGuidance.noMedia", fits: says("unable to extract video info", "unsupported url") },
  // The queue writes these two itself, so the classifier has no pattern for them.
  { key: "download.errorGuidance.stalled", fits: says("task idle exceeded") },
  { key: "download.errorGuidance.outputMissing", fits: says("missing or empty") },
];

const CATEGORY_KEYS = HashMap.make<[ErrorCategory, GuidanceKey][]>(
  ["http-429", "download.errorGuidance.rateLimited"],
  ["auth-required", "download.cookiesSetupNeeded"],
  ["geo-blocked", "download.errorGuidance.geoBlocked"],
  ["not-found", "download.errorGuidance.notFound"],
  ["disk-full", "download.errorGuidance.diskFull"],
  ["permission-denied", "download.errorGuidance.permissionDenied"],
  ["binary-missing", "download.errorGuidance.toolMissing"],
  ["ffmpeg", "download.errorGuidance.processing"],
  ["network-transient", "download.errorGuidance.network"],
  ["stalled", "download.errorGuidance.stalled"],
  ["output-missing", "download.errorGuidance.outputMissing"]
);

/**
 * Choose the translation key that explains a failed download: known text first, then the category.
 *
 * Saved history has no category, so the raw text is classified again. Every failure gets a key.
 *
 * **Example** (Text before category)
 *
 * ```ts
 * import { downloadFailureGuidance } from "./DownloadGuidance.model.js"
 * downloadFailureGuidance({ error: "Requested format is not available", errorCategory: "not-found" }) // => "download.errorGuidance.formatUnavailable"
 * downloadFailureGuidance({ error: "exit code 1", errorCategory: "disk-full" }) // => "download.errorGuidance.diskFull"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadFailureGuidance = ({
  error,
  errorCategory,
}: {
  readonly error?: string | null | undefined;
  readonly errorCategory?: string | undefined;
}): GuidanceKey => {
  const cookieFailure = getCookieSetupFailureKind(error);
  if (cookieFailure !== null) return cookieFailureGuidanceCopy(cookieFailure, identity);
  const text = error ?? "";
  const known = S.is(ErrorCategory)(errorCategory) && errorCategory !== "unknown" ? errorCategory : undefined;
  const category = known ?? classify({ stderr: text }, 0).category;
  const rule = A.findFirst(TEXT_RULES, ({ fits }) => fits({ category, text }));
  if (Option.isSome(rule)) return rule.value.key;
  return Option.getOrElse(HashMap.get(CATEGORY_KEYS, category), (): GuidanceKey => "download.errorGuidance.unknown");
};

/**
 * Choose the translation key that explains an error text without a category.
 *
 * **Example** (Unknown text)
 *
 * ```ts
 * import { getDownloadErrorGuidance } from "./DownloadGuidance.model.js"
 * getDownloadErrorGuidance("exit code 1") // => "download.errorGuidance.unknown"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const getDownloadErrorGuidance = (rawError: string | undefined | null): GuidanceKey =>
  downloadFailureGuidance({ error: rawError });

/**
 * Error text without the wrapper that Electron and yt-dlp put in front of it.
 *
 * **Example** (Unwrap a rejected request)
 *
 * ```ts
 * import { requestErrorText } from "./DownloadGuidance.model.js"
 * requestErrorText(new Error("Error invoking remote method 'download.getPlaylistInfo': Error: ERROR: No entries")) // => "No entries"
 * requestErrorText("  Stopped ") // => "Stopped"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const requestErrorText = (error: unknown): string =>
  Str.trim(
    Str.replace(
      /^\s*(?:Error invoking remote method '[^']*':\s*(?:\w*Error:\s*)?)?(?:Error:\s*)*/i,
      ""
    )(error instanceof Error ? error.message : String(error))
  );

/**
 * One readable text for a rejected request. An unknown failure keeps its technical text as a detail.
 *
 * **Example** (Unknown failure)
 *
 * ```ts
 * import { describeRequestFailure } from "./DownloadGuidance.model.js"
 * describeRequestFailure(new Error("exit code 7"), { fallback: "Scan failed", t: (key) => key }) // => "Scan failed (exit code 7)"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const describeRequestFailure: {
  (error: unknown, copy: { readonly fallback: string; readonly t: (key: string) => string }): string;
  (copy: { readonly fallback: string; readonly t: (key: string) => string }): (error: unknown) => string;
} = dual(2, (error: unknown, copy: { readonly fallback: string; readonly t: (key: string) => string }): string => {
  const text = requestErrorText(error);
  const key = getDownloadErrorGuidance(text);
  if (key !== "download.errorGuidance.unknown") return copy.t(key);
  return text === "" ? copy.fallback : `${copy.fallback} (${text})`;
});
