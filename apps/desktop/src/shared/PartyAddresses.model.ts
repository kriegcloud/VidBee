import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Option";
import * as Order from "effect/Order";
import * as R from "effect/Record";
import * as Str from "effect/String";
import { parsePartyPost, parsePartyProfile } from "./PartySourceUrls.model.js";
import type { SourceProfile } from "./PartySources.model.js";
import type { ProfileSite } from "./PartySourceUrls.model.js";

const $I = $DesktopId.create("shared/PartyAddresses.model");

/**
 * Why an address can be saved neither as an account nor as a website. A `post` belongs in the party's media links, a
 * `short` link hides its target, `profile` is a page of a supported site that names no profile, a `long` address has more
 * characters than the library stores, and `invalid` is not the address of a public web page.
 *
 * **Example** (Send a post to the media links instead)
 *
 * ```ts
 * import type { AddressProblem } from "./PartyAddresses.model.js"
 * export const isMedia = (reason: AddressProblem) => reason === "post"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AddressProblem = LiteralKit(["post", "short", "profile", "long", "invalid"]).pipe(
  $I.annoteSchema("AddressProblem", {
    description:
      "post: one post or media page. short: a short link that hides its target. profile: a page of a supported site that names no profile. long: more than 2,048 characters. invalid: not the address of a public web page.",
  })
);
/**
 * Decoded reason. See {@link AddressProblem} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type AddressProblem = typeof AddressProblem.Type;

/**
 * What a pasted address is for a party: a social account, a website or something that cannot be saved. Two websites with
 * the same key are the same page.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyAddress =
  | { readonly kind: "account"; readonly profile: SourceProfile }
  | { readonly kind: "website"; readonly url: string; readonly key: string }
  | { readonly kind: "problem"; readonly reason: AddressProblem };

interface Site {
  /** Every host name under which the site shows its profiles. */
  readonly hosts: RegExp;
  /** Pages that are neither a profile nor a post, but worth a bookmark. */
  readonly pages?: RegExp;
  /** A page of a profile that the parsers do not know, and the address of that profile. */
  readonly subpage?: readonly [page: RegExp, profile: string];
  /** The host name that the parsers know. */
  readonly www: string;
}
const sites: Readonly<Record<ProfileSite, Site>> = {
  github: { hosts: /^(?:www\.)?github\.com$/, www: "github.com", pages: /^\/[^/]+\/[^/]/ },
  discord: { hosts: /^(?:www\.)?discord\.com$/, www: "discord.com", pages: /^\/(?:channels|invite|servers)\/[^/]/ },
  instagram: {
    hosts: /^(?:(?:www|m)\.)?(?:instagram\.com|instagr\.am)$/,
    www: "www.instagram.com",
    subpage: [/^\/@([^/]+)\/?$/, "/$1/"],
  },
  x: {
    hosts: /^(?:(?:www|m|mobile)\.)?(?:x|twitter)\.com$/,
    www: "x.com",
    subpage: [/^\/@?([^/]+)(?:\/(?:articles|verified_followers))?\/?$/, "/$1"],
  },
  tiktok: { hosts: /^(?:(?:www|m|[a-z]{2})\.)?tiktok\.com$/, www: "www.tiktok.com" },
  threads: {
    hosts: /^(?:www\.)?threads\.(?:com|net)$/,
    www: "www.threads.com",
    subpage: [/^\/(@[^/]+)\/(?:replies|reposts)\/?$/, "/$1"],
  },
  snapchat: { hosts: /^(?:(?:www|m|story)\.)?snapchat\.com$/, www: "www.snapchat.com" },
  linkedin: {
    hosts: /^(?:(?:www|m|[a-z]{2})\.)?linkedin\.com$/,
    www: "www.linkedin.com",
    subpage: [/^\/in\/([^/]+)\/.+$/, "/in/$1/"],
    // The mapper cannot read a handle with a letter outside a-z, but the profile is still worth a bookmark. `/in/me` is
    // the page of whoever opens it.
    pages: /^\/(?:company|in(?!\/me(?:\/|$))|school|showcase)\/[^/]/,
  },
  vsco: { hosts: /^(?:www\.)?vsco\.co$/, www: "vsco.co" },
  pinterest: {
    hosts: /^(?:(?:www|m|[a-z]{2})\.)?pinterest\.(?:[a-z]{2,3}|com?\.[a-z]{2})$/,
    www: "www.pinterest.com",
    subpage: [/^\/([^/]+)\/_(?:saved|pins)\/?$/, "/$1/"],
  },
  facebook: {
    hosts: /^(?:(?:www|m|mbasic|web|touch|[a-z]{2}-[a-z]{2})\.)?(?:facebook|fb)\.com$/,
    www: "www.facebook.com",
    // A page without a user name is at `/p/Name-<id>`, and its account is at `/<id>`.
    subpage: [/^\/(?:p\/(?:[^/]*-)?(\d+)|([^/]+)\/(?:about|followers|friends|posts|videos))\/?$/, "/$1$2"],
    pages: /^\/(?:groups|p|pages)\/[^/]/,
  },
  reddit: { hosts: /^(?:(?:www|old|new|m|np)\.)?reddit\.com$/, www: "www.reddit.com" },
  pimpbunny: { hosts: /^(?:www\.)?pimpbunny\.com$/, www: "pimpbunny.com" },
  redgifs: { hosts: /^(?:(?:www|v3)\.)?redgifs\.com$/, www: "www.redgifs.com" },
  youtube: {
    hosts: /^(?:(?:(?:www|m|music)\.)?youtube\.com|youtu\.be)$/,
    www: "www.youtube.com",
    subpage: [/^\/(@[^/]+|channel\/[^/]+)\/(?:about|community|live|playlists|podcasts|posts|releases)\/?$/, "/$1"],
    pages: /^\/(?:c|user)\/[^/]/,
  },
  vk: { hosts: /^(?:(?:www|m|new)\.)?vk\.(?:com|ru|me)$/, www: "vk.com" },
  onlyfans: { hosts: /^(?:www\.)?onlyfans\.com$/, www: "onlyfans.com" },
  fansly: { hosts: /^(?:www\.)?fansly\.com$/, www: "fansly.com" },
};
/** Hosts and pages of supported sites that only forward to a profile or a post. VidBeep never follows them. */
const shortHosts = HashSet.make(
  "fans.ly",
  "fb.me",
  "fb.watch",
  "lnkd.in",
  "pic.twitter.com",
  "pin.it",
  "t.co",
  "t.snapchat.com",
  "vk.cc",
  "vm.tiktok.com",
  "vt.tiktok.com"
);
const shortPage = /^\/(?:share|t)\/[^/]/;
/** Hosts that wrap every link of a profile. The wrapped address is in the parameter `u`. */
const wrapper = /^lm?\.(?:facebook|instagram|threads)\.(?:com|net)$/;
/** Parts of a query that name the page a visitor came from, never the page itself. */
const tracker =
  /^(?:utm_[^=]*|_ga|fbclid|gbraid|gclid|igshid|igsh|mc_cid|mc_eid|mibextid|msclkid|ref_|spm_id_from|srsltid|ttclid|twclid|vd_source|wbraid|yclid)(?:=|$)/;
/** Sites that add `si` to each address they share. On any other site it can name a page. */
const shareHosts = /(?:^|\.)(?:soundcloud|spotify|youtube)\.com$/;
/** An address without its scheme, such as `imdb.com/name/nm0000000`. An email address does not match. */
const bareAddress = /^(?:[\p{L}\p{M}\p{N}-]+\.)+(?:[\p{L}\p{M}]{2,}|xn--[a-z0-9-]+)(?::\d+)?(?:[/?#]|$)/iu;
const longestAddress = 2048;
/** A host name on the public web: its last label is a word. This leaves out every IP address, `localhost` and home networks. */
const publicHost = /\.(?!(?:arpa|corp|home|internal|lan|local|localhost)\.?$)[a-z][a-z0-9-]*\.?$/;

/** The address of a public web page without a name or password in it, or null. */
const publicPage = (address: string): URL | null => {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  const open = /^https?:$/.test(url.protocol) && url.username === "" && url.password === "";
  return open && publicHost.test(url.hostname) ? url : null;
};

/** The host name of a web page as people read it. */
const readableHost = (url: URL): string => {
  const host = Str.replace(/\.$/, "")(url.hostname);
  const short = Str.replace(/^www\./, "")(host);
  return Str.includes(".")(short) ? short : host;
};

/** The parts of a query in their own spelling. `URLSearchParams` would damage every value that is not UTF-8. */
const queryParts = (url: URL) => Str.split("&")(Str.slice(1)(url.search));
/** Sorts parts by name only, as `URLSearchParams` does, so a repeated parameter keeps the order of its values. */
const byName = Order.mapInput(Order.String, (part: string) => Str.split("=")(part)[0]);

/** One key for the addresses of one page, whatever their scheme, `www.`, last slash or order of parameters. */
const websiteKey = (url: URL): string => {
  const query = new URLSearchParams(url.search);
  query.sort();
  const readable = query.toString();
  // Every value that is not UTF-8 reads as the same replacement character, so such a query keeps its own spelling.
  const search = Str.includes("%EF%BF%BD")(readable) ? A.join(A.sort(queryParts(url), byName), "&") : readable;
  // Other fragments only scroll. These select a page of an app, or a folder of MEGA (`#F!`).
  const route = /^#(?:\/|F?!)/.test(url.hash) ? url.hash : "";
  return `${readableHost(url)}${url.port === "" ? "" : `:${url.port}`}${Str.replace(/\/+$/, "")(url.pathname)}${search === "" ? "" : `?${search}`}${route}`;
};

/** A URL may hold these characters as they are, but the graph export needs an IRI, which may not. */
const encodedIri = (href: string): string =>
  A.join(
    A.map(Str.split("")(href), (sign) => (/[\\^`{|}]/.test(sign) ? encodeURIComponent(sign) : sign)),
    ""
  );

const website = (address: URL): PartyAddress => {
  const kept = new URL(address.href);
  const shares = shareHosts.test(readableHost(address));
  kept.search = A.join(
    A.filter(queryParts(address), (part) => !(tracker.test(part) || (shares && /^si(?:=|$)/.test(part)))),
    "&"
  );
  const url = new URL(encodedIri(kept.href));
  return url.href.length > longestAddress
    ? { kind: "problem", reason: "long" }
    : { kind: "website", url: url.href, key: websiteKey(url) };
};

/** The account or post at an address of a supported site, or null. */
const supported = (address: string): PartyAddress | null => {
  const profile = parsePartyProfile(address);
  if (profile !== null) return { kind: "account", profile };
  return parsePartyPost(address) === null ? null : { kind: "problem", reason: "post" };
};

/**
 * Sorts one pasted address offline. The window and the library both use it, so they agree on every address.
 *
 * **Example** (Tell a profile from a website)
 *
 * ```ts
 * import { classifyPartyAddress } from "./PartyAddresses.model.js"
 *
 * export const account = classifyPartyAddress("https://x.com/quartz_demo").kind
 * export const website = classifyPartyAddress("imdb.com/name/nm0000000").kind
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const classifyPartyAddress = (input: string): PartyAddress => {
  const text = Str.trim(input);
  if (text.length > longestAddress) return { kind: "problem", reason: "long" };
  const url = publicPage(bareAddress.test(text) ? `https://${text}` : text);
  if (url === null) return { kind: "problem", reason: "invalid" };
  const host = Str.replace(/\.$/, "")(url.hostname);
  if (HashSet.has(shortHosts, host)) return { kind: "problem", reason: "short" };
  if (wrapper.test(host)) {
    const target = url.searchParams.get("u");
    return target === null ? { kind: "problem", reason: "short" } : classifyPartyAddress(target);
  }
  const known = supported(url.href);
  if (known !== null) return known;
  const site = O.getOrUndefined(A.findFirst(R.values(sites), ({ hosts }) => hosts.test(host)));
  if (site === undefined) return website(url);
  const { www, subpage, pages } = site;
  if (shortPage.test(url.pathname)) return { kind: "problem", reason: "short" };
  const local = new URL(url.href);
  local.hostname = www;
  const page = supported(local.href);
  if (page !== null) return page;
  if (subpage?.[0].test(local.pathname) === true) {
    local.pathname = Str.replace(subpage[0], subpage[1])(local.pathname);
    const profile = supported(local.href);
    if (profile !== null) return profile;
  }
  return pages?.test(url.pathname) === true ? website(url) : { kind: "problem", reason: "profile" };
};

/**
 * The host name that stands for a website without a name of its own.
 *
 * **Example** (Name a saved website)
 *
 * ```ts
 * import { websiteHost } from "./PartyAddresses.model.js"
 *
 * export const title = (site: { readonly label: string | null; readonly url: string }) =>
 *   site.label ?? websiteHost(site.url)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const websiteHost = (address: string): string => readableHost(new URL(address));
