import { sanitizeOutput, virtualError } from "@vidbee/task-queue/classifier";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as Errors from "./Capture.errors.js";
import type { ClassifiedError, ErrorCategory } from "@vidbee/task-queue/Task.model";
import type { CaptureFailureCode } from "./CaptureDiagnostics.model.js";

/** Values a timeline may hold. Text that is not a short plain token is never printed. */
export type TimelineFields = Readonly<Record<string, string | number | boolean | null | undefined>>;
export interface CaptureTimeline {
  readonly lines: () => ReadonlyArray<string>;
  readonly record: (at: number, operation: string, fields?: TimelineFields) => void;
}
/** What one failed attempt leaves behind for the executor that reports it. */
export interface CaptureReport {
  readonly code: CaptureFailureCode;
  readonly lines: ReadonlyArray<string>;
}

// 34 lines of at most 220 characters stay below the 8 KiB that a stored tail may hold.
const FIRST_EVENTS = 8;
const LAST_EVENTS = 23;
const MAX_LINE = 220;
const TOKEN = /^[\w.:+-]{1,64}$/;

const token = (value: string | number | boolean | null): string => {
  const text = String(value);
  return TOKEN.test(text) ? text : "<redacted>";
};
/** One `[capture]` line. Addresses and messages do not fit a token; callers must not pass account names. */
export const timelineLine: {
  (fields?: TimelineFields): (operation: string) => string;
  (operation: string, fields: TimelineFields | undefined): string;
} = dual(
  (args) => args.length >= 2 || typeof args[0] === "string",
  (operation: string, fields: TimelineFields = {}): string => {
    const printed = A.flatMap(R.toEntries(fields), ([key, value]) =>
      value === undefined ? [] : [`${key}=${token(value)}`]
    );
    return Str.slice(0, MAX_LINE)(A.join(["[capture]", `op=${token(operation)}`, ...printed], " "));
  }
);
/** Keeps the first and the latest events of an attempt, and says how many between them it dropped. */
export const makeTimeline = (startedAt: number): CaptureTimeline => {
  const first: string[] = [];
  const last: string[] = [];
  let omitted = 0;
  return {
    record: (at, operation, fields) => {
      const line = timelineLine(operation, { t: Math.round(at - startedAt), ...fields });
      if (first.length < FIRST_EVENTS) {
        first.push(line);
        return;
      }
      last.push(line);
      if (last.length > LAST_EVENTS) {
        last.shift();
        omitted += 1;
      }
    },
    lines: () => [...first, ...(omitted === 0 ? [] : [timelineLine("omitted", { events: omitted })]), ...last],
  };
};

interface Evidence {
  readonly code: string | undefined;
  readonly message: string;
  readonly name: string | undefined;
}
/** The error and the causes under it, outermost first. */
const evidenceOf = (error: unknown): ReadonlyArray<Evidence> => {
  const found: Evidence[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 6 && P.isObject(current); depth += 1) {
    found.push({
      code: "code" in current && typeof current.code === "string" ? current.code : undefined,
      message: "message" in current && typeof current.message === "string" ? current.message : "",
      name: "name" in current && typeof current.name === "string" ? current.name : undefined,
    });
    current =
      "cause" in current && current.cause !== undefined
        ? current.cause
        : "reason" in current
          ? current.reason
          : undefined;
  }
  return found;
};
const hasCode = (evidence: ReadonlyArray<Evidence>, pattern: RegExp) =>
  A.some(evidence, ({ code }) => code !== undefined && pattern.test(code));
const hasName = (evidence: ReadonlyArray<Evidence>, name: string) => A.some(evidence, (entry) => entry.name === name);
const hasMessage = (evidence: ReadonlyArray<Evidence>, pattern: RegExp) =>
  A.some(evidence, ({ message }) => pattern.test(message));

/** Error facts that hold no private text: tag, operation, class, system code and Chromium network code. */
export const describeFailure = (error: unknown): TimelineFields => {
  const evidence = evidenceOf(error);
  const inner = evidence.at(-1);
  const net = A.findFirst(evidence, ({ message }) => /net::ERR_[A-Z_]+/.test(message)).pipe(
    Option.map(({ message }) => /net::(ERR_[A-Z_]+)/.exec(message)?.[1]),
    Option.getOrUndefined
  );
  const known = S.is(Errors.CaptureErrorSchema)(error);
  return {
    error: known ? error._tag : "defect",
    at: known ? error.operation : undefined,
    cause: inner?.name,
    errno: A.findFirst(evidence, ({ code }) => code !== undefined && /^[A-Z][A-Z\d_]+$/.test(code)).pipe(
      Option.map(({ code }) => code),
      Option.getOrUndefined
    ),
    net,
  };
};

// The first line of the messages Playwright gives when a page, context or browser goes away.
const CLOSED =
  /^(?:[\w.]+: )?(?:Protocol error \([\w.]+\): )?(?:Target (?:closed|crashed)|Page (?:closed|crashed)|(?:Target page, context or browser|Page|Browser|Context) has been closed|Navigation failed because (?:page|browser)[^\n]* (?:closed|crashed))/i;
const BROWSER_OPERATION = /^(?:page|locator|context|response)\./;
/** A failure of the browser session itself, as opposed to a file, a media request or a browser launch. */
export const isBrowserOperation = (error: unknown): boolean =>
  S.is(Errors.HostFailure)(error) && BROWSER_OPERATION.test(error.operation);
/** Whether the failure itself says that the page, context or browser went away. */
export const isClosureFailure = (error: unknown): boolean =>
  (S.is(Errors.ProfileUnavailable)(error) && error.code === "browser-closed") ||
  (isBrowserOperation(error) &&
    (hasName(evidenceOf(error), "TargetClosedError") || hasMessage(evidenceOf(error), CLOSED)));

const REQUEST_OPERATIONS = ["media request", "open media", "media body", "media deadline"];
const COPY_OPERATIONS = ["media copy", "copy media"];
const NETWORK_CODE = /^(?:ECONN\w+|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|ENETUNREACH|EHOSTUNREACH|UND_ERR_\w+)$/;
const hostFailureCode = (error: Errors.HostFailure): CaptureFailureCode => {
  const { operation } = error;
  if (operation === "publish media") return "publish-failed";
  const evidence = evidenceOf(error);
  if (isClosureFailure(error)) return "browser-closed";
  if (hasCode(evidence, /^(?:ENOSPC|EDQUOT)$/)) return "disk-full";
  if (hasCode(evidence, /^(?:EACCES|EPERM|EROFS)$/)) return "permission-denied";
  if (Str.startsWith("chromium.")(operation)) {
    if (hasMessage(evidence, /ProcessSingleton|already in use|exitCode=21/)) return "browser-profile-in-use";
    if (hasMessage(evidence, /Executable doesn't exist|\bENOENT\b/)) return "browser-missing";
    return "browser-launch-failed";
  }
  if (hasName(evidence, "AbortError") || operation === "media abort") return "aborted";
  if (operation === "page.goto") {
    if (hasName(evidence, "TimeoutError")) return "navigation-timeout";
    // Chromium also reports a navigation that another one replaced as an aborted request.
    return hasMessage(evidence, /net::ERR_(?!ABORTED)/) ? "navigation-network" : "navigation-failed";
  }
  if (A.contains(REQUEST_OPERATIONS, operation)) return "media-network";
  if (A.contains(COPY_OPERATIONS, operation))
    return hasCode(evidence, NETWORK_CODE) ||
      hasName(evidence, "TimeoutError") ||
      hasMessage(evidence, /^(?:terminated|fetch failed)$/)
      ? "media-network"
      : "media-transfer-failed";
  return "host-failure";
};
/** Names the evidence a failure carries. Nothing is taken for a sign-in problem without evidence of one. */
export const failureCode = (error: unknown): CaptureFailureCode => {
  if (S.is(Errors.SiteRateLimited)(error)) return "rate-limited";
  if (S.is(Errors.MediaWithheld)(error)) return "media-withheld";
  if (S.is(Errors.MediaUnavailable)(error))
    return error.code ?? (error.legacyMessage === Errors.notMappedMessage ? "media-not-mapped" : "media-unavailable");
  if (S.is(Errors.MediaTransferFailure)(error)) return error.code ?? "media-transfer-failed";
  if (S.is(Errors.ProfileUnavailable)(error)) return error.code ?? "profile-unavailable";
  if (S.is(Errors.ProfileBusy)(error)) return "profile-busy";
  if (S.is(Errors.ProfileIdentityMismatch)(error)) return "profile-identity-mismatch";
  if (S.is(Errors.BoundaryDecodeError)(error)) return "invalid-browser-data";
  if (S.is(Errors.HostFailure)(error)) return hostFailureCode(error);
  return S.is(Errors.CaptureErrorSchema)(error) ? "host-failure" : "internal-defect";
};
/** The code for a refused post request. The site answers these with the account's own session. */
export const postStatusCode = (status: number): CaptureFailureCode => {
  if (status === 401) return "signed-out";
  if (status === 403) return "post-denied";
  if (status === 404 || status === 410) return "post-missing";
  return status >= 500 ? "post-server-error" : "post-request-failed";
};
/** The code for a refused media file. The file server never sees the account, so 403 is no sign-in problem. */
export const mediaStatusCode = (status: number): CaptureFailureCode => {
  if (status === 401 || status === 403) return "media-denied";
  if (status === 404 || status === 410) return "media-file-missing";
  return status >= 500 ? "media-server-error" : "media-transfer-failed";
};

const CATEGORIES: Partial<Record<CaptureFailureCode, ErrorCategory>> = {
  "browser-missing": "binary-missing",
  "disk-full": "disk-full",
  "login-window-open": "auth-required",
  "media-incomplete": "network-transient",
  "media-locked": "auth-required",
  "media-network": "network-transient",
  "media-not-mapped": "not-found",
  "media-server-error": "network-transient",
  "navigation-network": "network-transient",
  "navigation-timeout": "network-transient",
  "permission-denied": "permission-denied",
  "post-denied": "auth-required",
  "post-missing": "not-found",
  "post-server-error": "network-transient",
  // The task has no mapped, signed-in profile to download with.
  "profile-not-linked": "auth-required",
  "rate-limited": "http-429",
  "signed-out": "auth-required",
};
/** Another automatic attempt meets the same answer, or would undo a deliberate stop. */
const PERMANENT: ReadonlyArray<CaptureFailureCode> = [
  "aborted",
  "browser-stopped",
  "internal-defect",
  "invalid-browser-data",
  "media-format-unsupported",
  "media-inaccessible",
  "profile-identity-mismatch",
];
/** A browser message can quote the page address. The task error is shown and stored, so it goes. */
const withoutAddresses = (text: string): string =>
  sanitizeOutput(Str.replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/gi, "<address>")(text));
/** The queue error for a failure code: an existing category, or `unknown` when the evidence fits none. */
export const classifiedFailure: {
  (message: string, retryAfterMs?: number): (code: CaptureFailureCode) => ClassifiedError;
  (code: CaptureFailureCode, message: string, retryAfterMs: number | undefined): ClassifiedError;
} = dual(3, (code: CaptureFailureCode, message: string, retryAfterMs: number | undefined): ClassifiedError => {
  const base = virtualError(CATEGORIES[code] ?? "unknown", withoutAddresses(message));
  return {
    ...base,
    retryable: base.retryable && !A.contains(PERMANENT, code),
    suggestedRetryAfterMs: retryAfterMs ?? base.suggestedRetryAfterMs,
  };
});

// The Promise boundary of the compatibility package passes on the typed failure or, for a host
// failure, its raw cause. Neither can hold the report, so it is kept against those objects.
const reports = new WeakMap<object, CaptureReport>();
const failureOf = (cause: Cause.Cause<unknown>): unknown =>
  Cause.findErrorOption(cause).pipe(Option.getOrElse(() => Cause.squash(cause)));
const carriers = (cause: Cause.Cause<unknown>): ReadonlyArray<object> => {
  const error = failureOf(cause);
  const inner = S.is(Errors.HostFailure)(error) ? error.cause : undefined;
  return A.filter([error, inner], P.isObject);
};
export const attachReport = (failed: {
  readonly cause: Cause.Cause<unknown>;
  readonly code?: CaptureFailureCode | undefined;
  readonly lines: ReadonlyArray<string>;
}): void => {
  const { cause, lines } = failed;
  const report = { code: failed.code ?? cause.pipe(failureOf, failureCode), lines };
  for (const carrier of carriers(cause)) reports.set(carrier, report);
};
/** The report of the attempt that failed, or one made from the failure alone. */
export const reportOf = (cause: Cause.Cause<unknown>): CaptureReport =>
  A.findFirst(carriers(cause), (carrier) => reports.has(carrier)).pipe(
    Option.map((carrier) => reports.get(carrier)),
    Option.getOrUndefined
  ) ?? { code: cause.pipe(failureOf, failureCode), lines: [] };
