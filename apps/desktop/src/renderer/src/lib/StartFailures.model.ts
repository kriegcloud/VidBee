import * as A from "effect/Array";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { browserRoute, parsePartyProfile, profileForAccount } from "../../../shared/PartySourceUrls.model.js";
import type { MapLabel, MapQueueState, MapQueueStatus } from "../../../shared/PartyMapQueue.model.js";

/**
 * Downloads that could not start by themselves after a map. `names` holds every name of the mapped part, so a map by
 * hand and the shared mapping queue recognize each other's failures. An empty `message` means that no reason is known.
 * `scope` is the owner of the queue run that failed, or null for a map by hand.
 *
 * **Example** (Recognize a failure of the queue)
 *
 * ```ts
 * import type { StartFailure } from "./StartFailures.model.js"
 * export const fromQueue = (failure: StartFailure) => failure.scope !== null
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const StartFailure = S.Struct({
  at: S.Finite,
  message: S.String,
  names: S.Array(S.String),
  owner: S.String,
  scope: S.NullOr(S.String),
});
/**
 * Decoded failure. See {@link StartFailure} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type StartFailure = typeof StartFailure.Type;

/**
 * What Home knows about downloads that did not start. `run` is the queue run that was read last: `since` is when it was
 * first seen, `seen` the highest number of its failures so far, and `downloads` whether it always downloaded what it
 * found.
 *
 * **Example** (Start without failures)
 *
 * ```ts
 * import { StartNotices } from "./StartFailures.model.js"
 * import * as S from "effect/Schema"
 * S.is(StartNotices)({ failures: [], run: null }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const StartNotices = S.Struct({
  failures: S.Array(StartFailure),
  run: S.NullOr(S.Struct({ downloads: S.Boolean, id: S.String, scope: S.String, seen: S.Finite, since: S.Finite })),
});
/**
 * Decoded record. See {@link StartNotices} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type StartNotices = typeof StartNotices.Type;

/**
 * Failures of one profile that read the same and share one notice.
 *
 * **Example** (Name the notice)
 *
 * ```ts
 * import type { StartFailureGroup } from "./StartFailures.model.js"
 * export const title = (group: StartFailureGroup) => group.owner
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface StartFailureGroup {
  readonly message: string;
  readonly names: ReadonlyArray<string>;
  readonly owner: string;
}

const none: StartNotices = { failures: [], run: null };

const profileName = (site: string, account: string): string => `${site}:${Str.toLowerCase(account)}`;

/**
 * The name of one category of a profile. It does not depend on how the profile was mapped.
 *
 * **Example** (Name the media of a profile)
 *
 * ```ts
 * import { startName } from "./StartFailures.model.js"
 * startName({ site: "vsco", account: "Rei", category: "media" }) // => "vsco:rei:media"
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const startName = (part: {
  readonly account: string;
  readonly category: string;
  readonly site: string;
}): string => `${profileName(part.site, part.account)}:${part.category}`;

/** A chat or a page of purchases has no account name in its address, so its number stands in for one. */
const profileAt = (url: string): { readonly owner: string; readonly profile: string } => {
  const route = browserRoute(url);
  if (route?.chatId !== undefined) return { owner: url, profile: `onlyfans:chat/${route.chatId}` };
  if (route?.purchasedUserId !== undefined) {
    return { owner: url, profile: `onlyfans:purchased/${route.purchasedUserId}` };
  }
  const found = parsePartyProfile(url);
  return found === null
    ? { owner: url, profile: url }
    : { owner: `@${found.account}`, profile: profileName(found.site, found.account) };
};

/** The category that a map of this address reads, under the name that the queue gives it. */
const browserCategory = (url: string): string => {
  const route = browserRoute(url);
  if (route?.chatId !== undefined) return route.chatRoute ?? "messages";
  if (route?.purchasedUserId !== undefined) return route.purchasedRoute ?? "all";
  if (route?.site !== "fansly") return "profile";
  return Str.endsWith("/posts")(new URL(url).pathname) ? "posts" : "media";
};

/**
 * The names of a page that is mapped in the browser. A saved chat also carries the name of its creator, and a creator
 * the number of the saved chat, because the queue lists the chat and the profile together under either address.
 *
 * **Example** (A chat with a known creator)
 *
 * ```ts
 * import { browserStartNames } from "./StartFailures.model.js"
 * browserStartNames({ url: "https://onlyfans.com/my/chats/chat/7", saved: { creatorUsername: "rei" } })
 * // => ["onlyfans:chat/7:messages", "onlyfans:rei:messages"]
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const browserStartNames = (input: {
  readonly saved?:
    | { readonly creatorUsername?: string | undefined; readonly linkedChatId?: string | undefined }
    | undefined;
  readonly url: string;
}): ReadonlyArray<string> => {
  const { saved, url } = input;
  const category = browserCategory(url);
  const own = `${profileAt(url).profile}:${category}`;
  if (browserRoute(url)?.chatId !== undefined) {
    const creator = saved?.creatorUsername;
    return creator === undefined ? [own] : [own, startName({ site: "onlyfans", account: creator, category })];
  }
  const chat = saved?.linkedChatId;
  return chat === undefined ? [own] : [own, `onlyfans:chat/${chat}:${category}`];
};

const without = (
  failures: ReadonlyArray<StartFailure>,
  isGone: (failure: StartFailure) => boolean
): ReadonlyArray<StartFailure> =>
  A.some(failures, isGone) ? A.filter(failures, (failure) => !isGone(failure)) : failures;

const sharesName =
  (names: ReadonlyArray<string>) =>
  (failure: StartFailure): boolean =>
    A.some(failure.names, (name) => A.contains(names, name));

/**
 * Add a failure. It replaces what was known about the same part of the profile.
 *
 * **Example** (A map by hand fails)
 *
 * ```ts
 * import { withStartFailure } from "./StartFailures.model.js"
 * const failure = { at: 1, message: "The folder is gone", names: ["vsco:rei:media"], owner: "@rei", scope: null }
 * withStartFailure({ failure, notices: { failures: [], run: null } }).failures.length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const withStartFailure = (input: {
  readonly failure: StartFailure;
  readonly notices: StartNotices;
}): StartNotices => ({
  ...input.notices,
  failures: [...without(input.notices.failures, sharesName(input.failure.names)), input.failure],
});

/**
 * Remove the failures with one of these names, because the user dismissed them or their downloads started.
 *
 * **Example** (Dismiss the only failure)
 *
 * ```ts
 * import { withoutStartFailures } from "./StartFailures.model.js"
 * const failure = { at: 1, message: "", names: ["vsco:rei:media"], owner: "@rei", scope: null }
 * const notices = { failures: [failure], run: null }
 * withoutStartFailures({ names: failure.names, notices }).failures.length // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const withoutStartFailures = (input: {
  readonly names: ReadonlyArray<string>;
  readonly notices: StartNotices;
}): StartNotices => ({
  ...input.notices,
  failures: without(input.notices.failures, sharesName(input.names)),
});

/**
 * One notice for all failures of a profile that would read the same.
 *
 * **Example** (Two categories, one reason)
 *
 * ```ts
 * import { groupStartFailures } from "./StartFailures.model.js"
 * const failure = { at: 1, message: "The folder is gone", owner: "@rei", scope: null }
 * groupStartFailures([
 *   { ...failure, names: ["instagram:rei:posts"] },
 *   { ...failure, names: ["instagram:rei:reels"] },
 * ]).length // => 1
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const groupStartFailures = (failures: ReadonlyArray<StartFailure>): ReadonlyArray<StartFailureGroup> =>
  A.reduce(failures, A.empty<StartFailureGroup>(), (groups, { message, names, owner }) => {
    const reads = (group: StartFailureGroup) =>
      group.message === message && Str.toLowerCase(group.owner) === Str.toLowerCase(owner);
    return A.some(groups, reads)
      ? A.map(groups, (group) => (reads(group) ? { ...group, names: [...group.names, ...names] } : group))
      : [...groups, { message, names, owner }];
  });

/** A run of one address names its account by that address and has no site. */
const profileOf = (queue: MapQueueState, { account, site }: MapLabel) =>
  site === null ? profileAt(queue.url ?? account) : { owner: `@${account}`, profile: profileName(site, account) };

/**
 * Read a new status of the mapping queue. A run that is retried, started again or discarded takes its earlier failures
 * with it. A failure is reported once, so a dismissed one stays away until it happens again. A run left by a quit does
 * not know its reasons any more, so what was known about it stays. `scope` names the owner of the run in the status.
 *
 * **Example** (Nothing was mapped yet)
 *
 * ```ts
 * import { followRun } from "./StartFailures.model.js"
 * const notices = { failures: [], run: null }
 * followRun({ notices, now: 1, scope: "", status: { autoDownload: true, queue: null } }) === notices // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const followRun = (input: {
  readonly notices: StartNotices;
  readonly now: number;
  readonly scope: string;
  readonly status: MapQueueStatus;
}): StartNotices => {
  const { notices, now, scope, status } = input;
  const { queue } = status;
  const from = (owner: string) => without(notices.failures, (failure) => failure.scope === owner);
  if (queue === null) return notices.run === null ? notices : { failures: from(notices.run.scope), run: null };
  const known = notices.run?.id === queue.runId ? notices.run : null;
  const seen = known?.seen ?? -1;
  // Numbers grow within a run and a retry starts with none of them, so a list without an earlier one is a new list.
  const isNew = known === null || (seen >= 0 && A.every(queue.errors, (error) => error.id > seen));
  const isRestored = A.some(queue.errors, (error) => error.code === "previousFailure");
  const fresh = A.filter(queue.errors, (error) => isNew || error.id > seen);
  const failures = A.reduce(fresh, isNew && !isRestored ? from(scope) : notices.failures, (all, error) => {
    if (error.code !== "downloadFailed" || error.label === null) return all;
    const { owner, profile } = profileOf(queue, error.label);
    const names = [`${profile}:${error.label.category ?? ""}`];
    const failure = { at: now, message: error.message ?? "", names, owner, scope };
    return withStartFailure({ failure, notices: { ...notices, failures: all } }).failures;
  });
  return {
    failures,
    run: {
      downloads: status.autoDownload && (known?.downloads ?? !(isRestored || queue.phase === "paused")),
      id: queue.runId,
      scope,
      seen: A.reduce(fresh, isNew ? -1 : seen, (highest, error) => Math.max(highest, error.id)),
      since: known?.since ?? now,
    },
  };
};

/** Failures from before this run, once it has ended and downloaded all that it could. */
const olderThanRun = ({ failures, run }: StartNotices, { queue }: MapQueueStatus): ReadonlyArray<StartFailure> =>
  queue?.phase === "finished" && queue.errorCount === queue.errors.length && run?.id === queue.runId && run.downloads
    ? A.filter(failures, (failure) => failure.at < run.since)
    : [];

/**
 * The profiles of earlier failures that a finished run of a party may have solved. Only the party library can tell
 * which of them belong to the party.
 *
 * **Example** (Nothing to look up)
 *
 * ```ts
 * import { olderStartUrls } from "./StartFailures.model.js"
 * olderStartUrls({ notices: { failures: [], run: null }, status: { autoDownload: true, queue: null } }) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const olderStartUrls = (input: {
  readonly notices: StartNotices;
  readonly status: MapQueueStatus;
}): ReadonlyArray<string> =>
  typeof input.status.queue?.partyId === "string"
    ? A.dedupe(
        A.flatMap(olderThanRun(input.notices, input.status), ({ names }) =>
          A.flatMap(names, (name) => {
            const [site = "", account = ""] = Str.split(name, ":");
            const url = profileForAccount({ site, account })?.url;
            return url === undefined ? [] : [url];
          })
        )
      )
    : [];

/**
 * Remove the earlier failures whose downloads a finished run has started, whichever way they failed. The run covers
 * its own address, or for a party these `accounts`. A part that failed again in this run is not solved.
 *
 * **Example** (A run that goes on solves nothing yet)
 *
 * ```ts
 * import { withoutSolved } from "./StartFailures.model.js"
 * const failure = { at: 1, message: "", names: ["vsco:rei:media"], owner: "@rei", scope: null }
 * const notices = { failures: [failure], run: null }
 * withoutSolved({ accounts: [], notices, status: { autoDownload: true, queue: null } }).failures.length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const withoutSolved = (input: {
  readonly accounts: ReadonlyArray<{ readonly account: string; readonly site: string }>;
  readonly notices: StartNotices;
  readonly status: MapQueueStatus;
}): StartNotices => {
  const { accounts, notices, status } = input;
  const { queue } = status;
  const older = olderThanRun(notices, status);
  if (queue === null || older.length === 0) return notices;
  const covered = [
    ...(queue.url === null ? [] : [profileAt(queue.url).profile]),
    ...A.map(accounts, ({ account, site }) => profileName(site, account)),
  ];
  const failedAgain = (name: string) =>
    A.some(queue.errors, ({ label }) => {
      if (label === null) return true;
      const { profile } = profileOf(queue, label);
      return label.category === null ? Str.startsWith(`${profile}:`)(name) : name === `${profile}:${label.category}`;
    });
  const isSolved = (failure: StartFailure) => {
    const names = A.filter(failure.names, (name) => A.some(covered, (profile) => Str.startsWith(`${profile}:`)(name)));
    return names.length > 0 && !A.some(names, failedAgain);
  };
  return {
    ...notices,
    failures: without(notices.failures, (failure) => A.contains(older, failure) && isSolved(failure)),
  };
};

const decodeNotices = S.decodeUnknownOption(S.fromJsonString(StartNotices));
const encodeNotices = S.encodeOption(S.fromJsonString(StartNotices));

/**
 * Read the stored record. Text from another version counts as none.
 *
 * **Example** (Start without failures)
 *
 * ```ts
 * import { parseStartNotices } from "./StartFailures.model.js"
 * parseStartNotices(null) // => { failures: [], run: null }
 * ```
 *
 * @category codecs
 * @since 0.0.0
 */
export const parseStartNotices = (text: string | null): StartNotices =>
  Option.getOrElse(decodeNotices(text), () => none);

/**
 * Write the record as the text that {@link parseStartNotices} reads. There is nothing to store without a failure that
 * is open or was dismissed.
 *
 * **Example** (Nothing failed)
 *
 * ```ts
 * import { printStartNotices } from "./StartFailures.model.js"
 * printStartNotices({ failures: [], run: null }) // => null
 * ```
 *
 * @category codecs
 * @since 0.0.0
 */
export const printStartNotices = (notices: StartNotices): string | null =>
  notices.failures.length > 0 || (notices.run?.seen ?? -1) >= 0 ? Option.getOrNull(encodeNotices(notices)) : null;
