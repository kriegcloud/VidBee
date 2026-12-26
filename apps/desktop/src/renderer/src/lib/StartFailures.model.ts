import * as A from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { browserRoute, parsePartyProfile, profileForAccount } from "../../../shared/PartySourceUrls.model.js";
import type { MapDownload } from "../../../shared/PartyMapQueue.model.js";

/**
 * Downloads that could not start by themselves after a map. `name` is the mapped part of the profile, whichever way it
 * was mapped, so the next downloads of that part solve it. An empty `message` means that no reason is known.
 *
 * **Example** (See whether the reason is known)
 *
 * ```ts
 * import type { StartFailure } from "./StartFailures.model.js"
 * export const hasReason = (failure: StartFailure) => failure.message !== ""
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const StartFailure = S.Struct({ at: S.Finite, message: S.String, name: S.String, owner: S.String });
/**
 * Decoded failure. See {@link StartFailure} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type StartFailure = typeof StartFailure.Type;

/**
 * What Home knows about downloads that did not start. `seen` is the time of the last download that the mapping queue
 * told it about, so a notice that was dismissed stays away until the downloads fail to start again.
 *
 * **Example** (Start without failures)
 *
 * ```ts
 * import { StartNotices } from "./StartFailures.model.js"
 * import * as S from "effect/Schema"
 * S.is(StartNotices)({ failures: [], seen: 0 }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const StartNotices = S.Struct({
  failures: S.Array(StartFailure),
  seen: S.Finite.check(S.isGreaterThanOrEqualTo(0)),
});
/**
 * Decoded record. See {@link StartNotices} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type StartNotices = typeof StartNotices.Type;

/**
 * Failures of one profile that read the same and share one notice. `site` is null for a page that no site is known for.
 *
 * **Example** (Name the notice)
 *
 * ```ts
 * import type { StartFailureGroup } from "./StartFailures.model.js"
 * export const title = (group: StartFailureGroup) => `${group.owner} (${group.site})`
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface StartFailureGroup {
  readonly message: string;
  readonly names: ReadonlyArray<string>;
  readonly owner: string;
  readonly site: string | null;
}

const none: StartNotices = { failures: [], seen: 0 };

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
}): string => `${part.site}:${Str.toLowerCase(part.account)}:${part.category}`;

/** A name starts with its site, or is the address of a page that no site is known for. */
const siteOf = (name: string): string | null => (Str.includes("://")(name) ? null : Str.split(":")(name)[0]);

/** A chat or a page of purchases has no account in its address, so its number stands in for one. */
const nameAt = (url: string, category: string): string => {
  const route = browserRoute(url);
  if (route?.chatId !== undefined) return startName({ site: "onlyfans", account: `chat/${route.chatId}`, category });
  if (route?.purchasedUserId !== undefined) {
    return startName({ site: "onlyfans", account: `purchased/${route.purchasedUserId}`, category });
  }
  const profile = parsePartyProfile(url);
  return profile === null ? `${url}:${category}` : startName({ ...profile, category });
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
 * The name of a page that is mapped in the browser. The page itself names it: a chat is never known by its creator.
 *
 * **Example** (Name a chat)
 *
 * ```ts
 * import { browserStartName } from "./StartFailures.model.js"
 * browserStartName("https://onlyfans.com/my/chats/chat/7") // => "onlyfans:chat/7:messages"
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const browserStartName = (url: string): string => nameAt(url, browserCategory(url));

const withoutCall = Str.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
/**
 * Why a call to the main process failed, in the words of the mapping queue: without the name of the call. Empty when
 * no reason is known.
 *
 * **Example** (Leave out the name of the call)
 *
 * ```ts
 * import { startReason } from "./StartFailures.model.js"
 * startReason(new Error("Error invoking remote method 'download.start': Error: No space left")) // => "No space left"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const startReason = (error: unknown): string => (P.isError(error) ? withoutCall(error.message) : "");

/** A run of one address names its account by that address. The profile it leads to may be on the page of this part. */
const ownerOf = ({ label: { account, site }, url }: MapDownload): string => {
  const handle = site === null ? (parsePartyProfile(account) ?? parsePartyProfile(url))?.account : account;
  return handle === undefined ? account : `@${handle}`;
};

const without = (
  failures: ReadonlyArray<StartFailure>,
  isGone: (failure: StartFailure) => boolean
): ReadonlyArray<StartFailure> =>
  A.some(failures, isGone) ? A.filter(failures, (failure) => !isGone(failure)) : failures;

/**
 * Add a failure. It replaces what was known about the same part of the profile.
 *
 * **Example** (A map by hand fails)
 *
 * ```ts
 * import { withStartFailure } from "./StartFailures.model.js"
 * const failure = { at: 1, message: "The folder is gone", name: "vsco:rei:media", owner: "@rei" }
 * withStartFailure({ failure, notices: { failures: [], seen: 0 } }).failures.length // => 1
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
  failures: [...without(input.notices.failures, ({ name }) => name === input.failure.name), input.failure],
});

/**
 * Remove the failures with these names, because the user dismissed them or their downloads started.
 *
 * **Example** (Dismiss the only failure)
 *
 * ```ts
 * import { withoutStartFailures } from "./StartFailures.model.js"
 * const failure = { at: 1, message: "", name: "vsco:rei:media", owner: "@rei" }
 * withoutStartFailures({ names: [failure.name], notices: { failures: [failure], seen: 0 } }).failures.length // => 0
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
  failures: without(input.notices.failures, ({ name }) => A.contains(input.names, name)),
});

/**
 * Learn from the mapping queue which downloads started or failed. A start solves what failed before it in the same
 * part, whichever way that was mapped. What was learned already, or is older than a map by hand, changes nothing.
 *
 * **Example** (The queue starts what failed by hand)
 *
 * ```ts
 * import { withDownloads } from "./StartFailures.model.js"
 * const failure = { at: 1, message: "", name: "vsco:rei:media", owner: "@rei" }
 * const label = { account: "rei", category: "media", labelKey: null, site: "vsco" }
 * const started = { at: 2, label, message: null, url: "https://vsco.co/rei/gallery" }
 * withDownloads({ downloads: [started], notices: { failures: [failure], seen: 0 } }) // => { failures: [], seen: 2 }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const withDownloads = (input: {
  readonly downloads: ReadonlyArray<MapDownload>;
  readonly notices: StartNotices;
}): StartNotices =>
  A.reduce(input.downloads, input.notices, (notices, download) => {
    const { at, label, message, url } = download;
    if (at <= notices.seen) return notices;
    const known: StartNotices = { ...notices, seen: at };
    // A page in the browser is one part, whatever its category is called.
    const name = browserRoute(url) === null ? nameAt(url, label.category ?? "") : browserStartName(url);
    if (A.some(notices.failures, (failure) => failure.name === name && failure.at > at)) return known;
    return message === null
      ? withoutStartFailures({ names: [name], notices: known })
      : withStartFailure({ failure: { at, message, name, owner: ownerOf(download) }, notices: known });
  });

/**
 * One notice for all failures of a profile that would read the same. One name on two sites is two profiles.
 *
 * **Example** (Two categories, one reason)
 *
 * ```ts
 * import { groupStartFailures } from "./StartFailures.model.js"
 * const failure = { at: 1, message: "The folder is gone", owner: "@rei" }
 * groupStartFailures([
 *   { ...failure, name: "instagram:rei:posts" },
 *   { ...failure, name: "instagram:rei:reels" },
 * ]).length // => 1
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const groupStartFailures = (failures: ReadonlyArray<StartFailure>): ReadonlyArray<StartFailureGroup> =>
  A.reduce(failures, A.empty<StartFailureGroup>(), (groups, { message, name, owner }) => {
    const site = siteOf(name);
    const reads = (group: StartFailureGroup) =>
      group.message === message && group.site === site && Str.toLowerCase(group.owner) === Str.toLowerCase(owner);
    return A.some(groups, reads)
      ? A.map(groups, (group) => (reads(group) ? { ...group, names: [...group.names, name] } : group))
      : [...groups, { message, names: [name], owner, site }];
  });

/**
 * The address of the profile that a notice is about. A chat, purchases or a page that no site is known for lead to no
 * profile.
 *
 * **Example** (Find the profile of a notice)
 *
 * ```ts
 * import { startFailureProfile } from "./StartFailures.model.js"
 * const group = { message: "The folder is gone", names: ["x:rei:media"], owner: "@rei", site: "x" }
 * startFailureProfile(group) // => "https://x.com/rei"
 * ```
 *
 * @category getters
 * @since 0.0.0
 */
export const startFailureProfile = ({ names, site }: StartFailureGroup): string | null => {
  const account = Str.split(":")(names[0] ?? "")[1];
  return site === null || account === undefined ? null : (profileForAccount({ site, account })?.url ?? null);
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
 * parseStartNotices(null) // => { failures: [], seen: 0 }
 * ```
 *
 * @category codecs
 * @since 0.0.0
 */
export const parseStartNotices = (text: string | null): StartNotices =>
  Option.getOrElse(decodeNotices(text), () => none);

/**
 * Write the record as the text that {@link parseStartNotices} reads.
 *
 * **Example** (Store and read again)
 *
 * ```ts
 * import { parseStartNotices, printStartNotices } from "./StartFailures.model.js"
 * parseStartNotices(printStartNotices({ failures: [], seen: 2 })) // => { failures: [], seen: 2 }
 * ```
 *
 * @category codecs
 * @since 0.0.0
 */
export const printStartNotices = (notices: StartNotices): string =>
  Option.getOrElse(encodeNotices(notices), () => "{}");
