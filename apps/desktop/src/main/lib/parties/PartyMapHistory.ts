import {
  InstagramCategoryState,
  InstagramInspectionErrorCode,
} from "@vidbee/downloader-core/Profile.model";
import { SocialProfileState } from "@vidbee/downloader-core/ProfilePersistence.model";
import { OnlyFansProfileState, onlyFansChatUrl, onlyFansPurchasedUrl } from "@vidbee/downloader-core/onlyfans-profile";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Str from "effect/String";
import { FailureCode } from "../../../shared/Parties.model.js";
import { browserRoute, parsePartyProfile } from "../../../shared/PartySourceUrls.model.js";
import { SavedCheckHistory } from "./PartyMapQueue.model.js";
import type { CheckAttempt, MapErrorCode, MapLabel } from "../../../shared/PartyMapQueue.model.js";
import type { CheckpointProblem, MapIncident, MapProblem } from "./PartyMapQueue.model.js";

/**
 * A file of the queue. A failed read means that the file may still be good, so it stays where it is.
 *
 * @category models
 * @since 0.0.0
 */
export interface MapFile {
  /** Null when no file exists. */
  readonly read: Effect.Effect<string | null, CheckpointProblem>;
  /** Move an unreadable file out of the way of the next write. */
  readonly setAside: Effect.Effect<void>;
  readonly write: (text: string) => Effect.Effect<void, CheckpointProblem>;
}

const keptMs = 30 * 24 * 60 * 60 * 1000;
const keptAttempts = 500;
const keptCharacters = 256 * 1024;
/** Everything of a saved attempt but the account has a limited length, which is about this. */
const attemptCharacters = 500;

interface Cause {
  readonly code?: MapErrorCode;
  readonly pattern: RegExp;
  readonly text: string;
}
/** The text of a mapper can hold names, addresses, paths and secrets. Only the sentence of a known cause is kept. */
const causes: ReadonlyArray<Cause> = [
  {
    pattern: /HTTP Error 429|Too Many Requests|\bRateLimited\b|is limiting requests/i,
    code: "rateLimited",
    text: "The site limited requests.",
  },
  {
    pattern:
      /\bAuthRequired\b|Sign in to confirm|Login required|authentication required|cookies are no longer valid|redirect to (?:login|challenge) page/i,
    code: "authRequired",
    text: "The site asked for a sign-in.",
  },
  { pattern: /HTTP Error 404|profile not found/i, text: "The site did not find the page." },
  { pattern: /ENOSPC|No space left on device/i, text: "The drive has no free space." },
  { pattern: /EACCES|EPERM|EROFS|Permission denied/i, text: "A file or folder could not be written." },
  {
    pattern:
      /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|ENOTFOUND|socket hang up|timed out|fetch failed|HTTP Error 5\d\d/i,
    text: "The connection to the site failed.",
  },
  { pattern: /ENOENT/, text: "A file or folder is missing." },
  { pattern: /\breturned no downloadable posts\b|^No [a-z ]{1,40} were found\b/i, text: "The site returned no media." },
];
const isKnownState = S.is(
  S.Union([
    FailureCode,
    InstagramCategoryState,
    InstagramInspectionErrorCode,
    OnlyFansProfileState,
    SocialProfileState,
    S.Literal("failed"),
  ])
);

/**
 * What may be kept of a failure: its code, a state that is known and a fixed sentence for a known cause. `omitted` tells
 * that something else was left out. A site that limits requests or wants a sign-in gets the code for that.
 *
 * **Example** (Keep the cause and leave out the address)
 *
 * ```ts
 * import { diagnose } from "./PartyMapHistory.js"
 * import { MapProblem } from "./PartyMapQueue.model.js"
 * export const known = diagnose(
 *   MapProblem.make({ code: "incomplete", state: "partial", message: "HTTP Error 429 for https://site.test/rei" })
 * )
 * // { code: "rateLimited", state: "partial", message: "The site limited requests." }
 * ```
 *
 * @category diagnostics
 * @since 0.0.0
 */
export const diagnose = ({
  code,
  message,
  state,
}: Pick<MapProblem, "code" | "message" | "state">): Pick<MapIncident, "code" | "message" | "omitted" | "state"> => {
  const cause = message === null ? O.none<Cause>() : A.findFirst(causes, ({ pattern }) => pattern.test(message));
  const unnamed = code === "incomplete" || code === "failed";
  const evidence = state === "auth-required" ? "authRequired" : O.getOrUndefined(cause)?.code;
  const known = isKnownState(state) ? state : null;
  const omitted = (message !== null && message !== "" && O.isNone(cause)) || known !== state;
  return {
    code: unnamed && evidence !== undefined ? evidence : code,
    state: known,
    message: O.match(cause, { onNone: () => null, onSome: ({ text }) => text }),
    ...(omitted ? { omitted } : {}),
  };
};

/** The address of a profile or chat page without anything else that was in it, or only the site of an unknown one. */
const safeAddress = (address: string): string => {
  const profile = parsePartyProfile(address);
  if (profile !== null) return profile.url;
  const route = browserRoute(address);
  if (route?.chatId !== undefined) return onlyFansChatUrl(route.chatId, route.chatRoute ?? "messages");
  if (route?.purchasedUserId !== undefined)
    return onlyFansPurchasedUrl(route.purchasedUserId, route.purchasedRoute ?? "all");
  return URL.canParse(address) ? new URL(address).origin : "";
};
/**
 * A label that is safe to keep. A category without a key is text that an earlier window saved, which can name the account.
 *
 * **Example** (Drop a token from a profile address)
 *
 * ```ts
 * import { safeLabel } from "./PartyMapHistory.js"
 * export const label = safeLabel({
 *   account: "https://x.com/quartz?token=secret", site: null, category: null, labelKey: null,
 * })
 * ```
 *
 * @category diagnostics
 * @since 0.0.0
 */
export const safeLabel = (label: MapLabel): MapLabel => ({
  ...label,
  account: Str.includes("://")(label.account) ? safeAddress(label.account) : label.account,
  category: label.labelKey === null ? null : label.category,
});

/** The newest attempts of the last 30 days that fit, oldest first. */
const retain = (attempts: ReadonlyArray<CheckAttempt>, now: number): ReadonlyArray<CheckAttempt> => {
  const recent = A.takeRight(
    A.filter(attempts, ({ at }) => at >= now - keptMs),
    keptAttempts
  );
  let size = 0;
  const over = A.findLastIndex(recent, ({ label }) => {
    size += attemptCharacters + label.account.length;
    return size > keptCharacters;
  });
  return O.match(over, { onNone: () => recent, onSome: (index) => A.drop(recent, index + 1) });
};

/**
 * The log of recent attempts. It never fails: the queue goes on when its file cannot be read or written, and the attempts
 * stay in memory until a later write works.
 *
 * **Example** (Read what is kept)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { makeMapHistory } from "./PartyMapHistory.js"
 * import type { MapFile } from "./PartyMapHistory.js"
 * export const kept = (file: MapFile) => {
 *   const history = makeMapHistory(file)
 *   return Effect.map(history.load, history.attempts)
 * }
 * ```
 *
 * @category diagnostics
 * @since 0.0.0
 */
export const makeMapHistory = (file: MapFile) => {
  const writes = Semaphore.makeUnsafe(1);
  const encode = S.encodeEffect(SavedCheckHistory);
  const decode = S.decodeUnknownOption(SavedCheckHistory);
  let opened = false;
  let unsaved = false;
  let attempts: ReadonlyArray<CheckAttempt> = [];
  /** Replace the attempts by those that may stay. */
  const keep = (all: ReadonlyArray<CheckAttempt>, now: number) => {
    attempts = retain(all, now);
    unsaved ||= attempts.length < all.length;
  };
  const save = writes.withPermit(
    Effect.suspend(() => {
      // Before the file was read, a write would replace attempts that nobody has seen.
      if (!(opened && unsaved)) return Effect.void;
      unsaved = false;
      return encode({ version: 1, attempts }).pipe(
        Effect.flatMap(file.write),
        Effect.catch(() =>
          Effect.sync(() => {
            unsaved = true;
          })
        )
      );
    }).pipe(Effect.uninterruptible)
  );
  const open = Effect.gen(function* () {
    const read = yield* Effect.option(file.read);
    if (O.isNone(read)) return;
    const saved = read.value === null ? O.some<SavedCheckHistory>({ version: 1, attempts: [] }) : decode(read.value);
    if (O.isNone(saved)) {
      yield* Effect.logWarning("The check history failed", { action: "read", code: "invalid" });
      yield* file.setAside;
    }
    const earlier = O.match(saved, { onNone: () => [], onSome: (value) => value.attempts });
    const now = yield* Clock.currentTimeMillis;
    keep(A.appendAll(earlier, attempts), now);
    opened = true;
    yield* save;
  });
  return {
    attempts: () => attempts,
    /** Read the file unless that worked before, and drop what has expired since. */
    load: Effect.gen(function* () {
      if (!opened) return yield* open;
      const now = yield* Clock.currentTimeMillis;
      if (!A.some(attempts, ({ at }) => at < now - keptMs)) return;
      keep(attempts, now);
      yield* save;
    }),
    record: Effect.fn("PartyMapHistory.record")(function* (added: ReadonlyArray<CheckAttempt>) {
      if (added.length === 0) return;
      const now = yield* Clock.currentTimeMillis;
      unsaved = true;
      keep(A.appendAll(attempts, added), now);
      yield* save;
    }),
  };
};
