import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { OnlyFansProfileSchema } from "@vidbee/downloader-core/onlyfans-profile";
import { InstagramInventoryJson, SocialInventoryJson } from "@vidbee/downloader-core/ProfilePersistence.model";
import { SocialMediaOptionsSchema } from "@vidbee/downloader-core/social-media";
import Database from "better-sqlite3";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as M from "effect/MutableHashMap";
import * as H from "effect/MutableHashSet";
import * as O from "effect/Option";
import { Path } from "effect/Path";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { LinkedInventoryJson, linkedSource } from "../../../shared/PartyLinkedMedia.model.js";
import { BrowserManifestJson, ManifestRow, SourceContext } from "../../../shared/PartySources.model.js";
import {
  browserRoute,
  browserSite,
  parsePartyPost,
  parsePartyProfile,
  profileForAccount,
} from "../../../shared/PartySourceUrls.model.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type {
  SourceFile,
  SourceIssue,
  SourcePost,
  SourceProfile,
  SourceScan,
} from "../../../shared/PartySources.model.js";
import type { Shortage } from "./PartyEvidence.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { Publication } from "./PartySocial.js";

export { parsePartyProfile } from "../../../shared/PartySourceUrls.model.js";
export type {
  SourceFile,
  SourceIssue,
  SourcePost,
  SourceProfile,
  SourceScan,
} from "../../../shared/PartySources.model.js";

const maxInventoryBytes = 16 * 1024 * 1024;
const maxManifestMembers = 1024;
const inventoryDirectories = ["instagram-profiles", "social-profiles", "onlyfans-profiles", "fansly-profiles"];
const keepIndex = "1 minute";
const browserJson = S.fromJsonString(OnlyFansProfileSchema);
const decodeLinks = S.decodeOption(LinkedInventoryJson);
const decodeContext = S.decodeUnknownResult(SourceContext);
const decodeSocialOptions = S.decodeUnknownResult(SocialMediaOptionsSchema);
const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);
const onNode = <X, E>(effect: Effect.Effect<X, E, FileSystem | Path>): Effect.Effect<X, E> =>
  Layer.build(platform).pipe(
    Effect.flatMap((services) => Effect.provideContext(effect, services)),
    Effect.scoped
  );
const extension =
  /\.(?:jpe?g|png|webp|gif|avif|hei[cf]|bmp|tiff?|jxl|mp4|webm|mkv|mov|m4v|avi|wmv|flv|mpg|mpeg|ts|m4a|mp3|aac|opus|ogg|oga|wav|flac|alac|aiff|mka|wma)$/i;

type ProfileInputs = {
  readonly profiles?: readonly SourceProfile[];
  readonly knownProfiles?: readonly SourceProfile[];
};
/**
 * A file that an earlier scan saved for a task, at the path where it is now.
 *
 * @category models
 * @since 0.0.0
 */
export interface LocatedFile {
  readonly member?: string;
  readonly path: string;
  readonly post: string;
}
/**
 * A page of completed tasks plus optional profile hints and lookup functions for reported members and subscriptions.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyTaskBatch = ProfileInputs & {
  readonly tasks: readonly Task[];
  readonly members: (taskId: string) => readonly string[];
  readonly located?: (taskId: string) => readonly LocatedFile[];
  /** True for a file that the library should hold but does not. It counts as missing, not as forgotten. */
  readonly unread?: (path: string) => boolean;
  readonly publications?: (taskId: string) => readonly Publication[];
  readonly subscription: (taskId: string, subscriptionId?: string) => SourceProfile | null;
};

interface IndexedPost {
  readonly members: readonly string[];
  readonly observation: SourcePost;
}
interface BrowserMember {
  readonly entry: IndexedPost;
  readonly member: string;
}
type Lookup<V> = M.MutableHashMap<string, V>;
const at = <V>(map: Lookup<V>, key: string): V | undefined => O.getOrUndefined(M.get(map, key));
const add = <V>(map: Lookup<V[]>, key: string, value: V): void => {
  const list = at(map, key);
  if (list === undefined) M.set(map, key, [value]);
  else list.push(value);
};
const profileKey = (profile: SourceProfile): string => `${profile.site}\0${profile.account}`;
const postKey = (site: string, post: string): string => `${site}\0${post}`;
const observationKey = (post: SourcePost): string => `${profileKey(post.profile)}\0${post.listing}\0${post.post}`;

const createIndex = () => ({
  profiles: M.empty<string, SourceProfile>(),
  // Profiles with a saved map, whether or not each of its lists reached the end.
  mapped: M.empty<string, SourceProfile>(),
  pictures: M.empty<string, { readonly profile: SourceProfile; readonly url: string }>(),
  observations: M.empty<string, IndexedPost>(),
  byPost: M.empty<string, string[]>(),
  byNativePost: M.empty<string, string[]>(),
  // Posts of another site that name this publication as the source of their media.
  byLink: M.empty<string, string[]>(),
  byInstagramMember: M.empty<string, string[]>(),
  byBrowserMember: M.empty<string, BrowserMember[]>(),
  issues: [] as SourceIssue[],
  // A folder or file could not be read. The next scan has to try again.
  unreadable: false,
});
/**
 * Read-only inventory snapshot reused across completed-task batches in the same refresh.
 *
 * @category models
 * @since 0.0.0
 */
export type PartySourceIndex = ReturnType<typeof createIndex>;

const validatedProfile = (hint: SourceProfile): SourceProfile | null => {
  const profile = parsePartyProfile(hint.url);
  return profile?.site === hint.site && profile.account === Str.toLowerCase(hint.account) ? profile : null;
};

const rememberProfile = (index: PartySourceIndex, profile: SourceProfile) => {
  M.set(index.profiles, profileKey(profile), profile);
};

const rememberPost = (index: PartySourceIndex, entry: IndexedPost, native?: string): void => {
  const { observation, members } = entry;
  const key = observationKey(observation);
  const previous = at(index.observations, key);
  const chosen =
    previous === undefined || (previous.observation.expected ?? 0) < (observation.expected ?? 0)
      ? observation
      : previous.observation;
  const link = chosen.link ?? observation.link ?? previous?.observation.link;
  const kept = link === undefined ? chosen : { ...chosen, link };
  // Two saved inventories of one listing name the members of both.
  const named = A.dedupe([...(previous?.observation.members ?? []), ...(observation.members ?? [])]);
  const merged =
    previous === undefined
      ? entry
      : {
          observation: named.length === 0 ? kept : { ...kept, members: named },
          members: A.dedupe([...previous.members, ...members]),
        };
  M.set(index.observations, key, merged);
  if (previous === undefined) add(index.byPost, postKey(observation.profile.site, observation.post), key);
  if (typeof link?.site === "string" && typeof link.post === "string") {
    const target = postKey(link.site, link.post);
    if (!(at(index.byLink, target) ?? []).includes(key)) add(index.byLink, target, key);
  }
  if (native !== undefined && native !== "" && !Str.includes("\0")(native)) {
    const alias = `${profileKey(observation.profile)}\0${observation.listing}\0${native}`;
    if (!(at(index.byNativePost, alias) ?? []).includes(key)) add(index.byNativePost, alias, key);
  }
  if (observation.profile.site === "instagram") {
    const known = H.fromIterable(previous?.members ?? []);
    for (const member of A.dedupe(members)) {
      if (!H.has(known, member)) add(index.byInstagramMember, `${profileKey(observation.profile)}\0${member}`, key);
    }
  }
};

// Every list that a saved map left unfinished is a gap of the mapped account.
const rememberMap = (
  index: PartySourceIndex,
  profile: SourceProfile,
  reference: string,
  open: ReadonlyArray<string>
) => {
  M.set(index.mapped, profileKey(profile), profile);
  for (const listing of open)
    index.issues.push({ kind: "coverage", reference, account: profile, ...(listing === "" ? {} : { listing }) });
};

const settle = <X>(operation: () => X) => Effect.try({ try: operation, catch: () => "source-read-failed" as const });

const readText = Effect.fnUntraced(function* (files: FileSystem, file: string, cap: number) {
  const initial = yield* files.stat(file);
  if (initial.type !== "File" || initial.size > cap) return null;
  const handle = yield* files.open(file, { flag: "r" });
  const current = yield* handle.stat;
  if (current.type !== "File" || current.size > cap) return null;
  const bytes = new Uint8Array(Number(current.size) + 1);
  let used = 0;
  while (used < bytes.length) {
    const count = yield* handle.read(bytes.subarray(used));
    if (count === 0) break;
    used += count;
  }
  return used === Number(current.size) ? new TextDecoder().decode(bytes.subarray(0, used)) : null;
}, Effect.scoped);

const readInstagram = Effect.fnUntraced(function* (index: PartySourceIndex, text: string, reference: string) {
  const inventory = yield* S.decodeEffect(InstagramInventoryJson)(text);
  const profile = parsePartyProfile(inventory.profile.profileUrl);
  if (profile?.site !== "instagram" || profile.account !== Str.toLowerCase(inventory.profile.username)) return false;
  rememberProfile(index, profile);
  const url = inventory.profile.avatarUrl;
  if (url !== undefined) M.set(index.pictures, profileKey(profile), { profile, url });
  const open = A.filter(inventory.categories, ({ state }) => state !== "ready" && state !== "empty");
  rememberMap(
    index,
    profile,
    reference,
    A.map(open, ({ category }) => category)
  );
  if (!inventory.complete && open.length === 0) index.issues.push({ kind: "coverage", reference, account: profile });
  for (const category of inventory.categories) {
    for (const item of category.items ?? []) {
      const source = parsePartyPost(item.url);
      if (source?.site !== profile.site) {
        index.issues.push({ kind: "inventory", reference });
        continue;
      }
      const members = A.dedupe(item.assetIds ?? []);
      // Name the members only when a finished category identified every asset.
      // A partial list would withdraw members that are still published.
      const named = category.state === "ready" && members.length > 0 && members.length === item.assetCount;
      rememberPost(index, {
        observation: {
          profile,
          listing: category.category,
          post: source.post,
          url: source.url,
          expected: item.assetCount,
          ...(source.author === undefined ? {} : { author: source.author }),
          ...(named ? { members } : {}),
        },
        members: item.assetIds ?? [],
      });
    }
  }
  return true;
});

const readSocial = Effect.fnUntraced(function* (index: PartySourceIndex, text: string, reference: string) {
  const inventory = yield* S.decodeEffect(SocialInventoryJson)(text);
  const profile = parsePartyProfile(inventory.profileUrl);
  if (profile?.site !== inventory.platform || profile.account !== Str.toLowerCase(inventory.owner)) return false;
  rememberProfile(index, profile);
  rememberMap(
    index,
    profile,
    reference,
    A.filterMap(R.toEntries(inventory.categories), ([listing, { state }]) =>
      state === "complete" ? Result.fail(null) : Result.succeed(listing)
    )
  );
  // The shared map model does not name these fields yet and leaves them out.
  const links = profile.site === "reddit" ? O.getOrUndefined(decodeLinks(text)) : undefined;
  for (const [listing, category] of R.toEntries(inventory.categories)) {
    for (const [position, item] of category.items.entries()) {
      const named = links?.categories[listing]?.items[position];
      const link = named === undefined ? undefined : linkedSource(named);
      const source = parsePartyPost(item.url);
      if (source?.site !== profile.site || listing === "" || Str.includes("\0")(listing)) {
        index.issues.push({ kind: "inventory", reference });
        continue;
      }
      const author =
        source.author ??
        (profile.site === "x" || profile.site === "tiktok"
          ? profileForAccount({ site: profile.site, account: item.author })?.account
          : undefined);
      rememberPost(
        index,
        {
          observation: {
            profile,
            listing,
            post: source.post,
            url: source.url,
            expected: item.images + item.videos,
            media: item.images > 0 ? (item.videos > 0 ? "mixed" : "image") : item.videos > 0 ? "video" : "unknown",
            ...(author === undefined ? {} : { author }),
            ...(item.publishedAt === undefined ? {} : { publishedAt: item.publishedAt }),
            ...(link === undefined ? {} : { link }),
          },
          members: [],
        },
        item.id
      );
    }
  }
  return true;
});

type BrowserRoute = NonNullable<ReturnType<typeof browserRoute>>;
type BrowserItem = Pick<(typeof OnlyFansProfileSchema.Type.items)[number], "id" | "postId" | "category">;
interface PurchasedInventory {
  readonly complete: boolean;
  readonly items: readonly BrowserItem[];
  readonly reference: string;
  readonly route: BrowserRoute;
  readonly userId: string;
}

const rememberBrowserPosts = (
  index: PartySourceIndex,
  route: BrowserRoute,
  profile: SourceProfile,
  items: readonly BrowserItem[]
) => {
  rememberProfile(index, profile);
  const site = route.site;
  const postGroups = M.empty<string, { observation: SourcePost; members: string[] }>();
  for (const item of items) {
    const scope =
      route.chatId !== undefined
        ? `chat:${route.chatId}:${route.chatRoute ?? "messages"}`
        : route.purchasedUserId !== undefined
          ? `purchased:${route.purchasedUserId}:${route.purchasedRoute ?? "all"}`
          : null;
    const listing = scope === null ? item.category : `${scope}:${item.category}`;
    const post = route.chatId === undefined ? item.postId : `chat:${route.chatId}:${item.postId}`;
    const url =
      scope !== null
        ? route.profileUrl
        : site === "onlyfans"
          ? `https://onlyfans.com/${item.postId}/${profile.account}`
          : `https://fansly.com/post/${item.postId}`;
    const observation: SourcePost = {
      profile,
      listing,
      post,
      url,
      expected: null,
      media: item.category === "photos" ? "image" : "video",
    };
    const key = observationKey(observation);
    const prior = at(postGroups, key);
    if (prior === undefined) M.set(postGroups, key, { observation, members: [item.id] });
    else prior.members.push(item.id);
  }
  for (const group of M.values(postGroups)) {
    const members = A.dedupe(group.members);
    const entry = { observation: { ...group.observation, expected: members.length, members }, members };
    rememberPost(index, entry);
    for (const member of members) {
      add(index.byBrowserMember, `${site}\0${route.profileUrl}\0${member}`, { entry, member });
      if (route.chatId !== undefined) {
        add(index.byBrowserMember, `chat\0${route.chatId}\0${member}`, { entry, member });
      }
    }
  }
};

const readBrowser = Effect.fnUntraced(function* (
  index: PartySourceIndex,
  text: string,
  reference: string,
  site: string,
  creators: Lookup<SourceProfile[]>,
  purchases: PurchasedInventory[]
) {
  const inventory = yield* S.decodeEffect(browserJson)(text);
  const route = browserRoute(inventory.profileUrl);
  if (route?.site !== site || route.username !== inventory.username) return false;
  const complete = inventory.state === "complete";
  if (route.purchasedUserId !== undefined) {
    if (
      (inventory.purchasedUserId !== undefined && inventory.purchasedUserId !== route.purchasedUserId) ||
      (inventory.purchasedRoute !== undefined && inventory.purchasedRoute !== route.purchasedRoute) ||
      inventory.chatId !== undefined
    )
      return false;
    purchases.push({
      route,
      reference,
      complete,
      userId: route.purchasedUserId,
      items: A.map(inventory.items, ({ id, postId, category }) => ({ id, postId, category })),
    });
    return true;
  }
  const profile =
    route.chatId === undefined
      ? parsePartyProfile(route.profileUrl)
      : profileForAccount({ site, account: inventory.creatorUsername ?? "" });
  if (profile === null) return false;
  // The capture owner records linkedChatId on the creator map after identifying the chat participant.
  if (site === "onlyfans" && route.chatId === undefined && inventory.linkedChatId !== undefined) {
    add(creators, inventory.linkedChatId, profile);
  }
  rememberMap(index, profile, reference, complete ? [] : [""]);
  rememberBrowserPosts(index, route, profile, inventory.items);
  return true;
});

/**
 * Read the desktop's saved profile inventories once per scan and retain partial coverage for unusable inputs.
 *
 * **Example** (Load a disposable profile's inventories)
 *
 * ```ts
 * import { loadPartySourceIndex } from "./PartySources.driver.js"
 * export const load = (userData: string): ReturnType<typeof loadPartySourceIndex> => loadPartySourceIndex({ userData })
 * ```
 *
 * @category sources
 * @since 0.0.0
 */
export const loadPartySourceIndex = Effect.fnUntraced(function* (input: ProfileInputs & { readonly userData: string }) {
  const index = createIndex();
  const creators = M.empty<string, SourceProfile[]>();
  const purchases: PurchasedInventory[] = [];
  const files = yield* FileSystem;
  const paths = yield* Path;
  for (const hint of input.knownProfiles ?? []) {
    const profile = validatedProfile(hint);
    if (profile !== null) rememberProfile(index, profile);
  }
  for (const directory of inventoryDirectories) {
    const root = paths.join(input.userData, directory);
    const found = yield* Effect.result(files.readDirectoryEntries(root));
    if (Result.isFailure(found)) {
      if (found.failure.reason._tag !== "NotFound") {
        index.unreadable = true;
        index.issues.push({ kind: "inventory", reference: directory });
      }
      continue;
    }
    for (const file of found.success) {
      if (file.type !== "File" || !Str.endsWith(".json")(file.name)) continue;
      const reference = `${directory}/${file.name}`;
      const text = yield* Effect.result(readText(files, paths.join(root, file.name), maxInventoryBytes));
      if (Result.isFailure(text)) index.unreadable = true;
      if (Result.isFailure(text) || text.success === null) {
        index.issues.push({ kind: "inventory", reference });
        continue;
      }
      const decode =
        directory === "instagram-profiles"
          ? readInstagram(index, text.success, reference)
          : directory === "social-profiles"
            ? readSocial(index, text.success, reference)
            : readBrowser(
                index,
                text.success,
                reference,
                directory === "onlyfans-profiles" ? "onlyfans" : "fansly",
                creators,
                purchases
              );
      const decoded = yield* Effect.result(decode);
      if (Result.isFailure(decoded) || !decoded.success) index.issues.push({ kind: "inventory", reference });
      yield* Effect.yieldNow;
    }
  }
  for (const purchase of purchases) {
    const bindings = M.fromIterable(
      A.map(at(creators, purchase.userId) ?? [], (profile) => [profileKey(profile), profile] as const)
    );
    const [profile] = M.values(bindings);
    if (M.size(bindings) === 1 && profile !== undefined) {
      rememberMap(index, profile, purchase.reference, purchase.complete ? [] : [""]);
      rememberBrowserPosts(index, purchase.route, profile, purchase.items);
    } else {
      index.issues.push({ kind: "coverage", reference: purchase.reference });
    }
    yield* Effect.yieldNow;
  }
  return index;
}, onNode);

// Names every inventory file with its version, in the order in which a load reads them.
// Without a version for each file there is no answer, because a change would go unnoticed.
const inventoryVersions = Effect.fnUntraced(function* (userData: string, inspect: PartyFiles["inspect"]) {
  const files = yield* FileSystem;
  const paths = yield* Path;
  const versions: string[] = [];
  for (const directory of inventoryDirectories) {
    const root = paths.join(userData, directory);
    const found = yield* Effect.result(files.readDirectoryEntries(root));
    if (Result.isFailure(found)) continue;
    for (const { name } of found.success) {
      if (!Str.endsWith(".json")(name)) continue;
      const stamp = yield* inspect(paths.join(root, name));
      if (stamp === null) return undefined;
      versions.push(`${directory}/${name}`, stamp);
    }
  }
  return versions;
}, onNode);

interface KeptIndex {
  readonly index: PartySourceIndex;
  readonly key: string;
}
let kept: KeptIndex | undefined;
let uses = 0;

/**
 * Load the saved inventories, or reuse the last result while every file is still the same. The result is
 * large, so it is dropped one minute after its last use.
 *
 * **Example** (Read the same inventories for two scans)
 *
 * ```ts
 * import { recentPartySourceIndex } from "./PartySources.driver.js"
 * type Input = Parameters<typeof recentPartySourceIndex>[0]
 * export const load = (input: Input): ReturnType<typeof recentPartySourceIndex> => recentPartySourceIndex(input)
 * ```
 *
 * @category sources
 * @since 0.0.0
 */
export const recentPartySourceIndex = Effect.fnUntraced(function* (
  input: ProfileInputs & { readonly inspect: PartyFiles["inspect"]; readonly userData: string }
) {
  // The versions come first, so a file that changes during the load is read again by the next scan.
  const versions = yield* inventoryVersions(input.userData, input.inspect);
  const known = A.flatMap(input.knownProfiles ?? [], ({ site, account, url }) => [site, account, url]);
  const key =
    versions === undefined ? undefined : A.join([input.userData, `${versions.length}`, ...versions, ...known], "\0");
  const index = key !== undefined && kept?.key === key ? kept.index : yield* loadPartySourceIndex(input);
  if (key === undefined || index.unreadable) {
    kept = undefined;
    return index;
  }
  kept = { index, key };
  uses += 1;
  const use = uses;
  yield* Effect.sleep(keepIndex).pipe(
    Effect.andThen(
      Effect.sync(() => {
        if (uses === use) kept = undefined;
      })
    ),
    Effect.forkDetach
  );
  return index;
});

const selectedProfiles = (input: ProfileInputs) =>
  input.profiles === undefined
    ? undefined
    : H.fromIterable(
        A.map(
          A.filterMap(input.profiles, (hint) => Result.fromNullishOr(validatedProfile(hint), () => null)),
          profileKey
        )
      );

const observed = (index: PartySourceIndex, lookup: Lookup<string[]>, key: string) =>
  A.filterMap(at(lookup, key) ?? [], (identity) => Result.fromOption(M.get(index.observations, identity), () => null));

const inventoryProfiles = (index: PartySourceIndex, selected: H.MutableHashSet<string> | undefined) =>
  A.filter(M.values(index.profiles), (profile) => selected === undefined || H.has(selected, profileKey(profile)));

const inventoryPosts = (index: PartySourceIndex, selected: H.MutableHashSet<string> | undefined) =>
  A.filterMap(M.values(index.observations), ({ observation }) =>
    selected === undefined || H.has(selected, profileKey(observation.profile))
      ? Result.succeed(observation)
      : Result.fail(null)
  );

/**
 * Return saved listings independently of task coverage. A mapped post can have no local file.
 *
 * **Example** (Count mapped posts without scanning tasks)
 *
 * ```ts
 * import { partySourceInventory } from "./PartySources.driver.js"
 * import type { PartySourceIndex } from "./PartySources.driver.js"
 * export const count = (index: PartySourceIndex) => partySourceInventory({ index }).posts.length
 * ```
 *
 * @category sources
 * @since 0.0.0
 */
export const partySourceInventory = ({
  index,
  ...input
}: ProfileInputs & { readonly index: PartySourceIndex }): SourceScan => {
  const selected = selectedProfiles(input);
  return {
    profiles: inventoryProfiles(index, selected),
    posts: inventoryPosts(index, selected),
    files: [],
    partial: index.issues.length > 0,
    issues: index.issues,
  };
};

// A report can also name a file that is not media, such as saved post details. That file is not missing.
const pathProbe = Effect.fnUntraced(function* (files: FileSystem, paths: Path, path: string) {
  if (!paths.isAbsolute(path) || !extension.test(path)) return "other";
  const current = yield* Effect.result(files.stat(path));
  if (Result.isFailure(current)) return "gone";
  return current.success.type === "File" ? "present" : "other";
});

/** Count the files on the disk that the queue names for a task and that the scan has not matched. */
const namedFiles = Effect.fnUntraced(function* (named: readonly string[], matched: readonly CandidatePath[]) {
  const files = yield* FileSystem;
  const paths = yield* Path;
  const seen = H.fromIterable(A.map(matched, ({ path }) => path));
  let count = 0;
  for (const path of A.dedupe(named)) {
    if (!H.has(seen, path) && (yield* pathProbe(files, paths, path)) === "present") count += 1;
  }
  return count;
});

const assetPost = (id: string): string | undefined =>
  /^(?:twitter|tiktok):(\d+):[^\0]+:(?:image|video|audio)$/.exec(id)?.[1];

const manifestRows = (path: string, prefix: string) =>
  Effect.acquireUseRelease(
    settle(() => new Database(path, { readonly: true, fileMustExist: true })),
    (db) =>
      settle((): unknown =>
        db
          .prepare("SELECT id, path FROM assets WHERE id >= ? AND id < ? ORDER BY id COLLATE BINARY LIMIT ?")
          .all(prefix, `${Str.slice(0, -1)(prefix)};`, maxManifestMembers + 1)
      ),
    (db) => settle(() => db.close())
  );

const reportedXRows = (manifest: string, reported: readonly string[]) =>
  Effect.acquireUseRelease(
    settle(() => new Database(manifest, { readonly: true, fileMustExist: true })),
    (db) =>
      settle((): unknown => {
        const parameters = A.join(
          A.map(reported, () => "?"),
          ", "
        );
        return db
          .prepare(`SELECT id, path FROM assets WHERE id >= 'twitter:' AND id < 'twitter;'
                    AND path IN (${parameters}) ORDER BY id COLLATE BINARY LIMIT ?`)
          .all(...reported, maxManifestMembers + 1);
      }),
    (db) => settle(() => db.close())
  );

const manifestPrefix = (site: string, post: string): string | null => {
  if (!/^\d+$/.test(post)) return null;
  if (site === "x") return `twitter:${post}:`;
  return site === "tiktok" ? `tiktok:${post}:` : null;
};

interface CandidatePath {
  /** The download reported this file, but it is no longer at its path. */
  readonly gone?: boolean;
  readonly member?: string;
  readonly path: string;
  readonly post?: string;
  readonly reason: string;
}

// The downloader's own list of a post's files keeps the path of each file from the time of its
// download. Follow a file that got another folder or name since then: by the member ID that an
// earlier scan saved, or else by number among the post's files that the list does not name.
// Another file can be at the former path of a moved file. Such a path is no sign of a missing file.
const followMoved = (
  gone: Lookup<readonly string[]>,
  reused: H.MutableHashSet<string>,
  known: readonly LocatedFile[]
) => {
  const left = H.fromIterable(A.map(known, ({ path }) => path));
  const found: CandidatePath[] = [];
  const missing: string[] = [];
  let unmatched = 0;
  for (const [listed, ids] of gone) {
    const file = A.findFirst(
      known,
      ({ member, path }) => member !== undefined && A.contains(ids, member) && H.has(left, path)
    );
    if (O.isNone(file)) {
      unmatched += 1;
      if (!H.has(reused, listed)) missing.push(listed);
      continue;
    }
    H.remove(left, file.value.path);
    found.push({ ...file.value, reason: "post-manifest" });
  }
  // Each file that is left explains one path. Nothing explains the rest.
  const lost = A.drop(missing, H.size(left));
  if (unmatched > 0) {
    for (const file of known) if (H.has(left, file.path)) found.push({ ...file, reason: "post-manifest" });
  }
  return { found, lost };
};

interface CompletedOutput {
  readonly browser: boolean;
  readonly issues: TaskIssue[];
  readonly located: readonly LocatedFile[];
  readonly multiPost: boolean;
  readonly output: NonNullable<Task["output"]>;
  readonly post: string;
  readonly prefix: string | null;
  readonly publications: Lookup<Publication>;
  readonly reports: readonly string[];
  readonly task: Task;
  readonly unread: PartyTaskBatch["unread"];
}

const completedPaths = Effect.fnUntraced(function* ({
  browser,
  issues,
  located,
  multiPost,
  output,
  post: ownPost,
  prefix,
  publications,
  reports,
  task,
  unread,
}: CompletedOutput) {
  const files = yield* FileSystem;
  const paths = yield* Path;
  const candidates = M.empty<string, CandidatePath>();
  const register = Effect.fnUntraced(function* (candidate: CandidatePath) {
    if (candidate.path === output.collectionSummary?.manifestPath) return;
    const state = yield* pathProbe(files, paths, candidate.path);
    if (state === "other") return;
    M.set(candidates, candidate.path, state === "gone" ? { ...candidate, gone: true } : candidate);
  });
  // Files of the post that the download listed without ever saving them.
  let unsaved = 0;
  // True when the files are compared here, because nothing tells their posts.
  let compared = false;
  const result = () => ({ paths: candidates.pipe(M.values, A.fromIterable), unsaved, compared });
  const manifest = output.collectionSummary?.manifestPath;
  const reported = A.filter(A.dedupe([output.filePath, ...reports]), (path) => path !== "" && path !== manifest);
  for (const path of reported) {
    if (!multiPost || M.has(publications, path)) {
      yield* register({ path, reason: path === output.filePath ? "task-output" : "reported-member" });
    }
  }
  const resolved = reported.length > 0 && A.every(reported, (path) => M.has(publications, path));
  // Nothing tells which post these files belong to. That matters only while the library does not know one of them.
  // Files of an earlier download are named too, and that download answers for them.
  const unresolved = Effect.fnUntraced(function* () {
    compared = true;
    if (output.collectionSummary?.downloaded === 0) return;
    const members = output.memberPaths ?? [];
    const named: string[] = [];
    const lost: string[] = [];
    for (const path of A.dedupe([...reported, ...members])) {
      if (path === manifest) continue;
      const state = yield* pathProbe(files, paths, path);
      if (state === "other") continue;
      named.push(path);
      // The library holds this file, or its owner removed it from there.
      const settled = state === "present" && A.contains(members, path) && unread?.(path) === false;
      if (!settled && !M.has(publications, path)) lost.push(path);
    }
    // An older download has no list of its files, so only its own numbers tell how many there are.
    const total = output.memberPaths === undefined ? (output.fileCount ?? 0) : 0;
    const expected = Math.max(named.length, total, 1);
    issues.push({
      kind: "manifest",
      reference: task.id,
      shortage: { expected, forgotten: 0, found: named.length - lost.length, lost },
    });
  });
  if (manifest === undefined) {
    if (multiPost && !resolved) yield* unresolved();
    return result();
  }
  if (prefix !== null && paths.isAbsolute(manifest)) {
    const raw = yield* Effect.result(manifestRows(manifest, prefix));
    if (Result.isFailure(raw) || !A.isArray(raw.success)) {
      issues.push({ kind: "manifest", reference: task.id });
      return result();
    }
    if (raw.success.length > maxManifestMembers) {
      issues.push({ kind: "manifest", reference: task.id });
    }
    const gone = M.empty<string, string[]>();
    const reused = H.empty<string>();
    const named = H.empty<string>();
    // The queue follows the files of its task. At a path that it does not name is a file of another
    // download, or any file that was saved there after the move.
    const members = output.memberPaths ?? [];
    const queued = members.length === 0 ? undefined : H.fromIterable([output.filePath, ...members]);
    const foreign = (path: string) => queued !== undefined && !H.has(queued, path);
    for (const item of A.take(raw.success, maxManifestMembers)) {
      const row = yield* Effect.result(S.decodeUnknownEffect(ManifestRow)(item));
      if (Result.isFailure(row) || !Str.startsWith(prefix)(row.success.id) || assetPost(row.success.id) === undefined) {
        issues.push({ kind: "manifest", reference: task.id });
        continue;
      }
      if (row.success.path === null) {
        unsaved++;
        continue;
      }
      const state = yield* pathProbe(files, paths, row.success.path);
      if (state === "other") continue;
      if (state === "present" && !foreign(row.success.path)) {
        H.add(named, row.success.path);
        yield* register({ path: row.success.path, member: row.success.id, reason: "post-manifest" });
        continue;
      }
      if (state === "present") H.add(reused, row.success.path);
      add(gone, row.success.path, row.success.id);
    }
    if (M.size(gone) > 0) {
      const known: LocatedFile[] = [];
      const own = (path: string) => !multiPost || at(publications, path)?.post === ownPost;
      for (const [path, candidate] of candidates) {
        if (candidate.gone !== true && own(path)) known.push({ path, post: ownPost });
      }
      for (const file of located) {
        if (file.post !== ownPost || foreign(file.path)) continue;
        if ((yield* pathProbe(files, paths, file.path)) === "present") known.push(file);
      }
      // Forget removes a file from the library, but not from the disk. The queue still follows it.
      const checked = H.fromIterable([
        ...named,
        ...M.keys(gone),
        ...M.keys(candidates),
        ...A.map(located, ({ path }) => path),
      ]);
      for (const path of A.dedupe(members)) {
        if (H.has(checked, path) || !own(path)) continue;
        if ((yield* pathProbe(files, paths, path)) === "present") known.push({ path, post: ownPost });
      }
      const moved = followMoved(
        gone,
        reused,
        A.filter(known, ({ path }) => !H.has(named, path))
      );
      // A former path of a file that was found elsewhere is not a missing file.
      for (const path of M.keys(gone)) if (at(candidates, path)?.gone === true) M.remove(candidates, path);
      // The list names a file that is gone from its new place by its former path. That is one missing file, not two.
      let reportedGone = 0;
      for (const [path, candidate] of candidates) if (candidate.gone === true && own(path)) reportedGone++;
      for (const path of A.drop(moved.lost, reportedGone)) {
        const member = at(gone, path)?.[0];
        yield* register({ path, ...(member === undefined ? {} : { member }), reason: "post-manifest" });
      }
      for (const candidate of moved.found) yield* register(candidate);
    }
    if (multiPost && Str.startsWith("twitter:")(prefix) && reported.length > 0) {
      // The shared manifest can retain aliases for earlier downloads. Only a
      // reported path with an unambiguous post can add a reply to this task.
      const exact = yield* Effect.result(reportedXRows(manifest, A.take(reported, maxManifestMembers)));
      if (!Result.isSuccess(exact) || !A.isArray(exact.success) || exact.success.length > maxManifestMembers) {
        issues.push({ kind: "manifest", reference: task.id });
      } else {
        const byPath = M.empty<string, CandidatePath[]>();
        for (const item of exact.success) {
          const row = yield* Effect.result(S.decodeUnknownEffect(ManifestRow)(item));
          const post =
            Result.isSuccess(row) && Str.startsWith("twitter:")(row.success.id) ? assetPost(row.success.id) : undefined;
          if (Result.isFailure(row) || post === undefined || row.success.path === null) {
            issues.push({ kind: "manifest", reference: task.id });
            continue;
          }
          add(byPath, row.success.path, {
            path: row.success.path,
            post,
            member: row.success.id,
            reason: "post-manifest",
          });
        }
        for (const path of reported) {
          const matches: readonly CandidatePath[] =
            at(byPath, path) ??
            A.map(
              A.filter(located, (file) => file.path === path),
              (file) => ({ ...file, reason: "post-manifest" })
            );
          const [first] = matches;
          // A moved file is no longer in the list, but its own report still names the post.
          if (first === undefined && M.has(publications, path)) continue;
          if (first === undefined || A.some(matches, (match) => match.post !== first.post)) {
            issues.push({ kind: "coverage", reference: task.id });
            continue;
          }
          if (at(candidates, path) === undefined) yield* register(first);
        }
      }
    }
  } else if (browser && paths.isAbsolute(manifest)) {
    const saved = yield* Effect.result(
      Effect.flatMap(readText(files, manifest, 64 * 1024), S.decodeUnknownEffect(BrowserManifestJson))
    );
    const first = Result.isSuccess(saved) ? saved.success.files[0] : null;
    const own = first !== null && manifest === `${first}.manifest.json`;
    const file = at(candidates, output.filePath);
    // A move or another name updates the task, but not the manifest. Another download can take the
    // first name later. Then only the library can tell that the file is still the same one.
    const same =
      own &&
      (first === output.filePath ||
        (file !== undefined &&
          file.gone !== true &&
          (A.some(located, ({ path }) => path === output.filePath) ||
            !(yield* files.exists(first).pipe(Effect.orElseSucceed(() => true))))));
    if (same) yield* register({ path: output.filePath, reason: "browser-manifest" });
    // A missing file is counted for its account. The manifest itself is fine.
    else if (!own || file?.gone !== true) issues.push({ kind: "manifest", reference: task.id });
  } else if (!resolved) {
    yield* unresolved();
  }
  return result();
});

interface Match {
  readonly members: readonly string[];
  readonly nativeMember?: string;
  readonly observation: SourcePost;
  readonly reason: string;
  readonly uncertain: boolean;
}

// Evidence.projectLinks and the folder rules recognize this prefix.
const linkedReason = "linked-media";

const fallback = (
  task: Task,
  profile: SourceProfile,
  listing: string,
  post: string,
  url: string,
  reason: string,
  uncertain: boolean
): Match => ({
  observation: {
    profile,
    listing,
    post,
    url,
    expected:
      typeof task.input.options?.expectedAssetCount === "number" &&
      Number.isSafeInteger(task.input.options.expectedAssetCount) &&
      task.input.options.expectedAssetCount >= 0
        ? task.input.options.expectedAssetCount
        : null,
  },
  members: [],
  reason,
  uncertain,
});

const instagramMember = (paths: Path, task: Task, path: string): string | undefined =>
  task.input.kind === "instagram-profile-category"
    ? /^\d{4}-\d{2}-\d{2}_(\d+(?:_\d+)?)\.[a-z0-9]+$/i.exec(paths.basename(path))?.[1]
    : undefined;

// A postprocessor knows the member even when a category has no saved map.
// Keep the selected listing separate from the publisher and never turn a
// display name or mutable subscription into a verified author.
const publicationMatches = (
  data: Publication,
  prior: readonly Match[],
  context: ReturnType<typeof taskContext>,
  listing: string | undefined,
  include: (profile: SourceProfile) => boolean
) => {
  const matches = [...prior];
  const addProfile = (profile: SourceProfile, category: string, reason: string) => {
    if (!include(profile)) return;
    const found = A.findFirst(
      matches,
      (m) =>
        profileKey(m.observation.profile) === profileKey(profile) &&
        !m.uncertain &&
        (m.observation.listing === category || reason === "publisher")
    );
    if (O.isSome(found)) return;
    matches.push({
      observation: { profile, listing: category, post: data.post, url: data.page, expected: data.expected },
      members: [data.member],
      reason,
      uncertain: false,
    });
  };
  if (
    context !== null &&
    context.profile.site === data.site &&
    (context.post === undefined || context.post === data.post || context.post === data.native)
  ) {
    addProfile(context.profile, listing ?? "task", "source-context");
  }
  const handle =
    data.author ??
    (data.site === "facebook" && data.authorId !== null && /^\d+$/.test(data.authorId) ? data.authorId : null);
  const author = handle === null ? null : profileForAccount({ site: data.site, account: handle });
  if (author !== null) {
    addProfile(author, "posts", "publisher");
  }
  return A.filter(
    matches,
    (match) =>
      !match.uncertain ||
      !A.some(
        matches,
        (other) => !other.uncertain && profileKey(other.observation.profile) === profileKey(match.observation.profile)
      )
  );
};

const taskContext = (task: Task, parsed: ReturnType<typeof parsePartyPost>) => {
  const decoded = decodeContext(task.input.options?.sourceContext);
  if (Result.isFailure(decoded)) return null;
  const { site, account, listing, post, member } = decoded.success;
  const profile = parsePartyProfile(account) ?? profileForAccount({ site, account });
  const urlSite = parsed?.site ?? parsePartyProfile(task.input.url)?.site ?? browserSite(task.input.url);
  if (profile?.site !== site || (urlSite !== null && urlSite !== site)) return null;
  const postUrl = post === undefined ? null : parsePartyPost(post);
  if (postUrl !== null && postUrl.site !== site) return null;
  // Captured rows can carry the inventory item ID, which need not have the
  // same spelling as the public URL's post key.
  const key = postUrl?.post ?? parsed?.post ?? post;
  if (key !== undefined && (Str.includes("\0")(key) || (parsed !== null && key !== parsed.post))) return null;
  if (listing !== undefined && Str.includes("\0")(listing)) return null;
  if (member !== undefined && Str.includes("\0")(member)) return null;
  return { profile, listing, post: key, member };
};

const browserMatches = (index: PartySourceIndex, task: Task, post: string | undefined): Match[] => {
  const url = task.input.options?.onlyFansProfile;
  const member = task.input.options?.onlyFansMediaId;
  if (typeof url !== "string" || typeof member !== "string" || !/^\d+$/.test(member)) return [];
  const route = browserRoute(url);
  if (route === null || browserSite(task.input.url) !== route.site) return [];
  const purchased = route.purchasedUserId !== undefined;
  if (purchased && browserRoute(task.input.url)?.profileUrl !== route.profileUrl) return [];
  const context = decodeContext(task.input.options?.sourceContext);
  const capturedPost =
    purchased &&
    Result.isSuccess(context) &&
    context.success.site === route.site &&
    browserRoute(context.success.account)?.profileUrl === route.profileUrl &&
    context.success.member === member
      ? context.success.post
      : undefined;
  const expectedPost = post ?? capturedPost;
  const direct = A.filter(
    at(index.byBrowserMember, `${route.site}\0${route.profileUrl}\0${member}`) ?? [],
    ({ entry }) => expectedPost === undefined || entry.observation.post === expectedPost
  );
  // A conversation can list the same attachment in Messages and several gallery tabs.
  // Require the original route as evidence, then match the creator, message and media kind too.
  const first = direct[0]?.entry.observation;
  const matches =
    route.chatId !== undefined && first !== undefined && direct.length === 1
      ? A.filter(
          at(index.byBrowserMember, `chat\0${route.chatId}\0${member}`) ?? [],
          ({ entry }) =>
            entry.observation.post === first.post &&
            entry.observation.media === first.media &&
            profileKey(entry.observation.profile) === profileKey(first.profile)
        )
      : direct;
  const candidates = H.fromIterable(
    A.map(matches, ({ entry }) => postKey(entry.observation.profile.site, entry.observation.post))
  );
  return A.map(matches, ({ entry }) => ({
    ...entry,
    reason: "browser-media-id",
    uncertain: H.size(candidates) > 1,
    nativeMember: member,
  }));
};

const instagramCategoryMatches = (
  index: PartySourceIndex,
  paths: Path,
  task: Task,
  profile: SourceProfile,
  listing: string | undefined,
  path: CandidatePath
): Match[] => {
  const id = instagramMember(paths, task, path.path);
  if (id === undefined || profile.site !== "instagram") return [];
  const candidates = A.filter(
    observed(index, index.byInstagramMember, `${profileKey(profile)}\0${id}`),
    ({ observation }) => listing === undefined || observation.listing === listing
  );
  const posts = H.fromIterable(A.map(candidates, ({ observation }) => observation.post));
  return A.map(candidates, (entry) => ({
    ...entry,
    reason: "instagram-media-id",
    nativeMember: id,
    uncertain: H.size(posts) > 1,
  }));
};

/**
 * A task issue. A shortage lets the scan drop the issue when the library already knows every file.
 *
 * @category models
 * @since 0.0.0
 */
export type TaskIssue = SourceIssue & { readonly shortage?: Shortage };

type PostTally = {
  readonly holders: M.MutableHashMap<string, { readonly profile: SourceProfile; readonly post: string }>;
  readonly lost: string[];
  expected: number;
  found: number;
  /** Files that the download listed without ever saving them. */
  unsaved: number;
};
// Compare the files of each post with what the download reported and the map lists. Only a certain match names the
// account that a shortage belongs to.
const makeTally = () => {
  const posts = M.empty<string, PostTally>();
  const entry = (post: string): PostTally => {
    const prior = at(posts, post);
    if (prior !== undefined) return prior;
    const next: PostTally = { holders: M.empty(), lost: [], expected: 0, found: 0, unsaved: 0 };
    M.set(posts, post, next);
    return next;
  };
  return {
    posts,
    count: (post: string, path: CandidatePath) => {
      if (path.gone === true) entry(post).lost.push(path.path);
      else entry(post).found++;
    },
    expect: (post: string, expected: number) => {
      const row = entry(post);
      row.expected = Math.max(row.expected, expected);
    },
    miss: (post: string, files: number) => {
      entry(post).unsaved += files;
    },
    hold: (post: string, { observation, uncertain }: Match) => {
      if (!uncertain)
        M.set(entry(post).holders, profileKey(observation.profile), {
          profile: observation.profile,
          post: observation.post,
        });
    },
  };
};
// Forgotten files are still on the disk, but not in the library. They can fill a count. They never stand for a file
// that is lost or was not saved.
const shortages = ({
  acquired,
  forgotten,
  reported,
  tally,
  task,
}: {
  readonly acquired: SourceProfile | undefined;
  readonly forgotten: number;
  readonly reported: number;
  readonly tally: ReturnType<typeof makeTally>;
  readonly task: Task;
}): TaskIssue[] => {
  const issues: TaskIssue[] = [];
  const report = (shortage: Shortage, account: SourceProfile | undefined) =>
    issues.push({
      kind: shortage.lost.length > 0 ? "output" : "coverage",
      reference: task.id,
      ...(account === undefined ? {} : { account }),
      shortage,
    });
  let found = 0;
  const lost: string[] = [];
  const holders = M.empty<string, SourceProfile>();
  for (const row of M.values(tally.posts)) {
    found += row.found;
    lost.push(...row.lost);
    for (const [id, { profile }] of row.holders) M.set(holders, id, profile);
    const present = row.found + forgotten;
    const expected = Math.max(row.expected, present + row.lost.length + row.unsaved);
    if (present >= expected) continue;
    const shortage = { expected, forgotten, found: present, lost: row.lost };
    if (M.size(row.holders) === 0) report(shortage, acquired);
    for (const { profile, post } of M.values(row.holders)) report({ ...shortage, post }, profile);
  }
  if (issues.length === 0 && found + forgotten + lost.length < reported) {
    const accounts = acquired === undefined ? holders.pipe(M.values, A.fromIterable) : [acquired];
    const shortage = { expected: reported, forgotten, found: found + forgotten, lost };
    if (accounts.length === 0) report(shortage, undefined);
    for (const account of accounts) report(shortage, account);
  }
  return issues;
};

/**
 * Match completed tasks against a reusable snapshot. Only observations touched by the batch are returned. Use partySourceInventory for independent listings.
 *
 * **Example** (Match a page with no additional completion reports)
 *
 * ```ts
 * import { matchPartySourceTasks } from "./PartySources.driver.js"
 * import type { PartySourceIndex, PartyTaskBatch } from "./PartySources.driver.js"
 * export const match = (index: PartySourceIndex) => (tasks: PartyTaskBatch["tasks"]) =>
 *   matchPartySourceTasks(index, { tasks, members: () => [], subscription: () => null })
 * ```
 *
 * @category sources
 * @since 0.0.0
 */
export const matchPartySourceTasks = Effect.fnUntraced(function* (index: PartySourceIndex, input: PartyTaskBatch) {
  const pathsService = yield* Path;
  const selected = selectedProfiles(input);
  const include = (profile: SourceProfile) => selected === undefined || H.has(selected, profileKey(profile));
  const profiles = M.empty<string, SourceProfile>();
  const known = H.empty<string>();
  for (const hint of input.knownProfiles ?? []) {
    const profile = validatedProfile(hint);
    if (profile !== null) H.add(known, profileKey(profile));
  }
  const posts = M.empty<string, SourcePost>();
  const files = M.empty<string, SourceFile>();
  const issues: TaskIssue[] = [];
  // The account that each download was started for.
  const acquirers = M.empty<string, SourceProfile>();
  for (const task of input.tasks) {
    const output = task.output;
    if (task.status !== "completed" || output === null) continue;
    const parsed = parsePartyPost(task.input.url);
    const context = taskContext(task, parsed);
    const saved = yield* Effect.result(settle(() => input.subscription(task.id, task.input.subscriptionId)));
    if (Result.isFailure(saved)) issues.push({ kind: "callback", reference: task.id });
    const subscription = Result.isSuccess(saved) && saved.success !== null ? validatedProfile(saved.success) : null;
    const subscriptionSite = parsed?.site ?? parsePartyProfile(task.input.url)?.site ?? browserSite(task.input.url);
    const purchased = browserRoute(task.input.url)?.purchasedUserId !== undefined;
    const owner = purchased
      ? null
      : (context?.profile ?? (subscription?.site === subscriptionSite ? subscription : null));
    const acquisition = context !== null ? "source-context" : "subscription";
    const acquired = context === null ? undefined : (owner ?? undefined);
    if (acquired !== undefined && include(acquired)) M.set(acquirers, task.id, acquired);
    const native =
      parsed === null && context?.post !== undefined && context.listing !== undefined
        ? observed(index, index.byNativePost, `${profileKey(context.profile)}\0${context.listing}\0${context.post}`)
        : [];
    const nativeKeys = H.fromIterable(A.map(native, ({ observation }) => observation.post));
    const key = parsed?.post ?? (H.size(nativeKeys) === 1 ? native[0]?.observation.post : context?.post);
    const site = parsed?.site ?? owner?.site;
    const isBrowser = browserSite(task.input.url) !== null;
    const browser = isBrowser ? browserMatches(index, task, key) : [];
    const matches: Match[] = [...browser];
    if (H.size(nativeKeys) > 1) {
      for (const entry of native) matches.push({ ...entry, reason: "ambiguous-native-id", uncertain: true });
    } else if (!isBrowser && key !== undefined && site !== undefined) {
      for (const entry of observed(index, index.byPost, postKey(site, key))) {
        const observation = entry.observation;
        const acquired =
          owner !== null &&
          profileKey(owner) === profileKey(observation.profile) &&
          context?.listing === observation.listing;
        matches.push({ ...entry, reason: acquired ? acquisition : "listing-discovery", uncertain: false });
      }
    }
    const listing =
      context?.listing ??
      (task.input.kind === "instagram-profile-category" && typeof task.input.options?.batchCategory === "string"
        ? task.input.options.batchCategory
        : undefined);
    if (
      owner !== null &&
      key !== undefined &&
      !A.some(
        matches,
        ({ observation }) =>
          profileKey(observation.profile) === profileKey(owner) &&
          (listing === undefined || observation.listing === listing)
      )
    ) {
      matches.push(
        fallback(task, owner, listing ?? "task", key, parsed?.url ?? owner.url, acquisition, context === null)
      );
    }
    if (matches.length === 0 && owner === null && parsed?.author !== undefined && !isBrowser) {
      const profile = profileForAccount({ site: parsed.site, account: parsed.author });
      if (
        profile !== null &&
        (at(index.profiles, profileKey(profile)) !== undefined ||
          (selected !== undefined && include(profile)) ||
          H.has(known, profileKey(profile)))
      ) {
        matches.push(fallback(task, profile, "unresolved", parsed.post, parsed.url, "author-url", true));
      }
    }
    // The same media also stands for each post that names this publication as its source.
    if (parsed !== null && !isBrowser)
      for (const { observation } of observed(index, index.byLink, postKey(parsed.site, parsed.post)))
        matches.push({ observation, members: [], reason: linkedReason, uncertain: false });
    const eligible = A.filter(matches, ({ observation }) => include(observation.profile));
    const summary = output.collectionSummary;
    const socialOptions = site === "x" ? decodeSocialOptions(task.input.options?.socialMedia) : null;
    const multiPost =
      !isBrowser &&
      ((summary?.posts ?? 0) > 1 ||
        (socialOptions !== null &&
          Result.isSuccess(socialOptions) &&
          (socialOptions.success.scope === "thread" || socialOptions.success.expandThreads)));
    const prefix =
      site !== undefined && key !== undefined && H.size(nativeKeys) <= 1 ? manifestPrefix(site, key) : null;
    const resolveReplies = multiPost && prefix !== null && site === "x";
    const publications = M.empty<string, Publication>();
    if (!isBrowser) {
      for (const data of input.publications?.(task.id) ?? []) {
        if (
          data.site !== (site ?? subscriptionSite) ||
          (!multiPost && key !== undefined && key !== data.post && key !== data.native)
        ) {
          issues.push({ kind: "coverage", reference: task.id });
          continue;
        }
        M.set(publications, data.path, data);
      }
    }
    if (
      eligible.length === 0 &&
      (owner === null || key !== undefined || !include(owner)) &&
      !resolveReplies &&
      M.size(publications) === 0
    )
      continue;

    const reported = yield* Effect.result(settle(() => (isBrowser ? [] : input.members(task.id))));
    if (Result.isFailure(reported)) issues.push({ kind: "callback", reference: task.id });
    const located = input.located?.(task.id) ?? [];
    const { paths, unsaved, compared } = yield* completedPaths({
      browser: isBrowser,
      issues,
      located,
      multiPost,
      output,
      post: key ?? "",
      prefix,
      publications,
      reports: Result.isSuccess(reported) ? reported.success : [],
      task,
      unread: input.unread,
    });
    // Forget leaves the file on the disk and the queue still names it. It is not missing, so it
    // fills the counts below. It never becomes a match, because that would bring it back.
    const forgotten = yield* namedFiles(
      A.filter(output.memberPaths ?? [], (path) => input.unread?.(path) !== true),
      paths
    );
    const tally = makeTally();
    const matchesByPost = M.empty<string, readonly Match[]>();
    M.set(matchesByPost, key ?? "", eligible);
    for (const path of paths) {
      const publication = at(publications, path.path);
      const pathPost = publication?.post ?? path.post ?? key ?? "";
      let pathMatches = at(matchesByPost, pathPost);
      if (pathMatches === undefined) {
        const discovered = observed(index, index.byPost, postKey(publication?.site ?? "x", pathPost));
        if (publication === undefined && discovered.length === 0) issues.push({ kind: "coverage", reference: task.id });
        pathMatches = A.filterMap(discovered, (entry) =>
          include(entry.observation.profile)
            ? Result.succeed({ ...entry, reason: "listing-discovery", uncertain: false })
            : Result.fail(null)
        );
        M.set(matchesByPost, pathPost, pathMatches);
      }
      const observations =
        publication === undefined
          ? [...pathMatches]
          : publicationMatches(publication, pathMatches, context, listing, include);
      if (publication !== undefined) {
        // Replace weaker URL-only guesses in the coverage calculation too.
        // Do not reuse member-specific publisher facts for a different path.
        M.set(
          matchesByPost,
          pathPost,
          A.filter(pathMatches, (prior) => !prior.uncertain || observations.includes(prior))
        );
        if (observations.length === 0) issues.push({ kind: "coverage", reference: task.id });
      } else if (owner !== null && key === undefined && include(owner)) {
        const media = instagramCategoryMatches(index, pathsService, task, owner, listing, path);
        if (media.length > 0) {
          for (const match of media) observations.push(match);
        } else
          observations.push(fallback(task, owner, listing ?? "task", `task:${task.id}`, owner.url, acquisition, true));
      }
      // One link names one post, also when the site reports that post under its other key.
      const counted =
        !multiPost && key !== undefined
          ? [key]
          : publication === undefined && key === undefined
            ? A.dedupe(A.map(observations, ({ observation }) => observation.post))
            : [pathPost];
      for (const post of counted) {
        tally.count(post, path);
        if (publication !== undefined) tally.expect(post, publication.expected ?? 0);
      }
      for (const match of observations) {
        const post = counted.length === 1 ? counted[0] : match.observation.post;
        if (post === undefined) continue;
        tally.hold(post, match);
        if (!isBrowser && key === undefined && publication === undefined && !match.uncertain)
          tally.expect(post, match.observation.expected ?? 1);
      }
      if (path.gone === true) continue;
      for (const match of observations) {
        const observation = match.observation;
        M.set(profiles, profileKey(observation.profile), observation.profile);
        M.set(posts, observationKey(observation), observation);
        const igId = instagramMember(pathsService, task, path.path);
        // A report can number a file differently than the download list. The first number stays.
        const stored = A.findFirst(
          located,
          (file) => file.path === path.path && file.post === observation.post && file.member !== undefined
        );
        const known =
          publication?.member ??
          O.getOrUndefined(stored)?.member ??
          path.member ??
          match.nativeMember ??
          (igId !== undefined && match.members.includes(igId) ? igId : undefined) ??
          (paths.length === 1 && path.post === undefined ? context?.member : undefined);
        // Member keys belong to the publication that was downloaded.
        const id = match.reason === linkedReason ? undefined : known;
        const file = {
          profile: observation.profile,
          listing: observation.listing,
          post: observation.post,
          path: path.path,
          reason: `${match.reason}:${path.reason}`,
          uncertain: match.uncertain,
          taskId: task.id,
          savedAt: task.enteredStatusAt,
          ...(id === undefined ? {} : { member: id }),
        };
        const identity = `${observationKey(observation)}\0${task.id}\0${path.path}`;
        const previous = at(files, identity);
        if (previous === undefined || previous.uncertain) M.set(files, identity, file);
      }
    }
    const summaryCount = summary?.posts === 1 ? summary.images + summary.videos : 0;
    const taskExpected = Math.max(output.fileCount ?? 0, summaryCount, 1);
    for (const [post, postMatches] of matchesByPost) {
      for (const match of postMatches) {
        const observation = match.observation;
        M.set(profiles, profileKey(observation.profile), observation.profile);
        M.set(posts, observationKey(observation), observation);
        tally.hold(post, match);
        // A linking post counts the files of its own page, which says nothing about this download.
        if (!isBrowser && !match.uncertain && match.reason !== linkedReason)
          tally.expect(post, observation.expected ?? 0);
      }
    }
    if (!multiPost && key !== undefined) tally.expect(key, isBrowser ? 1 : taskExpected);
    if (key !== undefined) tally.miss(key, unsaved);
    // A collection also names the files that an earlier download saved. That download answers for them, so only the
    // new files count here.
    const collected = multiPost ? Math.max(summary?.downloaded ?? output.fileCount ?? 0, 1) : 1;
    const reportedCount = compared ? 0 : collected;
    issues.push(...shortages({ acquired, forgotten, reported: reportedCount, tally, task }));
    yield* Effect.yieldNow;
  }
  const attributed = A.map(issues, (issue): TaskIssue => {
    const account = issue.account ?? (issue.kind === "callback" ? undefined : at(acquirers, issue.reference));
    return account === undefined ? issue : { ...issue, account };
  });
  const uniqueIssues = M.fromIterable(
    A.map(
      attributed,
      (issue) =>
        [
          A.join(
            [
              issue.kind,
              issue.reference,
              issue.account?.site ?? "",
              issue.account?.account ?? "",
              // The library can settle a shortage. It must not hide an issue without one.
              issue.shortage === undefined ? "" : `shortage:${issue.shortage.post ?? ""}`,
            ],
            "\0"
          ),
          issue,
        ] as const
    )
  );
  const scan: SourceScan & { readonly issues: readonly TaskIssue[] } = {
    profiles: profiles.pipe(M.values, A.fromIterable),
    posts: posts.pipe(M.values, A.fromIterable),
    files: files.pipe(M.values, A.fromIterable),
    partial: issues.length > 0,
    issues: uniqueIssues.pipe(M.values, A.fromIterable),
  };
  return scan;
}, onNode);

/**
 * Combine a saved inventory and one bounded task page. Use the reusable index for a larger history.
 *
 * **Example** (Read a local profile with an empty queue)
 *
 * ```ts
 * import { scanPartySources } from "./PartySources.driver.js"
 * export const inspect = (userData: string) =>
 *   scanPartySources({ userData, tasks: [], members: () => [], subscription: () => null })
 * ```
 *
 * @category sources
 * @since 0.0.0
 */
export const scanPartySources = Effect.fnUntraced(function* (
  input: PartyTaskBatch & { readonly userData: string }
): Effect.fn.Return<SourceScan> {
  const index = yield* loadPartySourceIndex(input);
  const inventory = partySourceInventory({ index, ...input });
  const batch = yield* matchPartySourceTasks(index, input);
  const explicit = A.filterMap(input.profiles ?? [], (hint) =>
    Result.fromNullishOr(validatedProfile(hint), () => null)
  );
  const profiles = M.fromIterable(
    A.map([...explicit, ...batch.profiles, ...inventory.profiles], (profile) => [profileKey(profile), profile] as const)
  );
  const posts = M.fromIterable(
    A.map([...batch.posts, ...inventory.posts], (post) => [observationKey(post), post] as const)
  );
  return {
    profiles: profiles.pipe(M.values, A.fromIterable),
    posts: posts.pipe(M.values, A.fromIterable),
    files: batch.files,
    partial: inventory.partial || batch.partial,
    issues: [...(inventory.issues ?? []), ...(batch.issues ?? [])],
  };
});
