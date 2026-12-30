import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as H from "effect/HashSet";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { GapCause, Profile } from "../../../shared/Parties.model.js";
import { SourceLink, SourceProfile } from "../../../shared/PartySources.model.js";
import { readPost } from "./PartyCollection.model.js";
import { makeSocial } from "./PartySocial.js";
import { fail, key, TextId } from "./PartyStore.js";
import type { PartyFailure, Portrait } from "../../../shared/Parties.model.js";
import type { SourceFile, SourcePost } from "../../../shared/PartySources.model.js";
import type { MemberReport } from "./GalleryReports.js";
import type { SocialMetadata } from "./PartyCollection.model.js";
import type { Store } from "./PartyStore.js";

/**
 * Decode a stored account together with its canonical alias and optional confirmed owner.
 *
 * **Example** (Recognize an unclaimed Instagram profile)
 *
 * ```ts
 * import { Account } from "./PartyEvidence.js"
 * import * as S from "effect/Schema"
 * export const available = S.is(Account)({
 *   id: "ig", site: "instagram", handle: "northline", url: "https://www.instagram.com/northline/",
 *   standing: "live", canonical: null, version: 1, owner: null, stopped: 0
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Account = S.Struct({
  standing: Profile.fields.standing,
  id: S.String,
  site: S.String,
  handle: S.String,
  url: S.String,
  version: S.Int,
  canonical: S.NullOr(S.String),
  owner: S.NullOr(S.String),
  stopped: S.Int,
});
/**
 * A decoded account. The observed handle survives later ownership changes.
 *
 * @category models
 * @since 0.0.0
 */
export type Account = typeof Account.Type;
type Standing = Account["standing"];
const $I = $DesktopId.create("main/lib/parties/PartyEvidence");

/**
 * Resolve or create a locator within one standing in the current store transaction.
 *
 * **Example** (Look up a former name)
 * ```ts
 * import type { AccountIdentity } from "./PartyEvidence.js"
 * import type { SourceProfile } from "../../../shared/PartySources.model.js"
 * export const former = (service: AccountIdentity["Service"]) => (profile: SourceProfile) =>
 *   service.accounts(profile, "historical")
 * ```
 * @category services
 * @since 0.0.0
 */
export class AccountIdentity extends Context.Service<
  AccountIdentity,
  {
    readonly accounts: (
      profile: SourceProfile,
      standing?: Standing
    ) => Effect.Effect<ReadonlyArray<Account>, PartyFailure>;
    readonly ensure: (
      profile: SourceProfile,
      standing?: Standing
    ) => Effect.Effect<{ readonly account: Account; readonly ambiguous: boolean }, PartyFailure>;
  }
>()($I`AccountIdentity`) {}

/**
 * Read original account identities and resolve claims through the canonical account when a rename has been joined.
 *
 * **Example** (Select one account by stable ID)
 *
 * ```ts
 * import { accountQuery } from "./PartyEvidence.js"
 * import { Account } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const lookup = (db: Store) => (id: string) =>
 *   db.first(Account, accountQuery + " WHERE a.id=?", id)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const accountQuery = `SELECT a.id,a.site,a.handle,a.url,a.standing,a.version,a.canonical,c.party_id owner,coalesce(u.stopped,0) stopped
  FROM account a LEFT JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
  LEFT JOIN claim_updates u ON u.account_id=c.account_id`;
const Location = S.Struct({
  id: S.String,
  itemId: S.String,
  path: S.String,
  stamp: S.String,
  available: S.Int,
  saved: S.Int,
  sha: S.NullOr(S.String),
  version: S.Int,
  kind: S.String,
});
/**
 * A file occurrence, its last physical version and the content identity to which it currently belongs.
 *
 * @category models
 * @since 0.0.0
 */
export type Location = typeof Location.Type;
const LiveLocation = S.Struct({ ...Location.fields, probe: S.NullOr(S.String) });
/**
 * A file with the answer of its last health check, if the query read that too. Null means that nothing was wrong.
 *
 * @category models
 * @since 0.0.0
 */
export type CheckedLocation = Location & { readonly probe?: string | null };
/**
 * Read a file version without its drive number. Linux can give a mounted drive another number after a restart,
 * while the file number, size and times stay with the file.
 *
 * **Example** (Recognize a file after a restart)
 *
 * ```ts
 * import { fileVersion } from "./PartyEvidence.js"
 * export const same = fileVersion("1:54:9001:2048:17:18") === fileVersion("1:56:9001:2048:17:18")
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const fileVersion = (stamp: string) => Str.replace(/^1:\d+:/, "1:")(stamp);
/**
 * Join the file version at a path with its content and verification state. Callers choose whether to include obsolete versions.
 *
 * **Example** (Restrict a file lookup to the latest occurrence)
 *
 * ```ts
 * import { locationQuery } from "./PartyEvidence.js"
 * export const currentPath = locationQuery + " WHERE o.path=? AND o.current=1"
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const locationQuery = `SELECT o.id,o.item_id itemId,o.path,o.stamp,o.available,o.saved,i.sha,i.version,i.kind
  FROM occurrence o JOIN content i ON i.id=o.item_id`;
/**
 * Apply the ignore and quarantine rules to a content row aliased as i. Unverified arrivals stay hidden while protected.
 *
 * **Example** (Count content that may appear in source review)
 *
 * ```ts
 * import { visible } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const visibleCount = (db: Store) =>
 *   db.number("SELECT count(*) n FROM content i WHERE " + visible)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const visible = `(i.sha IS NOT NULL OR (NOT EXISTS(SELECT 1 FROM ignored)
  AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=i.id)))`;
/**
 * Apply the same visibility rule to a projected gallery row aliased as g, including after the final ignore is cleared.
 *
 * **Example** (Read the visible tile count for one party)
 *
 * ```ts
 * import { showTile } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const count = (db: Store) => (id: string) =>
 *   db.number("SELECT count(*) n FROM gallery g WHERE g.party_id=? AND g.excluded=0 AND " + showTile, id)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const showTile = `(g.verified=1 OR (NOT EXISTS(SELECT 1 FROM ignored)
  AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=g.item_id)))`;
/**
 * Decide whether the uncertain match s, claimed by c, belongs to a file that waits for the owner: on disk as o, visible
 * as i, and neither in the library of this party nor hidden there. The gallery holds hidden rows too.
 *
 * **Example** (Count the files that wait for one party)
 *
 * ```ts
 * import { waitingMatch } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const count = (db: Store) => (id: string) =>
 *   db.number(`SELECT count(DISTINCT o.item_id) n FROM claim c JOIN observation s ON s.account_id=c.account_id
 *     JOIN occurrence o ON o.id=s.occurrence_id JOIN content i ON i.id=o.item_id
 *     WHERE c.party_id=? AND ${waitingMatch}`, id)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const waitingMatch = `s.state='uncertain' AND o.available=1 AND ${visible}
  AND NOT EXISTS(SELECT 1 FROM gallery WHERE party_id=c.party_id AND item_id=o.item_id)`;
/**
 * Read what is incomplete for the party given as the first parameter, grouped by linked account and cause. A gap is
 * stored on the observed account. Accounts joined to a claim keep their gaps, and split accounts share a handle, so a
 * download counts only for the split account that owns its files. A former account is no longer collected, so it has no
 * gaps.
 *
 * **Example** (Read the gaps of one party)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { AccountGap } from "../../../shared/Parties.model.js"
 * import { gapQuery } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * const Row = S.Struct({ ...AccountGap.fields, listings: S.fromJsonString(AccountGap.fields.listings) })
 * export const gaps = (db: Store) => (id: string) => db.rows(Row, gapQuery, id)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const gapQuery = `SELECT accountId,site,account,cause,
    json_group_array(DISTINCT listing ORDER BY listing) FILTER(WHERE listing<>'') listings,
    count(DISTINCT CASE WHEN cause='files' THEN reference END) count
  FROM (SELECT a.id accountId,a.site,a.handle account,x.cause,x.listing,x.reference
    FROM claim c JOIN account a ON a.id=c.account_id AND a.standing='live'
    JOIN account twin ON twin.id=a.id OR twin.canonical=a.id
    JOIN account seen ON seen.site=twin.site AND seen.handle=twin.handle AND seen.standing='live'
    JOIN account_gap x ON x.account_id=seen.id
    WHERE c.party_id=? AND (x.cause='map'
      OR EXISTS(SELECT 1 FROM observation WHERE task_id=x.reference AND account_id=a.id)
      OR NOT EXISTS(SELECT 1 FROM observation WHERE task_id=x.reference AND observed_id=x.account_id)))
  GROUP BY accountId,cause ORDER BY cause DESC,site,account,accountId`;
/**
 * Metadata for one page of results. A page is partial when no scan has finished yet, or when the given party has gaps.
 *
 * **Example** (Read the metadata for a list of one party)
 *
 * ```ts
 * import { pageMeta } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const forParty = (db: Store) => (id: string) => pageMeta(db, id)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const pageMeta = Effect.fnUntraced(function* (db: Store, partyId?: string) {
  const meta = yield* db.metadata;
  const open =
    meta.last_refresh === null ||
    (partyId !== undefined && (yield* db.number(`SELECT EXISTS(${gapQuery}) n`, partyId)) === 1);
  return { ...meta, partial: open ? 1 : 0 };
});
const mediaKind = (path: string) =>
  /\.(?:jpe?g|png|webp|gif|avif|hei[cf]|bmp|tiff?|jxl)$/i.test(path)
    ? "image"
    : /\.(?:m4a|mp3|aac|opus|ogg|oga|wav|flac|alac|aiff|mka|wma)$/i.test(path)
      ? "audio"
      : "video";
const Item = S.Struct({ id: S.String, sha: S.NullOr(S.String), version: S.Int });
const Pending = S.Struct({ path: S.String, stamp: S.NullOr(S.String) });
/**
 * Decode the lost files of a download, which a query collects as JSON.
 *
 * **Example** (Read a query result)
 * ```ts
 * import * as S from "effect/Schema"
 * import { LostFiles } from "./PartyEvidence.js"
 * export const lost = S.decodeEffect(LostFiles)('[{"path":"/media/one.jpg","stamp":null}]')
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const LostFiles = Pending.pipe(S.Array, S.fromJsonString);
const MissingTask = S.Struct({ id: S.String, saved: S.Int, lost: LostFiles });
/**
 * Join the lost files of a download with the files that its receipt names.
 * An older gallery download names only its first file. Its lost files prove what is missing.
 *
 * **Example** (Check the lost file first)
 * ```ts
 * import { withLost } from "./PartyEvidence.js"
 * export const paths = withLost({
 *   lost: [{ path: "/media/two.jpg", stamp: null }],
 *   named: [{ path: "/media/one.jpg", stamp: null }, { path: "/media/two.jpg", stamp: null }]
 * })
 * ```
 * @category queries
 * @since 0.0.0
 */
export const withLost = ({
  lost,
  named,
}: {
  readonly lost: ReadonlyArray<typeof Pending.Type>;
  readonly named: ReadonlyArray<typeof Pending.Type>;
}): ReadonlyArray<typeof Pending.Type> => {
  const gone = H.fromIterable(A.map(lost, ({ path }) => path));
  return A.appendAll(
    lost,
    A.filter(named, ({ path }) => !H.has(gone, path))
  );
};
const Located = S.Struct({ path: S.String, stamp: S.String, post: S.String, member: S.String });
const StoredGap = S.Struct({ account: S.String, cause: GapCause, listing: S.String, reference: S.String });
const MappedMember = S.Struct({ member: S.String, listed: S.Int });
const MappedPost = S.Struct({
  id: S.String,
  listing: S.String,
  post: S.String,
  url: S.String,
  expected: S.NullOr(S.Int),
  author: S.NullOr(S.String),
  published: S.NullOr(S.Finite),
  media: S.NullOr(S.String),
  link: SourceLink.pipe(S.fromJsonString, S.NullOr),
});
const ListedMember = S.Struct({ id: S.String, member: S.String });
const encodeStaged = S.encodeOption(S.fromJsonString(S.Unknown));
const locator = (handle: string) => Str.toLowerCase(Str.trim(handle));
/**
 * An attributed file, its observed physical version and an optional digest verified for that version.
 *
 * @category models
 * @since 0.0.0
 */
export type ObservationInput = {
  readonly source: SourceFile;
  readonly stamp: string;
  readonly digest?: string;
  readonly social?: { readonly runId: string; readonly metadata: SocialMetadata };
};

/**
 * One cause of incomplete evidence found by a scan, on the account as it was observed.
 *
 * @category models
 * @since 0.0.0
 */
export type FoundGap = {
  readonly account: SourceProfile;
  readonly cause: GapCause;
  readonly listing?: string;
  readonly reference: string;
};
/**
 * Everything that one complete scan found incomplete. `checked` names the profiles whose saved map has no open list.
 *
 * @category models
 * @since 0.0.0
 */
export type FoundGaps = {
  readonly gaps: ReadonlyArray<FoundGap>;
  readonly checked: ReadonlyArray<SourceProfile>;
  readonly unattributed: number;
};
/**
 * Files that a download or a map names for one post, compared with the files that the library knows. `found` includes
 * the `forgotten` ones: they are on the disk, but the owner removed them from the library.
 *
 * @category models
 * @since 0.0.0
 */
export type Shortage = {
  readonly expected: number;
  readonly forgotten: number;
  readonly found: number;
  readonly lost: ReadonlyArray<string>;
  readonly post?: string;
};

/**
 * Evidence that also recognizes a forgotten file after its metadata was edited.
 *
 * **Example** (Recognize the edits that a storage owner knows)
 *
 * ```ts
 * import { makeEvidenceWith } from "./PartyEvidence.js"
 * import type { StorageOwner } from "./PartyRecovery.js"
 * import type { Store } from "./PartyStore.js"
 * export const evidence = (db: Store) => (storage: StorageOwner) =>
 *   makeEvidenceWith({ db, ancestors: storage.edits?.ancestors })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeEvidenceWith = ({
  db,
  ancestors,
}: {
  readonly db: Store;
  /** Every version that verified metadata edits turned into this one. Without it a digest stands only for itself. */
  readonly ancestors?: ((digest: string) => Effect.Effect<ReadonlyArray<string>, PartyFailure>) | undefined;
}) => {
  const social = makeSocial(db);
  const accounts = (profile: SourceProfile, standing: Standing = "live") =>
    db.rows(
      Account,
      `${accountQuery} WHERE a.site=? AND a.handle=? AND a.standing=? ${standing === "historical" ? "AND a.canonical IS NULL" : ""} ORDER BY a.rowid LIMIT 2`,
      profile.site,
      locator(profile.account),
      standing
    );
  const createAccount = Effect.fnUntraced(function* (profile: SourceProfile, standing: Standing) {
    const account: Account = {
      standing,
      id: key(),
      site: profile.site,
      handle: locator(profile.account),
      url: profile.url,
      version: 1,
      canonical: null,
      owner: null,
      stopped: 0,
    };
    yield* db.exec(
      "INSERT INTO account(id,site,handle,url,standing) VALUES(?,?,?,?,?)",
      account.id,
      account.site,
      account.handle,
      account.url,
      standing
    );
    return { account, ambiguous: false };
  });
  const ensure = Effect.fnUntraced(function* (profile: SourceProfile, standing: Standing = "live") {
    const found = yield* accounts(profile, standing);
    const first = found[0];
    if (first !== undefined) return { account: first, ambiguous: found.length > 1 };
    return yield* createAccount(profile, standing);
  });
  // Retirement covers joined names too, even though only the primary name can be claimed as a footprint.
  const hasFormerName = (profile: SourceProfile) =>
    db.number(
      "SELECT EXISTS(SELECT 1 FROM account WHERE site=? AND handle=? AND standing='historical') n",
      profile.site,
      locator(profile.account)
    );
  // Cached maps and completed tasks survive retirement. Neither replaying nor checking them may
  // recreate a live row that would block restore. Explicit URL links still can.
  const observed = Effect.fnUntraced(function* (profile: SourceProfile) {
    const live = yield* accounts(profile);
    const first = live[0];
    if (first !== undefined) return { account: first, ambiguous: live.length > 1 };
    if ((yield* hasFormerName(profile)) === 1) return;
    return yield* createAccount(profile, "live");
  });
  // The next owner of a reused name gets the same replay. What the former account already has stays there only,
  // unless the new account lists the post itself. Then the same person came back, and a post key is unique on its site.
  const formerOf = (post: Pick<SourcePost, "profile" | "listing" | "post">, accountId: string) =>
    db.first(
      Account,
      `${accountQuery} WHERE a.site=? AND a.handle=? AND a.standing='historical'
        AND EXISTS(SELECT 1 FROM mapped_post WHERE observed_id=a.id AND listing=? AND post=?)
        AND NOT EXISTS(SELECT 1 FROM mapped_post WHERE observed_id=? AND post=?)
        ORDER BY c.party_id IS NULL,a.rowid DESC LIMIT 1`,
      post.profile.site,
      locator(post.profile.account),
      post.listing,
      post.post,
      accountId,
      post.post
    );
  const savedByFormer = (source: SourceFile, accountId: string) =>
    db.number(
      `SELECT EXISTS(SELECT 1 FROM occurrence o CROSS JOIN observation s ON s.occurrence_id=o.id
        CROSS JOIN account a ON a.id=s.observed_id
        WHERE o.path=? AND s.task_id=? AND a.site=? AND a.handle=? AND a.standing='historical')
        AND NOT EXISTS(SELECT 1 FROM mapped_post WHERE observed_id=? AND post=?) n`,
      source.path,
      source.taskId,
      source.profile.site,
      locator(source.profile.account),
      accountId,
      source.post
    );
  const rememberLink = Effect.fnUntraced(function* (accountId: string, post: SourcePost, link: SourceLink) {
    const { site, post: key, url, author } = link;
    // Files that were found through another link no longer stand for this post, unless the owner decided about them.
    yield* db.exec(
      `DELETE FROM observation WHERE observed_id=? AND listing=? AND post=? AND reason GLOB 'linked-media*' AND version=1
      AND EXISTS(SELECT 1 FROM mapped_post m JOIN mapped_link k ON k.mapped_id=m.id
        WHERE m.observed_id=observation.observed_id AND m.listing=observation.listing AND m.post=observation.post
          AND (k.site IS NOT ? OR k.post IS NOT ?))`,
      accountId,
      post.listing,
      post.post,
      site,
      key
    );
    yield* db.exec(
      `INSERT INTO mapped_link(mapped_id,site,post,url,author)
      SELECT id,?,?,?,? FROM mapped_post WHERE observed_id=? AND listing=? AND post=?
      ON CONFLICT(mapped_id) DO UPDATE SET site=excluded.site,post=excluded.post,url=excluded.url,author=excluded.author
      WHERE site IS NOT excluded.site OR post IS NOT excluded.post OR url IS NOT excluded.url
        OR author IS NOT excluded.author`,
      site,
      key,
      url,
      author,
      accountId,
      post.listing,
      post.post
    );
  });
  const remember = Effect.fnUntraced(function* (post: SourcePost) {
    const found = yield* observed(post.profile);
    if (found === undefined) return;
    const { account } = found;
    if ((yield* formerOf(post, account.id)) !== undefined) return;
    yield* db.exec(
      `INSERT INTO mapped_post(id,observed_id,listing,post,url,expected,author,published,media)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(observed_id,listing,post) DO UPDATE SET
      url=excluded.url,expected=coalesce(excluded.expected,mapped_post.expected),
      media=coalesce(excluded.media,mapped_post.media),
      author=coalesce(excluded.author,mapped_post.author),published=coalesce(excluded.published,mapped_post.published)
      WHERE url IS NOT excluded.url OR (excluded.expected IS NOT NULL AND expected IS NOT excluded.expected)
      OR (excluded.media IS NOT NULL AND media IS NOT excluded.media)
      OR (excluded.author IS NOT NULL AND author IS NOT excluded.author)
      OR (excluded.published IS NOT NULL AND published IS NOT excluded.published)`,
      key(),
      account.id,
      post.listing,
      post.post,
      post.url,
      post.expected,
      post.author ?? null,
      post.publishedAt ?? null,
      post.media ?? null
    );
    if (post.link !== undefined) yield* rememberLink(account.id, post, post.link);
    // A listing that names its members replaces the current set. Keys it no
    // longer names stay as withdrawn rows so their files stop counting.
    const members = A.filter(post.members ?? [], (member) => member !== "");
    if (members.length === 0) return;
    const mapped = yield* db.first(
      TextId,
      "SELECT id FROM mapped_post WHERE observed_id=? AND listing=? AND post=?",
      account.id,
      post.listing,
      post.post
    );
    if (mapped === undefined) return;
    const current = H.fromIterable(members);
    const prior = yield* db.rows(MappedMember, "SELECT member,listed FROM mapped_member WHERE mapped_id=?", mapped.id);
    for (const row of prior) {
      if (row.listed === 1 && !H.has(current, row.member))
        yield* db.exec("UPDATE mapped_member SET listed=0 WHERE mapped_id=? AND member=?", mapped.id, row.member);
    }
    for (const member of current) {
      yield* db.exec(
        `INSERT INTO mapped_member(mapped_id,member,listed) VALUES(?,?,1)
        ON CONFLICT(mapped_id,member) DO UPDATE SET listed=1 WHERE listed=0`,
        mapped.id,
        member
      );
    }
  });
  const known = db.rows(SourceProfile, "SELECT site,handle account,url FROM account WHERE standing='live'");
  const linked = db.rows(
    SourceProfile,
    `SELECT a.site,a.handle account,a.url FROM account a
    JOIN claim c ON c.account_id=coalesce(a.canonical,a.id) WHERE a.standing='live'`
  );
  const changed = db.number("SELECT total_changes() n");
  const importInventory = (profiles: ReadonlyArray<SourceProfile>, posts: ReadonlyArray<SourcePost>) =>
    db.write(
      Effect.gen(function* () {
        const before = yield* changed;
        for (const profile of profiles) yield* observed(profile);
        for (const post of posts) yield* remember(post);
        if ((yield* changed) !== before) yield* db.advance();
      })
    );
  /**
   * The posts of one profile that `importInventory` could write. A post without a row under the live account always
   * stays in the list, because only the import can tell a new post from one that a former account keeps.
   */
  const changedPosts = Effect.fnUntraced(function* (profile: SourceProfile, posts: ReadonlyArray<SourcePost>) {
    const [account] = yield* accounts(profile);
    if (account === undefined) return posts;
    const saved = yield* db.rows(
      MappedPost,
      `SELECT m.id,m.listing,m.post,m.url,m.expected,m.author,m.published,m.media,CASE WHEN k.mapped_id IS NOT NULL
        THEN json_object('site',k.site,'post',k.post,'url',k.url,'author',k.author) END link
      FROM mapped_post m LEFT JOIN mapped_link k ON k.mapped_id=m.id WHERE m.observed_id=?`,
      account.id
    );
    const rows = MutableHashMap.fromIterable(A.map(saved, (row) => [`${row.listing}\0${row.post}`, row] as const));
    const listed = MutableHashMap.empty<string, MutableHashSet.MutableHashSet<string>>();
    for (const { id, member } of yield* db.rows(
      ListedMember,
      `SELECT m.id,k.member FROM mapped_post m CROSS JOIN mapped_member k ON k.mapped_id=m.id
      WHERE m.observed_id=? AND k.listed=1`,
      account.id
    )) {
      const members = O.getOrElse(MutableHashMap.get(listed, id), () => MutableHashSet.empty<string>());
      MutableHashMap.set(listed, id, MutableHashSet.add(members, member));
    }
    const kept = (next: string | number | null | undefined, old: string | number | null) =>
      next === undefined || next === null || next === old;
    return A.filter(posts, (post) => {
      const place = `${post.listing}\0${post.post}`;
      const row = O.getOrUndefined(MutableHashMap.get(rows, place));
      if (row === undefined) return true;
      const named = MutableHashSet.fromIterable(A.filter(post.members ?? [], (member) => member !== ""));
      const current = O.getOrElse(MutableHashMap.get(listed, row.id), () => MutableHashSet.empty<string>());
      const same =
        post.url === row.url &&
        kept(post.expected, row.expected) &&
        kept(post.media, row.media) &&
        kept(post.author, row.author) &&
        kept(post.publishedAt, row.published) &&
        (post.link === undefined || Equal.equals(post.link, row.link)) &&
        (MutableHashSet.size(named) === 0 ||
          (MutableHashSet.size(named) === MutableHashSet.size(current) &&
            A.every(A.fromIterable(named), (member) => MutableHashSet.has(current, member))));
      // The import writes this place, so a later entry for it must be written too.
      if (!same) MutableHashMap.remove(rows, place);
      return !same;
    });
  });
  const hasPicture = (profile: SourceProfile) =>
    db.number(
      `SELECT EXISTS(SELECT 1 FROM account a JOIN account_picture t ON t.account_id=a.id
        WHERE a.standing='live' AND a.site=? AND a.handle=?) n`,
      profile.site,
      locator(profile.account)
    );
  // A recycled handle cannot say which of its accounts the picture shows.
  const writePicture = (profile: SourceProfile, picture: Portrait, replace: boolean) =>
    db.write(
      Effect.gen(function* () {
        const before = yield* changed;
        const found = yield* observed(profile);
        if (found === undefined || found.ambiguous) return;
        // A cached picture can be older than the account that has the name now. Only a fresh map shows that one.
        if (!replace && (yield* hasFormerName(profile)) === 1) return;
        const { account } = found;
        yield* db.exec(
          `INSERT INTO account_picture(account_id,picture) VALUES(?,?)
          ON CONFLICT(account_id) DO UPDATE SET picture=excluded.picture WHERE ? AND picture<>excluded.picture`,
          account.id,
          picture,
          replace ? 1 : 0
        );
        if ((yield* changed) !== before) yield* db.advance();
      })
    );
  const savePicture = (profile: SourceProfile, picture: Portrait) => writePicture(profile, picture, true);
  // A fresh map can save a newer picture while a scan reads its cached one, so a backfill never replaces.
  const fillPicture = (profile: SourceProfile, picture: Portrait) => writePicture(profile, picture, false);
  const location = (path: string) => db.first(Location, `${locationQuery} WHERE o.path=? AND o.current=1`, path);
  const current = (id: string) => db.first(Location, `${locationQuery} WHERE o.id=? AND o.current=1`, id);
  /** Every current file that the library knows by this digest. */
  const holding = (sha: string) =>
    db.rows(Location, `${locationQuery} WHERE i.sha=? AND o.current=1 ORDER BY o.id`, sha);
  const hasIgnores = db.number("SELECT EXISTS(SELECT 1 FROM ignored) n");
  /** Whether the ignore list names exactly this digest. */
  const listed = (sha: string) => db.number("SELECT EXISTS(SELECT 1 FROM ignored WHERE sha=?) n", sha);
  /**
   * The entry of the ignore list that covers these bytes: their own digest, or a former version whose metadata was
   * edited. It is looked up each time and never saved for the later version, so clearing that entry is enough to let
   * the file return. An edited version that the library still holds was not forgotten with the former one.
   */
  const forgottenAs = Effect.fnUntraced(function* (sha: string) {
    if ((yield* listed(sha)) === 1) return sha;
    if (ancestors === undefined || (yield* hasIgnores) === 0) return undefined;
    if ((yield* db.number("SELECT EXISTS(SELECT 1 FROM content WHERE sha=?) n", sha)) === 1) return undefined;
    for (const former of yield* ancestors(sha)) if ((yield* listed(former)) === 1) return former;
    return undefined;
  });
  const ignored = (sha: string) => Effect.map(forgottenAs(sha), (entry) => (entry === undefined ? 0 : 1));
  const sameLocation = (path: string, itemId: string) =>
    db.first(TextId, "SELECT id FROM occurrence WHERE path=? AND item_id=? ORDER BY saved DESC LIMIT 1", path, itemId);
  const reconnect = (id: string, stamp: string, saved: number) =>
    db.exec("UPDATE occurrence SET stamp=?,saved=max(saved,?),available=1,current=1 WHERE id=?", stamp, saved, id);
  const newOccurrence = Effect.fnUntraced(function* (path: string, stamp: string, saved: number, digest?: string) {
    const prev = yield* location(path);
    if (prev?.stamp === stamp) {
      if (prev.available !== 1) yield* db.exec("UPDATE occurrence SET available=1 WHERE id=?", prev.id);
      return prev;
    }
    if (prev !== undefined) yield* db.exec("UPDATE occurrence SET current=0,available=0 WHERE id=?", prev.id);
    const old = yield* db.first(Location, `${locationQuery} WHERE o.path=? AND o.stamp=?`, path, stamp);
    if (old !== undefined) {
      yield* db.exec("UPDATE occurrence SET current=1,available=1 WHERE id=?", old.id);
      return old;
    }
    const copy =
      digest === undefined
        ? undefined
        : yield* db.first(Item, "SELECT id,sha,version FROM content WHERE sha=?", digest);
    if (copy !== undefined) {
      const prior = yield* sameLocation(path, copy.id);
      if (prior !== undefined) {
        yield* reconnect(prior.id, stamp, saved);
        return yield* db.one(Location, `${locationQuery} WHERE o.id=?`, prior.id);
      }
    }
    const itemId = copy?.id ?? key();
    if (copy === undefined)
      yield* db.exec("INSERT INTO content(id,kind,sha) VALUES(?,?,?)", itemId, mediaKind(path), digest ?? null);
    const id = key();
    yield* db.exec(
      "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,?,?)",
      id,
      itemId,
      path,
      stamp,
      saved
    );
    return {
      id,
      itemId,
      path,
      stamp,
      saved,
      available: 1,
      sha: digest ?? null,
      version: copy?.version ?? 1,
      kind: mediaKind(path),
    };
  });
  const carryLinks = (from: string, to: string) =>
    db.exec(
      "INSERT OR IGNORE INTO party_item(party_id,item_id,task_id) SELECT party_id,?,task_id FROM party_item WHERE item_id=?",
      to,
      from
    );
  // Give one record the post evidence of another record of the same file. When both hold the same
  // post member, its tags and collection runs move to the member that stays.
  const carryPosts = Effect.fnUntraced(function* (from: string, to: string) {
    yield* db.exec("UPDATE OR IGNORE social_member SET occurrence_id=? WHERE occurrence_id=?", to, from);
    for (const table of ["social_source", "social_tag"])
      yield* db.exec(
        `UPDATE OR IGNORE ${table} AS evidence SET member_id=kept.id FROM social_member old JOIN social_member kept
        ON kept.post_id=old.post_id AND kept.member=old.member
        WHERE evidence.member_id=old.id AND old.occurrence_id=? AND kept.occurrence_id=?`,
        from,
        to
      );
  });
  // Another download can have saved the same bytes. A link that was made for that one stays with its file,
  // but only when the edited file is known to come from a different download. A post tag and the publisher
  // of a collection are no downloads.
  const carryOwnLinks = (from: Location, to: string) =>
    db.exec(
      `INSERT OR IGNORE INTO party_item(party_id,item_id,task_id) SELECT l.party_id,?,l.task_id FROM party_item l
      WHERE l.item_id=? AND (
        EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND task_id=l.task_id)
        OR NOT EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND task_id<>''
          AND task_id NOT GLOB 'publisher:*' AND task_id NOT GLOB 'tag:*')
        OR NOT EXISTS(SELECT 1 FROM occurrence o JOIN observation b ON b.occurrence_id=o.id
          WHERE o.item_id=l.item_id AND o.id<>? AND o.current=1 AND b.task_id=l.task_id))`,
      to,
      from.itemId,
      from.id,
      from.id,
      from.id
    );
  // An edit creates a new file version. Carry acquisition evidence but never a judgment or cover.
  // The receipts move, because they name the one version that now stands for the completed download.
  const carryVersion = Effect.fnUntraced(function* (from: Location, to: Location) {
    if (from.id === to.id) return;
    yield* carryOwnLinks(from, to.itemId);
    yield* db.exec(
      `INSERT OR IGNORE INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT lower(hex(randomblob(16))),?,observed_id,account_id,listing,post,member,task_id,reason,state
      FROM observation WHERE occurrence_id=?`,
      to.id,
      from.id
    );
    yield* db.exec("UPDATE OR IGNORE promoted_member SET occurrence_id=? WHERE occurrence_id=?", to.id, from.id);
    yield* carryPosts(from.id, to.id);
  });
  const record = Effect.fnUntraced(function* ({ source, stamp, digest, social: supplied }: ObservationInput) {
    const found = yield* observed(source.profile);
    if (found === undefined) return;
    if ((yield* savedByFormer(source, found.account.id)) === 1) return;
    // A download of the former account can also end after that account was retired. Its file goes to the post.
    const former = yield* formerOf(source, found.account.id);
    const { account, ambiguous } = former === undefined ? found : { account: former, ambiguous: false };
    // A recycled locator can still be routed to source review after its original
    // account was unlinked. Retain the observed identity and never infer a claim.
    const reviewer =
      ambiguous && account.owner === null
        ? yield* db.first(
            Account,
            `${accountQuery} WHERE a.site=? AND a.handle=? AND a.standing='live' AND c.party_id IS NOT NULL
          ORDER BY a.rowid LIMIT 1`,
            account.site,
            account.handle
          )
        : account;
    // A file the user linked by hand keeps its source for captions and search. This claims no account.
    const manual =
      reviewer !== undefined &&
      reviewer.owner === null &&
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM party_item l JOIN occurrence o ON o.item_id=l.item_id
        WHERE o.path=? AND o.stamp=? AND o.current=1) n`,
        source.path,
        stamp
      )) === 1;
    if (reviewer === undefined || (reviewer.owner === null && !manual)) {
      // This temporary preview index is tied to a task, never included in a recovery copy.
      if ((yield* hasIgnores) === 0)
        yield* db.exec(
          `INSERT OR IGNORE INTO discovery(task_id,account_id,path,uncertain)
          VALUES(?,?,?,?)`,
          source.taskId,
          account.id,
          source.path,
          source.uncertain || ambiguous ? 1 : 0
        );
      return;
    }
    const forgotten = digest === undefined ? undefined : yield* forgottenAs(digest);
    if (forgotten !== undefined) {
      yield* db.exec("DELETE FROM pending_member WHERE path=? AND stamp=?", source.path, stamp);
      // A later download is not another decision to forget the photo. Carry the count from that post,
      // including distinct members that shared the same bytes. Without that evidence leave it unknown.
      yield* db.exec(
        `INSERT OR IGNORE INTO forgotten_file(task_id,sha,files,copies)
        SELECT ?,?,1,max(f.copies) FROM forgotten_file f WHERE f.sha=? AND ?=1 AND f.task_id<>'' AND (
          EXISTS(SELECT 1 FROM observation s WHERE s.task_id=f.task_id
            AND s.observed_id=? AND s.listing=? AND s.post=?)
          OR EXISTS(SELECT 1 FROM download_item d JOIN mapped_post m ON m.id=d.candidate->>'$.mappedId'
            WHERE d.task=f.task_id AND m.observed_id=? AND m.listing=? AND m.post=?)
        )`,
        source.taskId,
        forgotten,
        forgotten,
        source.uncertain || ambiguous ? 0 : 1,
        account.id,
        source.listing,
        source.post,
        account.id,
        source.listing,
        source.post
      );
      return;
    }
    if (digest === undefined && (yield* hasIgnores) === 1) {
      const existing = yield* location(source.path);
      if (existing?.stamp !== stamp || existing.sha === null) return;
    }
    const before = yield* location(source.path);
    const file = yield* newOccurrence(source.path, stamp, source.savedAt, digest);
    // The task saved the known version of this file too, or a hand link names it for that task, so the
    // new bytes are an edit of it. Another drive number alone is no edit: both records stay as they are
    // until they are joined.
    if (
      before !== undefined &&
      fileVersion(before.stamp) !== fileVersion(stamp) &&
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND task_id=?)
        OR EXISTS(SELECT 1 FROM party_item WHERE item_id=? AND task_id=?) n`,
        before.id,
        source.taskId,
        before.itemId,
        source.taskId
      )) === 1
    )
      yield* carryVersion(before, file);
    const data = supplied?.metadata ?? (yield* social.staged(source.taskId, source.path, stamp, source.savedAt));
    const tagged =
      data === undefined
        ? source.listing === "tagged" &&
          (yield* db.number(
            `SELECT EXISTS(SELECT 1 FROM social_source ss JOIN social_run r ON r.id=ss.run_id
           JOIN social_member m ON m.id=ss.member_id JOIN social_post p ON p.id=m.post_id
           JOIN social_actor x ON x.site=r.site AND x.locator='handle:'||r.handle AND x.account_id=r.account_id
           WHERE r.request_id=? AND r.listing='tagged' AND m.occurrence_id=? AND p.site=? AND (p.post=? OR p.native=?)) n`,
            `download:${source.taskId}:${source.savedAt}:${account.id}`,
            file.id,
            account.site,
            source.post,
            source.post
          )) === 1
        : yield* social.record(source, account, file.id, data, supplied?.runId);
    const alreadyPublished =
      Str.startsWith("publisher:")(source.reason) &&
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND observed_id=? AND post=?
        AND reason='collection-publisher') n`,
        file.id,
        account.id,
        source.post
      )) === 1;
    const previous = yield* db.first(
      TextId,
      `SELECT id FROM observation WHERE occurrence_id=? AND observed_id=? AND listing=? AND post=? AND member=? AND task_id=? AND reason=?`,
      file.id,
      account.id,
      source.listing,
      source.post,
      source.member ?? "",
      source.taskId,
      source.reason
    );
    if (previous === undefined && !tagged && !alreadyPublished) {
      yield* db.exec(
        `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
        key(),
        file.id,
        account.id,
        reviewer.canonical ?? reviewer.id,
        source.listing,
        source.post,
        source.member ?? "",
        source.taskId,
        source.reason,
        source.uncertain || ambiguous ? "uncertain" : "supported"
      );
      if (source.listing === "tagged" && !source.uncertain && !ambiguous)
        yield* social.refine(file.id, account.site, source.post, source);
    }
    yield* db.exec(
      `INSERT OR IGNORE INTO promoted_member(task_id,created,completed,occurrence_id)
       SELECT task_id,created,completed,? FROM pending_member WHERE task_id=? AND path=? AND completed=? AND stamp=?`,
      file.id,
      source.taskId,
      source.path,
      source.savedAt,
      stamp
    );
    yield* db.exec(
      "DELETE FROM pending_member WHERE task_id=? AND path=? AND stamp=?",
      source.taskId,
      source.path,
      stamp
    );
    yield* db.exec("DELETE FROM discovery WHERE task_id=? AND path=?", source.taskId, source.path);
  });
  const ingest = (batch: ReadonlyArray<ObservationInput>) =>
    db.write(
      Effect.gen(function* () {
        const before = yield* changed;
        for (const input of batch) yield* record(input);
        if ((yield* changed) !== before) yield* db.advance();
      })
    );
  const linkedFiles = `SELECT s.occurrence_id,m.observed_id,c.account_id,m.listing,m.post,s.task_id,
      -- A record without a queued download cannot be repeated, so prefer one that names it.
      min(s.task_id GLOB '*:*')
    FROM mapped_link k CROSS JOIN mapped_post m ON m.id=k.mapped_id
    CROSS JOIN account a ON a.id=m.observed_id AND a.standing='live'
    CROSS JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
    CROSS JOIN mapped_post n ON n.post=k.post
    CROSS JOIN account origin ON origin.id=n.observed_id AND origin.site=k.site
    CROSS JOIN observation s ON s.observed_id=n.observed_id AND s.listing=n.listing AND s.post=n.post
    CROSS JOIN occurrence o ON o.id=s.occurrence_id AND o.current=1
    LEFT JOIN mapped_member l ON l.mapped_id=n.id AND l.member=s.member
    WHERE k.post IS NOT NULL AND s.state IN ('supported','attached') AND l.listed IS NOT 0
      AND NOT EXISTS(SELECT 1 FROM observation x WHERE x.occurrence_id=o.id AND x.observed_id=m.observed_id
        AND x.listing=m.listing AND x.post=m.post)
    GROUP BY s.occurrence_id,m.id`;
  /**
   * Let the files of a publication also stand for the posts that name it as their source, such as a Reddit post that
   * links to RedGIFs. This follows only a link of a claimed account to a saved post. It never claims the author of the
   * linked publication. The copied record names the same download, so one repair restores the file for every post.
   */
  const projectLinks = Effect.gen(function* () {
    // Most scans find nothing new, and those must not write.
    if ((yield* db.number(`SELECT EXISTS(${linkedFiles}) n`)) === 0) return;
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec(
          `INSERT OR IGNORE INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
          SELECT lower(hex(randomblob(16))),occurrence_id,observed_id,account_id,listing,post,'',task_id,
            'linked-media:library','supported' FROM (${linkedFiles})`
        );
        if ((yield* db.number("SELECT changes() n")) > 0) yield* db.advance();
      })
    );
  });
  // Raised with each saved or cleared mark. These marks do not advance the revision of the library.
  let probeChanges = 0;
  const probeState = Effect.fnUntraced(function* (file: Location, state: "unavailable" | "changed" | null) {
    if (state === null)
      yield* db.exec(
        `DELETE FROM health_probe WHERE occurrence_id=? AND EXISTS(
          SELECT 1 FROM occurrence WHERE id=? AND current=1 AND stamp=? AND path=?)`,
        file.id,
        file.id,
        file.stamp,
        file.path
      );
    else
      yield* db.exec(
        `INSERT INTO health_probe(occurrence_id,state)
          SELECT id,? FROM occurrence WHERE id=? AND current=1 AND stamp=? AND path=?
          ON CONFLICT(occurrence_id) DO UPDATE SET state=excluded.state WHERE state<>excluded.state`,
        state,
        file.id,
        file.stamp,
        file.path
      );
    if ((yield* db.number("SELECT changes() n")) > 0) probeChanges += 1;
  });
  // Bring the decisions on two records of one file together before one of the rows is dropped.
  // The version cannot tell them apart: a copied decision starts again at version 1, and joining
  // two accounts raises the version without any decision.
  const carryDecisions = Effect.fnUntraced(function* (row: Location, older: Location) {
    const same = `p.observed_id=s.observed_id AND p.listing=s.listing AND p.post=s.post AND p.member=s.member
      AND p.task_id=s.task_id AND p.reason=s.reason`;
    // An earlier decision counts as long as the current record was never decided or reopened.
    yield* db.exec(
      `UPDATE observation AS s SET state=p.state FROM observation p WHERE s.occurrence_id=? AND p.occurrence_id=?
      AND ${same} AND p.state IN ('attached','dismissed') AND s.state IN ('supported','uncertain')
      AND s.version=1+(SELECT count(*) FROM correction_member WHERE observation_id=s.id)`,
      row.id,
      older.id
    );
    // A decision on the current record is always the later one. Keep the version, so undo still works.
    yield* db.exec(
      `UPDATE observation AS s SET state=p.state FROM observation p WHERE s.occurrence_id=? AND p.occurrence_id=?
      AND ${same} AND p.state IN ('attached','dismissed') AND s.state<>p.state`,
      older.id,
      row.id
    );
    // Keep the row that has an undo history.
    yield* db.exec(
      `DELETE FROM observation AS s WHERE occurrence_id=? AND version=1 AND EXISTS(
      SELECT 1 FROM observation p WHERE p.occurrence_id=? AND p.version>1 AND ${same})`,
      row.id,
      older.id
    );
    yield* db.exec("UPDATE OR IGNORE observation SET occurrence_id=? WHERE occurrence_id=?", row.id, older.id);
  });
  // A drive can get back a number that an older record of the same file still holds. Keep the
  // current record and give it the older evidence. Verified content wins, then the older one.
  const absorb = Effect.fnUntraced(function* (row: Location, older: Location) {
    yield* carryDecisions(row, older);
    yield* db.exec("UPDATE OR IGNORE promoted_member SET occurrence_id=? WHERE occurrence_id=?", row.id, older.id);
    yield* carryPosts(older.id, row.id);
    const [kept, dropped] = row.sha === null ? [older.itemId, row.itemId] : [row.itemId, older.itemId];
    yield* db.exec("UPDATE occurrence SET item_id=?,saved=max(saved,?) WHERE id=?", kept, older.saved, row.id);
    yield* db.exec("DELETE FROM occurrence WHERE id=?", older.id);
    if (dropped === kept) return;
    yield* carryLinks(dropped, kept);
    yield* db.exec("DELETE FROM content WHERE id=?", dropped);
  });
  // Save the drive's present number for files that are otherwise unchanged. Nothing the
  // library shows depends on it, so an open preview stays valid and no tile is rebuilt. Only
  // joining two records of one file is a change that the library can show.
  const renumber = Effect.fnUntraced(function* (
    files: ReadonlyArray<{ readonly path: string; readonly stamp: string; readonly found: string | null }>
  ) {
    const moved = A.filter(
      files,
      ({ stamp, found }) => found !== null && found !== stamp && fileVersion(found) === fileVersion(stamp)
    );
    if (moved.length === 0) return;
    yield* db.write(
      Effect.gen(function* () {
        const waiting = yield* db.number("SELECT EXISTS(SELECT 1 FROM dirty) n");
        let merged = false;
        for (const { path, stamp, found } of moved) {
          const older = yield* db.first(Location, `${locationQuery} WHERE o.path=? AND o.stamp=?`, path, found);
          const row = older === undefined ? undefined : yield* location(path);
          if (
            older !== undefined &&
            row?.stamp === stamp &&
            (row.sha === null || older.sha === null || row.itemId === older.itemId)
          ) {
            yield* absorb(row, older);
            merged = true;
          }
          // Records with different verified bytes are left for the usual replacement.
          yield* db.exec(
            `UPDATE occurrence SET stamp=? WHERE path=? AND stamp=? AND current=1
            AND NOT EXISTS(SELECT 1 FROM occurrence WHERE path=? AND stamp=?)`,
            found,
            path,
            stamp,
            path,
            found
          );
          yield* db.exec("UPDATE pending_member SET stamp=? WHERE path=? AND stamp=?", found, path, stamp);
        }
        if (merged) yield* db.advance();
        else if (waiting === 0) yield* db.exec("DELETE FROM dirty");
      })
    );
  });
  const replace = (old: Location, stamp: string | null, digest?: string, changedBytes = false) =>
    db.write(
      Effect.gen(function* () {
        const row = yield* current(old.id);
        if (row === undefined || row.stamp !== old.stamp || row.path !== old.path) return;
        yield* probeState(row, changedBytes || (stamp !== null && stamp !== row.stamp) ? "changed" : null);
        if (stamp === row.stamp) {
          if (row.available === 0) {
            yield* db.exec("UPDATE occurrence SET available=1 WHERE id=?", row.id);
            yield* db.advance();
          }
          return;
        }
        if (
          stamp === null ||
          (digest !== undefined && (yield* ignored(digest)) === 1) ||
          (digest === undefined && (yield* hasIgnores) === 1)
        ) {
          if (row.available === 1) {
            yield* db.exec("UPDATE occurrence SET available=0 WHERE id=?", row.id);
            yield* db.advance();
          }
          return;
        }
        const next = yield* newOccurrence(row.path, stamp, row.saved, digest);
        yield* probeState(next, "changed");
        yield* carryVersion(row, next);
        yield* db.advance();
      })
    );
  // Give one item what the owner decided about another item with the same picture or sound. The item that was
  // answered more often has the later answer, and a cleared answer counts as one.
  const carryJudgments = Effect.fnUntraced(function* (from: string, to: string) {
    const later = `NOT EXISTS(SELECT 1 FROM answer_version t WHERE t.item_id=? AND t.party_id=a.party_id
      AND t.version>=coalesce((SELECT version FROM answer_version WHERE item_id=? AND party_id=a.party_id),0))`;
    yield* db.exec(
      `DELETE FROM appearance AS a WHERE item_id=? AND ${later}
      AND EXISTS(SELECT 1 FROM answer_version WHERE item_id=? AND party_id=a.party_id)`,
      to,
      to,
      from,
      from
    );
    yield* db.exec(
      `INSERT OR IGNORE INTO appearance(party_id,item_id,verdict)
      SELECT party_id,?,verdict FROM appearance a WHERE item_id=? AND ${later}`,
      to,
      from,
      to,
      from
    );
    yield* db.exec(
      `INSERT INTO answer_version(party_id,item_id,version) SELECT party_id,?,version FROM answer_version WHERE item_id=?
      ON CONFLICT(party_id,item_id) DO UPDATE SET version=max(version,excluded.version)`,
      to,
      from
    );
    yield* db.exec(
      "INSERT OR IGNORE INTO exclusion(party_id,item_id) SELECT party_id,? FROM exclusion WHERE item_id=?",
      to,
      from
    );
    yield* db.exec(
      "INSERT OR IGNORE INTO reference(party_id,item_id) SELECT party_id,? FROM reference WHERE item_id=?",
      to,
      from
    );
    // A party has one cover. It stays with a copy that can still be shown.
    if (
      (yield* db.number(
        "SELECT EXISTS(SELECT 1 FROM occurrence WHERE item_id=? AND current=1 AND available=1) n",
        from
      )) === 1
    )
      return;
    const covers = yield* db.rows(TextId, "SELECT party_id id FROM reference WHERE item_id=? AND cover=1", from);
    yield* db.exec("UPDATE reference SET cover=0 WHERE item_id=?", from);
    for (const { id } of covers) yield* db.exec("UPDATE reference SET cover=1 WHERE party_id=? AND item_id=?", id, to);
  });
  const hasNamedFace = (itemId: string) =>
    db.number("SELECT EXISTS(SELECT 1 FROM face_sample WHERE item_id=? AND party_id IS NOT NULL) n", itemId);
  /**
   * Follow an edit that changed only the metadata of a file. The caller has read the bytes and found the receipt. The
   * record of the file stays, with its sources, posts and corrections. False when the usual replacement must decide.
   */
  const carryEdit = (old: Location, stamp: string, digest: string) =>
    db.write(
      Effect.gen(function* () {
        const row = yield* current(old.id);
        if (row === undefined || row.stamp !== old.stamp || row.path !== old.path || row.sha !== old.sha) return false;
        if (row.sha === digest || (yield* listed(digest)) === 1) return false;
        if (
          (yield* db.first(TextId, "SELECT id FROM occurrence WHERE path=? AND stamp=?", row.path, stamp)) !== undefined
        )
          return false;
        const target = yield* db.first(TextId, "SELECT id FROM content WHERE sha=?", digest);
        const shared = yield* db.number(
          "SELECT EXISTS(SELECT 1 FROM occurrence WHERE item_id=? AND id<>? AND current=1) n",
          row.itemId,
          row.id
        );
        let itemId = row.itemId;
        if (shared === 1) {
          // The other copies still have the former bytes, so they keep their item.
          itemId = target?.id ?? key();
          if (target === undefined)
            yield* db.exec("INSERT INTO content(id,kind,sha) VALUES(?,?,?)", itemId, row.kind, digest);
          yield* carryOwnLinks(row, itemId);
          yield* db.exec("UPDATE occurrence SET item_id=? WHERE id=?", itemId, row.id);
          yield* carryJudgments(row.itemId, itemId);
        } else if (target !== undefined) {
          // A copy was edited before. Join both again in the older item, unless only the other one has named faces.
          let dropped = target.id;
          if ((yield* hasNamedFace(dropped)) === 1 && (yield* hasNamedFace(itemId)) === 0)
            [itemId, dropped] = [dropped, itemId];
          yield* db.exec("UPDATE occurrence SET item_id=? WHERE item_id=?", itemId, dropped);
          yield* carryLinks(dropped, itemId);
          yield* carryJudgments(dropped, itemId);
          yield* db.exec("DELETE FROM content WHERE id=?", dropped);
        }
        yield* db.exec("UPDATE content SET sha=? WHERE id=?", digest, itemId);
        yield* db.exec("UPDATE occurrence SET stamp=?,available=1 WHERE id=?", stamp, row.id);
        yield* db.exec("DELETE FROM health_probe WHERE occurrence_id=?", row.id);
        if ((yield* db.number("SELECT changes() n")) > 0) probeChanges += 1;
        // The bytes are proven, so a report that waits for the former version still describes this file.
        yield* db.exec("UPDATE pending_member SET stamp=? WHERE path=? AND stamp=?", stamp, row.path, row.stamp);
        yield* db.advance();
        return true;
      })
    );
  /** Remove an item that the entry `sha` of the ignore list covers. Its downloads keep only the number of its files. */
  const forgetContent = Effect.fnUntraced(function* (id: string, sha: string) {
    // Each download needs its path count for coverage. The post needs a separate count across downloads.
    // A repeated download may name the same member, or two different members may share one local file.
    yield* db.exec(
      `WITH held AS (
        SELECT s.task_id,s.observed_id,s.listing,s.post,o.path,
          CASE WHEN s.member<>'' THEN 'm:'||s.member ELSE 'o:'||o.id END slot
        FROM observation s JOIN occurrence o ON o.id=s.occurrence_id
        WHERE o.item_id=? AND o.current=1 AND s.task_id<>''
      ), totals AS (
        SELECT observed_id,listing,post,count(DISTINCT slot) copies FROM held GROUP BY observed_id,listing,post
      )
      INSERT INTO forgotten_file(task_id,sha,files,copies)
      SELECT task_id,?,count(DISTINCT path),max(t.copies) FROM held JOIN totals t USING(observed_id,listing,post)
      GROUP BY task_id ON CONFLICT(task_id,sha) DO UPDATE SET
        files=max(files,excluded.files),copies=max(coalesce(copies,0),excluded.copies)`,
      id,
      sha
    );
    // A different live task may already have saved new bytes at this path.
    yield* db.exec(
      `DELETE FROM pending_member WHERE (path,stamp) IN (SELECT path,stamp FROM occurrence WHERE item_id=?)`,
      id
    );
    yield* db.exec(`DELETE FROM discovery WHERE path IN (SELECT path FROM occurrence WHERE item_id=?)`, id);
    yield* db.exec(
      `DELETE FROM correction WHERE id IN (SELECT m.correction_id FROM correction_member m
      JOIN observation s ON s.id=m.observation_id JOIN occurrence o ON s.occurrence_id=o.id WHERE o.item_id=?)`,
      id
    );
    yield* social.beforeForget(id);
    // A finished link ends with its last file, as it does after Unlink.
    yield* db.exec(
      `DELETE FROM party_link AS l WHERE completed IS NOT NULL
      AND EXISTS(SELECT 1 FROM party_item WHERE party_id=l.party_id AND task_id=l.task_id AND item_id=?)
      AND NOT EXISTS(SELECT 1 FROM party_item WHERE party_id=l.party_id AND task_id=l.task_id AND item_id<>?)`,
      id,
      id
    );
    yield* db.exec("DELETE FROM content WHERE id=?", id);
    yield* social.afterForget();
  });
  // A reconnect can change ctime while retaining the same path and bytes.
  // Keep the original observation IDs and correction history. Rehome any new
  // evidence and completion receipts before removing the provisional version.
  const mergeLocation = Effect.fnUntraced(function* (row: Location, target: string) {
    const prior = yield* sameLocation(row.path, target);
    const edited =
      prior === undefined
        ? 0
        : yield* db.number("SELECT EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND version>1) n", row.id);
    if (prior === undefined || edited === 1) {
      // Concurrent manual decisions on the provisional version must survive.
      yield* db.exec("UPDATE occurrence SET item_id=? WHERE id=?", target, row.id);
    } else {
      yield* db.exec("UPDATE OR IGNORE observation SET occurrence_id=? WHERE occurrence_id=?", prior.id, row.id);
      yield* db.exec("UPDATE OR IGNORE promoted_member SET occurrence_id=? WHERE occurrence_id=?", prior.id, row.id);
      yield* carryPosts(row.id, prior.id);
    }
    yield* carryLinks(row.itemId, target);
    yield* db.exec("DELETE FROM content WHERE id=?", row.itemId);
    if (prior !== undefined && edited === 0) yield* reconnect(prior.id, row.stamp, row.saved);
  });
  const publish = (file: Location, digest: string) =>
    db.write(
      Effect.gen(function* () {
        const row = yield* current(file.id);
        if (row === undefined || row.available !== 1 || row.stamp !== file.stamp) return yield* fail("changed");
        if (row.sha !== null) {
          if (row.sha !== digest) return yield* fail("changed");
          return row.itemId;
        }
        const forgotten = yield* forgottenAs(digest);
        if (forgotten !== undefined) {
          yield* forgetContent(row.itemId, forgotten);
          yield* db.advance();
          return null;
        }
        const target = yield* db.first(TextId, "SELECT id FROM content WHERE sha=?", digest);
        if (target === undefined) {
          yield* db.exec("UPDATE content SET sha=?,version=version+1 WHERE id=?", digest, row.itemId);
          yield* db.exec("DELETE FROM quarantine WHERE item_id=?", row.itemId);
          yield* db.exec("INSERT OR IGNORE INTO dirty VALUES(?)", row.itemId);
        } else {
          yield* mergeLocation(row, target.id);
        }
        yield* db.advance();
        return target?.id ?? row.itemId;
      })
    );
  const stage = (report: MemberReport, completed: number) =>
    db.write(
      Effect.gen(function* () {
        yield* db.exec(
          "DELETE FROM pending_member WHERE task_id=? AND (created<>? OR completed<>? OR attempt_id<>?)",
          report.taskId,
          report.createdAt,
          completed,
          report.attemptId
        );
        yield* db.exec("DELETE FROM pending_gap WHERE task_id=?", report.taskId);
        let unreadable = false;
        for (const { path, stamp, metadata } of report.members) {
          yield* db.exec(
            `INSERT OR IGNORE INTO pending_member(task_id,attempt_id,created,completed,path,stamp)
        VALUES(?,?,?,?,?,?)`,
            report.taskId,
            report.attemptId,
            report.createdAt,
            completed,
            path,
            stamp
          );
          // Only persist the allowlisted fields returned by the decoder.
          // A downloader frame can also carry transient request metadata.
          const receipt = metadata === undefined ? O.none() : readPost(metadata);
          const normalized = O.flatMap(receipt, encodeStaged);
          if (metadata !== undefined && O.isNone(normalized)) unreadable = true;
          if (O.isSome(normalized))
            yield* db.exec(
              `INSERT OR IGNORE INTO pending_social(task_id,path,metadata)
             SELECT task_id,path,? FROM pending_member WHERE task_id=? AND path=? AND stamp=? AND attempt_id=?`,
              normalized.value,
              report.taskId,
              path,
              stamp,
              report.attemptId
            );
        }
        if (unreadable || report.partial === true)
          yield* db.exec(
            "INSERT INTO pending_gap(task_id,created,completed,unreadable) VALUES(?,?,?,?)",
            report.taskId,
            report.createdAt,
            completed,
            report.partial === true ? 0 : 1
          );
      })
    );
  const pending = (taskId: string, created: number, completed: number) =>
    db.rows(
      Pending,
      "SELECT path,stamp FROM pending_member WHERE task_id=? AND created=? AND completed=?",
      taskId,
      created,
      completed
    );
  const promoted = (taskId: string, created: number, completed: number) =>
    db.rows(
      Location,
      // Start from the few receipts of the task. The shared query lets SQLite start from every current file.
      `SELECT o.id,o.item_id itemId,o.path,o.stamp,o.available,o.saved,i.sha,i.version,i.kind FROM promoted_member m
      CROSS JOIN occurrence o ON o.id=m.occurrence_id CROSS JOIN content i ON i.id=o.item_id
      WHERE m.task_id=? AND m.created=? AND m.completed=? AND o.current=1 AND o.available=1
      ORDER BY o.id LIMIT 256`,
      taskId,
      created,
      completed
    );
  const located = (taskId: string) =>
    db.rows(
      Located,
      `SELECT DISTINCT o.path,o.stamp,b.post,b.member FROM observation b JOIN occurrence o ON o.id=b.occurrence_id
      WHERE b.task_id=? AND o.current=1 AND b.reason NOT GLOB 'linked-media*' ORDER BY b.member,o.path LIMIT 1024`,
      taskId
    );
  const missingTasks = (input: { readonly partyId: string; readonly mappedId: string; readonly accountId?: string }) =>
    db.rows(
      MissingTask,
      `SELECT b.task_id id,COALESCE(pm.completed,o.saved) saved,
        json_group_array(DISTINCT json_object('path',o.path,'stamp',o.stamp)) lost FROM mapped_post m
      JOIN observation b ON b.observed_id=m.observed_id AND b.listing=m.listing AND b.post=m.post
      JOIN occurrence o ON o.id=b.occurrence_id JOIN claim c ON c.account_id=b.account_id
      LEFT JOIN promoted_member pm ON pm.task_id=b.task_id AND pm.occurrence_id=o.id
      JOIN account selected ON selected.id=b.account_id AND selected.standing='live'
      JOIN account origin ON origin.id=m.observed_id AND origin.standing='live'
      WHERE m.id=? AND c.party_id=? AND (? IS NULL OR b.account_id=?)
        AND b.state IN ('supported','attached') AND o.available=0 AND o.current=1 AND b.task_id<>''
        AND NOT EXISTS (SELECT 1 FROM health_probe WHERE occurrence_id=o.id)
        AND NOT EXISTS (SELECT 1 FROM quarantine WHERE item_id=o.item_id)
        AND NOT EXISTS (SELECT 1 FROM occurrence v WHERE v.item_id=o.item_id AND v.available=1)
      GROUP BY 1,2`,
      input.mappedId,
      input.partyId,
      input.accountId ?? null,
      input.accountId ?? null
    );
  const reconciliationPaths = (taskId: string, created: number, completed: number, primary?: string) =>
    db.rows(
      Pending,
      `SELECT path,stamp FROM pending_member WHERE task_id=? AND created=? AND completed=?
      UNION SELECT o.path,o.stamp FROM promoted_member m JOIN occurrence o ON o.id=m.occurrence_id
      WHERE m.task_id=? AND m.created=? AND m.completed=? AND o.current=1
      UNION SELECT o.path,o.stamp FROM observation b JOIN occurrence o ON o.id=b.occurrence_id
      WHERE b.task_id=? AND o.saved=? AND o.path=? AND o.current=1
      ORDER BY path LIMIT 256`,
      taskId,
      created,
      completed,
      taskId,
      created,
      completed,
      taskId,
      completed,
      primary ?? null
    );
  const linkedFile = (id: string) =>
    db.number(
      `SELECT EXISTS(SELECT 1 FROM observation s
    JOIN claim c ON c.account_id=s.account_id WHERE s.occurrence_id=?)
    OR EXISTS(SELECT 1 FROM party_item l JOIN occurrence o ON o.item_id=l.item_id WHERE o.id=?) n`,
      id,
      id
    );
  const removeTask = (taskId: string) =>
    db.write(
      Effect.gen(function* () {
        // Files that were already linked stay with the party.
        yield* db.exec("DELETE FROM party_link WHERE task_id=?", taskId);
        yield* db.exec("DELETE FROM pending_member WHERE task_id=?", taskId);
        yield* db.exec("DELETE FROM pending_gap WHERE task_id=?", taskId);
        yield* db.exec("DELETE FROM forgotten_file WHERE task_id=?", taskId);
        yield* db.exec("DELETE FROM discovery WHERE task_id=?", taskId);
        const listed = yield* db.number("SELECT changes() n");
        yield* db.exec("DELETE FROM account_gap WHERE cause='files' AND reference=?", taskId);
        if (listed + (yield* db.number("SELECT changes() n")) > 0) yield* db.advance();
      })
    );
  const liveBatch = (after: string, limit = 48) =>
    db.rows(
      LiveLocation,
      `SELECT o.id,o.item_id itemId,o.path,o.stamp,o.available,o.saved,i.sha,i.version,i.kind,h.state probe
      FROM occurrence o JOIN content i ON i.id=o.item_id LEFT JOIN health_probe h ON h.occurrence_id=o.id
      WHERE o.current=1 AND o.id>? ORDER BY o.id LIMIT ?`,
      after,
      limit
    );
  const toVerify = (after: string) =>
    db.first(
      Location,
      `${locationQuery} WHERE i.sha IS NULL AND o.available=1 AND o.id>?
    AND (EXISTS(SELECT 1 FROM observation s JOIN claim c ON c.account_id=s.account_id WHERE s.occurrence_id=o.id)
      OR EXISTS(SELECT 1 FROM party_item WHERE item_id=o.item_id)
      OR (i.kind<>'audio' AND EXISTS(SELECT 1 FROM face_settings WHERE enabled=1 AND paused=0 AND o.saved>=since)))
    ORDER BY o.id LIMIT 1`,
      after
    );
  const copies = (itemId: string, after?: Location) =>
    db.rows(
      Location,
      `${locationQuery}
      WHERE o.item_id=? AND o.available=1 AND (? IS NULL OR o.saved<? OR (o.saved=? AND o.id>?))
      ORDER BY o.saved DESC,o.id LIMIT 32`,
      itemId,
      after?.saved ?? null,
      after?.saved ?? null,
      after?.saved ?? null,
      after?.id ?? ""
    );
  // Deleting the file or replacing it does not make the download incomplete. Count every known file of the post, or
  // of the task when the post is not known, and the reported paths that the library already follows.
  const accounted = Effect.fnUntraced(function* (
    { post, expected, forgotten, found, lost }: Shortage,
    task: string,
    account?: SourceProfile
  ) {
    let followed = 0;
    for (const path of lost)
      followed += yield* db.number("SELECT EXISTS(SELECT 1 FROM occurrence WHERE path=? AND current=1) n", path);
    // A forgotten file can also be deleted. `forgotten` counts only those that are still on the disk.
    const ignores = yield* db.number("SELECT coalesce(sum(files),0) n FROM forgotten_file WHERE task_id=?", task);
    const removed = Math.max(0, ignores - forgotten);
    if (found + followed + removed >= expected) return true;
    // Walk from the few reports of this download to their files. The unary plus keeps the index on `current` out of
    // the plan, because it would lead over every file of the library.
    const members = (reports: string, ...args: ReadonlyArray<string>) =>
      db.number(
        `WITH RECURSIVE ${reports}
        SELECT count(DISTINCT CASE WHEN member<>'' THEN 'm'||member ELSE 'f'||id END) n FROM (
          SELECT o.id,max(s.member) member FROM report s JOIN occurrence o ON o.id=s.occurrence_id
          WHERE +o.current=1 GROUP BY o.id)`,
        ...args
      );
    if (post !== undefined && account !== undefined) {
      const [observed] = yield* accounts(account);
      if (observed === undefined) return false;
      // The index leads from the account over the listing to the post, so step through the listings of the account.
      const known = yield* members(
        `owner(id) AS (VALUES(?)),
        listed(name) AS (
          SELECT min(listing) FROM observation WHERE observed_id=(SELECT id FROM owner)
          UNION ALL SELECT (SELECT min(listing) FROM observation
            WHERE observed_id=(SELECT id FROM owner) AND listing>name) FROM listed WHERE name IS NOT NULL),
        report AS (SELECT s.occurrence_id,s.member FROM listed CROSS JOIN observation s
          ON s.observed_id=(SELECT id FROM owner) AND s.listing=listed.name AND s.post=?)`,
        observed.id,
        post
      );
      return known + forgotten + removed >= expected;
    }
    const known = yield* members("report AS (SELECT occurrence_id,member FROM observation WHERE task_id=?)", task);
    return known + forgotten + removed >= expected;
  });
  const settleGaps = Effect.fnUntraced(function* ({ gaps, checked }: FoundGaps) {
    const complete = MutableHashSet.empty<string>();
    for (const profile of checked) {
      const seen = yield* observed(profile);
      if (seen !== undefined) MutableHashSet.add(complete, seen.account.id);
    }
    const wanted = MutableHashSet.empty<string>();
    const identity = (row: typeof StoredGap.Type) => A.join([row.account, row.cause, row.listing, row.reference], "\0");
    const stored = yield* db.rows(StoredGap, "SELECT account_id account,cause,listing,reference FROM account_gap");
    const before = H.fromIterable(A.map(stored, identity));
    for (const gap of gaps) {
      const seen = yield* observed(gap.account);
      if (seen === undefined) continue;
      const { account } = seen;
      // A renamed account is checked under its present name.
      if (gap.cause === "map" && account.canonical !== null && MutableHashSet.has(complete, account.canonical))
        continue;
      const row = { account: account.id, cause: gap.cause, listing: gap.listing ?? "", reference: gap.reference };
      if (MutableHashSet.has(wanted, identity(row))) continue;
      MutableHashSet.add(wanted, identity(row));
      if (!H.has(before, identity(row)))
        yield* db.exec(
          "INSERT INTO account_gap(account_id,cause,listing,reference) VALUES(?,?,?,?)",
          row.account,
          row.cause,
          row.listing,
          row.reference
        );
    }
    for (const row of stored)
      if (!MutableHashSet.has(wanted, identity(row)))
        yield* db.exec(
          "DELETE FROM account_gap WHERE account_id=? AND cause=? AND listing=? AND reference=?",
          row.account,
          row.cause,
          row.listing,
          row.reference
        );
  });
  // Whether the last scan of this session read everything, so that only the recorded account gaps are open. The library
  // keeps one flag for all causes, so a restart forgets this and a partial library stays in doubt until its next scan.
  let onlyGaps = false;
  /** Saved records that the last complete scan could not read and that name no account. */
  const unattributed = db.number("SELECT unattributed n FROM library WHERE singleton=1");
  // Only a complete scan passes what it found. Without it the earlier gaps and the time of the last scan stay.
  const refresh = (time: number, incomplete: boolean, found?: FoundGaps) =>
    db
      .write(
        Effect.gen(function* () {
          const old = yield* db.metadata;
          const recorded = yield* unattributed;
          const before = yield* changed;
          if (found !== undefined) yield* settleGaps(found);
          const moved = (yield* changed) !== before;
          const nameless = found?.unattributed ?? recorded;
          const partial =
            incomplete || nameless > 0 || (yield* db.number("SELECT EXISTS(SELECT 1 FROM account_gap) n")) === 1;
          const narrowed = found !== undefined && !incomplete && nameless === 0;
          const settled = narrowed !== onlyGaps;
          yield* db.exec(
            "UPDATE library SET last_refresh=?,partial=?,unattributed=?",
            found === undefined ? old.last_refresh : time,
            partial ? 1 : 0,
            nameless
          );
          if (
            moved ||
            (partial && settled) ||
            old.partial !== (partial ? 1 : 0) ||
            recorded !== nameless ||
            (old.last_refresh === null && found !== undefined)
          )
            yield* db.advance();
          onlyGaps = narrowed;
        })
      )
      .pipe(
        Effect.onError(() =>
          Effect.sync(() => {
            onlyGaps = false;
          })
        )
      );
  /**
   * Where a count of zero can still be wrong: nowhere, on the accounts with a gap, or everywhere. A record without an
   * account and an interrupted scan can concern any post.
   */
  const doubt = Effect.gen(function* () {
    const { last_refresh, partial } = yield* db.metadata;
    if (last_refresh === null) return "all" as const;
    if (partial === 0) return "none" as const;
    return onlyGaps && (yield* unattributed) === 0 ? ("accounts" as const) : ("all" as const);
  });
  return {
    ...AccountIdentity.of({ accounts, ensure }),
    known,
    linked,
    importInventory,
    changedPosts,
    hasPicture,
    savePicture,
    fillPicture,
    remember,
    record,
    social,
    ingest,
    projectLinks,
    location,
    newOccurrence,
    holding,
    listed,
    forgottenAs,
    ignored,
    current,
    renumber,
    replace,
    carryEdit,
    publish,
    stage,
    pending,
    promoted,
    located,
    missingTasks,
    probeState,
    probeChanges: Effect.sync(() => probeChanges),
    reconciliationPaths,
    linkedFile,
    removeTask,
    liveBatch,
    toVerify,
    copies,
    accounted,
    unattributed,
    doubt,
    refresh,
    hasIgnores,
    forgetContent,
  };
};
/**
 * Record source facts and task-bound reports separately. Publishing a digest can collapse exact copies while retaining every occurrence.
 *
 * **Example** (Reconcile a previously indexed path)
 *
 * ```ts
 * import { makeEvidence } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const current = (db: Store) => (path: string) => makeEvidence(db).location(path)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeEvidence = (db: Store) => makeEvidenceWith({ db });
/**
 * Reads and transactional updates for source inventory, saved files and pending reports.
 *
 * @category models
 * @since 0.0.0
 */
export type Evidence = ReturnType<typeof makeEvidence>;
