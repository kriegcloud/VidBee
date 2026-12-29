import { $DesktopId } from "@vidbee/identity/packages";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { parsePartyPost } from "./PartySourceUrls.model.js";
import type { SourceLink } from "./PartySources.model.js";

const $I = $DesktopId.create("shared/PartyLinkedMedia.model");
const LinkedItem = S.Struct({
  externalUrl: S.String.pipe(S.NullOr, S.optionalKey),
  originalAuthor: S.String.pipe(S.NullOr, S.optionalKey),
}).pipe($I.annoteSchema("LinkedItem", { description: "The source that a mapped social post names for its media." }));

/**
 * Read only the linked sources of a saved social map. Its lists and items keep the order of the full map, so an item
 * can be found by its list and position. Maps of earlier versions have no such fields.
 *
 * **Example** (Read the links of a map)
 *
 * ```ts
 * import { LinkedInventoryJson } from "./PartyLinkedMedia.model.js"
 * import * as S from "effect/Schema"
 * export const links = S.decodeOption(LinkedInventoryJson)('{"categories":{"posts":{"items":[{"originalAuthor":"river"}]}}}')
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LinkedInventoryJson = S.fromJsonString(
  S.Struct({ categories: S.Record(S.String, S.Struct({ items: S.Array(LinkedItem) })) })
).pipe($I.annoteSchema("LinkedInventoryJson", { description: "The linked sources of a saved social map." }));
/**
 * Decoded linked sources of a social map. See {@link LinkedInventoryJson} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type LinkedInventoryJson = typeof LinkedInventoryJson.Type;

const parseUrl = O.liftThrowable((href: string) => new URL(href));
const pageUrl = (text: string | null | undefined): URL | undefined => {
  const url = O.getOrUndefined(parseUrl(Str.trim(text ?? "")));
  return url !== undefined &&
    /^https?:$/.test(url.protocol) &&
    url.username === "" &&
    url.password === "" &&
    url.href.length <= 2048
    ? url
    : undefined;
};
// RedGIFs names one clip on its page, in its player and in the address of the file itself.
const watchPage = (url: URL): string => {
  if (!/^(?:[a-z0-9-]+\.)?redgifs\.com$/.test(url.hostname)) return url.href;
  const id = /^\/(?:watch|ifr|i)\/([a-z0-9]{2,100})(?:\.[a-z0-9]+)?\/?$/i.exec(url.pathname)?.[1];
  return id === undefined ? url.href : `https://www.redgifs.com/watch/${id}`;
};

/**
 * Resolve the source that a social post names for its media. `site` and `post` are set only when the address names one
 * publication of another supported site. Posts of Reddit itself and of paid sites never stand for the linked media.
 * The original author is a reference to show. It never claims an account.
 *
 * **Example** (Resolve the player address of a clip)
 *
 * ```ts
 * import { linkedSource } from "./PartyLinkedMedia.model.js"
 * export const link = linkedSource({ externalUrl: "https://www.redgifs.com/ifr/QuietDemo", originalAuthor: "river" })
 * ```
 *
 * @category parsers
 * @since 0.0.0
 */
export const linkedSource = ({ externalUrl, originalAuthor }: typeof LinkedItem.Type): SourceLink | undefined => {
  const page = pageUrl(externalUrl);
  const name = Str.trim(originalAuthor ?? "");
  const author = name === "" || name.length > 2048 ? null : name;
  if (page === undefined) return author === null ? undefined : { site: null, post: null, url: null, author };
  const found = parsePartyPost(watchPage(page));
  return found === null || found.site === "reddit" || found.site === "onlyfans" || found.site === "fansly"
    ? { site: null, post: null, url: page.href, author }
    : { site: found.site, post: found.post, url: found.url, author };
};
