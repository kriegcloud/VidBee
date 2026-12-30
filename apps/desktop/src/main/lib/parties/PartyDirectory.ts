import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as Struct from "effect/Struct";
import * as M from "../../../shared/Parties.model.js";
import { classifyPartyAddress } from "../../../shared/PartyAddresses.model.js";
import { parsePartyProfile, profileForAccount } from "../../../shared/PartySourceUrls.model.js";
import { makeDiscovery } from "./PartyDiscovery.js";
import { Account, accountQuery, gapQuery, pageMeta, showTile, visible, waitingMatch } from "./PartyEvidence.js";
import { fail, key, TextId } from "./PartyStore.js";
import type { ReviewCommit } from "../../../shared/PartyDiscovery.model.js";
import type { SourceProfile } from "../../../shared/PartySources.model.js";
import type { Evidence } from "./PartyEvidence.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

// The same rows as the unavailable list. That view starts from every missing file of the library, which is slow while
// a drive is not connected. A count for one party starts from the files of that party.
const unavailableCount = `SELECT count(*) FROM (
    SELECT o.item_id FROM claim c JOIN observation s ON s.account_id=c.account_id AND s.state IN ('supported','attached')
      JOIN occurrence o INDEXED BY occurrence_gone ON o.id=s.occurrence_id WHERE c.party_id=p.id AND o.available=0
    UNION SELECT item_id FROM appearance WHERE party_id=p.id
    UNION SELECT item_id FROM reference WHERE party_id=p.id
    UNION SELECT item_id FROM party_item WHERE party_id=p.id
  ) g JOIN content i ON i.id=g.item_id
  WHERE EXISTS(SELECT 1 FROM occurrence WHERE item_id=i.id AND available=0)
    AND NOT EXISTS(SELECT 1 FROM occurrence WHERE item_id=i.id AND available=1)
    AND NOT EXISTS(SELECT 1 FROM exclusion WHERE party_id=p.id AND item_id=i.id)
    AND NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha) AND ${visible}`;
// Each account of claim c: the claimed one and those joined to it. Both sides of OR have an index, coalesce has none.
const joinedAccount = "((a.id=c.account_id AND a.canonical IS NULL) OR a.canonical=c.account_id)";
const summaryColumns = `p.id,p.name,p.kind,
  coalesce((SELECT picture FROM party_portrait WHERE party_id=p.id),
    (SELECT t.picture FROM claim c CROSS JOIN account a ON ${joinedAccount}
      JOIN account_picture t ON t.account_id=a.id
      WHERE c.party_id=p.id AND NOT EXISTS(SELECT 1 FROM party_portrait_removed WHERE party_id=p.id)
      ORDER BY c.rowid,a.rowid LIMIT 1)) portrait,
  (SELECT count(*) FROM claim c WHERE c.party_id=p.id) accounts,
  (SELECT count(*) FROM gallery g WHERE g.party_id=p.id AND g.excluded=0 AND ${showTile}) items,
  (SELECT count(DISTINCT o.item_id) FROM claim c JOIN observation s ON s.account_id=c.account_id
    JOIN occurrence o ON o.id=s.occurrence_id JOIN content i ON i.id=o.item_id
    WHERE c.party_id=p.id AND ${waitingMatch}) waiting,
  (${unavailableCount}) unavailable,
  (SELECT count(*) FROM gallery g WHERE g.party_id=p.id AND g.excluded=0 AND g.verdict='appears') confirmed,
  (SELECT o.path FROM reference r JOIN occurrence o ON r.item_id=o.item_id AND o.available=1
    WHERE r.party_id=p.id AND r.cover=1 ORDER BY o.saved DESC LIMIT 1) cover`;
// One result per site and handle. A joined name belongs to the past. If the same
// party has claimed that name again, show its current account only.
const FindRow = S.Struct({
  ...M.Summary.fields,
  matchedAccounts: S.fromJsonString(M.Summary.fields.matchedAccounts),
});
const matches = `CASE WHEN ?='' THEN '[]' ELSE (
  SELECT json_group_array(CASE WHEN currentName THEN json_object('site',site,'account',handle)
    ELSE json_object('site',site,'account',handle,'standing','historical') END) FROM (
    SELECT a.site,a.handle,max(a.standing='live' AND a.canonical IS NULL) currentName
    FROM claim c CROSS JOIN account a ON ${joinedAccount}
    WHERE c.party_id=p.id AND instr(lower(a.handle),?)>0
    GROUP BY a.site,a.handle
    ORDER BY (lower(a.handle)=?) DESC,a.site,a.handle LIMIT 4
  )) END matchedAccounts`;
const partyQuery = `SELECT ${summaryColumns},
  (SELECT count(*) FROM post_page WHERE party_id=p.id AND account_id='') mapped,
  (SELECT count(*) FROM post_page WHERE party_id=p.id AND account_id='' AND coverage='partial') partialPosts,
  (SELECT count(*) FROM observation s JOIN claim c ON c.account_id=s.account_id
    JOIN occurrence o ON o.id=s.occurrence_id JOIN content i ON i.id=o.item_id
    WHERE c.party_id=p.id AND s.state='uncertain' AND o.available=1 AND ${visible}) uncertain,
  (SELECT count(*) FROM gallery g WHERE g.party_id=p.id AND g.excluded=1) excluded,
  (SELECT count(*) FROM gallery g WHERE g.party_id=p.id AND g.excluded=0 AND NOT ${showTile}) withheld,
  (SELECT count(*) FROM reference r WHERE r.party_id=p.id) AS "references",
  (SELECT id FROM correction WHERE party_id=p.id ORDER BY revision DESC LIMIT 1) undoId,
  (SELECT json_object('action',k.action,'site',a.site,'account',a.handle) FROM correction k
    JOIN account a ON a.id=k.source_id WHERE k.party_id=p.id ORDER BY k.revision DESC LIMIT 1) undoes
  FROM party p WHERE p.id=?`;
const PartyRow = S.Struct({
  ...Struct.omit(M.Party.fields, ["gaps", "undoes"]),
  undoes: M.Party.fields.undoes.pipe(S.fromJsonString, S.NullOr),
});
const GapRow = S.Struct({ ...M.AccountGap.fields, listings: S.fromJsonString(M.AccountGap.fields.listings) });
const CorrectionRow = S.Struct({
  id: S.String,
  party_id: S.String,
  action: S.String,
  source_id: S.String,
  target_id: S.NullOr(S.String),
  old_owner: S.NullOr(S.String),
  new_owner: S.NullOr(S.String),
  source_version: S.Int,
  target_version: S.NullOr(S.Int),
});
/** The supported profile at an address, however it was written. */
const profileAt = (input: string): SourceProfile | null => {
  const address = classifyPartyAddress(input);
  return address.kind === "account" ? address.profile : null;
};
/**
 * The part of a link draft that can be committed. An address that cannot be linked does not hold back the others. A saved
 * footprint stays whole, and so does a draft in which nothing can be linked.
 */
const linkable = (draft: M.AccountDraft, rows: ReadonlyArray<M.Profile>): M.AccountDraft => {
  if (draft.action !== "link" || draft.urls === undefined) return draft;
  const urls = A.filter(draft.urls, (_, index) => rows[index]?.state === "unclaimed");
  return urls.length === 0 || urls.length === draft.urls.length ? draft : { ...draft, urls };
};
const searchText = (text?: string) => Str.toLowerCase(Str.trim(text ?? ""));
const unknownProfile = (url: string, profile: SourceProfile | null, standing: M.Profile["standing"]): M.Profile => ({
  standing,
  site: profile?.site ?? "",
  account: profile?.account ?? "",
  url: profile?.url ?? url,
  accountId: null,
  owner: null,
  files: 0,
  posts: 0,
  state: profile === null ? "invalid" : "unclaimed",
});
// Accounts of a given standing that have a name of this account.
const namesakes = `SELECT b.id FROM account a JOIN account b ON b.site=a.site AND b.handle=a.handle
  WHERE (a.id=? OR a.canonical=?) AND b.standing=? AND b.canonical IS NULL`;
const placeholders = (ids: ReadonlyArray<string>) =>
  A.join(
    A.map(ids, () => "?"),
    ","
  );
const byAccount = `SELECT count(DISTINCT o.item_id) n FROM observation s JOIN occurrence o ON o.id=s.occurrence_id
  JOIN content i ON i.id=o.item_id WHERE s.account_id=? AND o.available=1 AND ${visible}`;

/**
 * One account that updates of its party include. `link` changes with the ownership or identity of the account and each
 * time its updates are stopped or resumed, so work that was planned before can tell that it is out of date.
 *
 * **Example** (Name the account of a planned step)
 *
 * ```ts
 * import type { UpdateLink } from "./PartyDirectory.js"
 * export const label = ({ account, site }: UpdateLink) => `${account} on ${site}`
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const UpdateLink = S.Struct({
  partyId: S.String,
  accountId: S.String,
  site: S.String,
  account: S.String,
  url: S.String,
  link: S.String,
});
/**
 * A decoded account that updates of its party include. See {@link UpdateLink} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type UpdateLink = typeof UpdateLink.Type;
/**
 * Read the accounts that updates of a party include: live, linked and not stopped. Joined former names are part of
 * their account and have no row. This says nothing about what a site supports. Add conditions with `AND`.
 *
 * **Example** (Count the accounts of one party that can be updated)
 *
 * ```ts
 * import { updateLinkQuery } from "./PartyDirectory.js"
 * import type { Store } from "./PartyStore.js"
 * export const count = (db: Store) => (partyId: string) =>
 *   db.number(`SELECT count(*) n FROM (${updateLinkQuery} AND c.party_id=?)`, partyId)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const updateLinkQuery = `SELECT c.party_id partyId,a.id accountId,a.version accountVersion,a.site,a.handle account,a.url,
    a.version||'.'||coalesce(u.version,0) link
  FROM claim c JOIN account a ON a.id=c.account_id LEFT JOIN claim_updates u ON u.account_id=c.account_id
  WHERE a.standing='live' AND a.canonical IS NULL AND coalesce(u.stopped,0)=0`;
// Accounts that the account in the last parameter can be joined to. The rules are those of a join preview.
const renameTarget = `a.standing='live' AND EXISTS(SELECT 1 FROM account r JOIN claim k ON k.account_id=r.id
  WHERE k.party_id=c.party_id AND r.site=a.site AND r.id<>a.id AND r.canonical IS NULL AND r.standing='live'
    AND NOT EXISTS(SELECT 1 FROM account WHERE canonical=r.id) AND r.id=?)`;

/**
 * Build the party directory over a single library. Claims are exclusive and correction drafts must match their preview revision.
 *
 * **Example** (List the first twelve parties for one document)
 *
 * ```ts
 * import { makeDirectory } from "./PartyDirectory.js"
 * export const firstPage = (ports: Parameters<typeof makeDirectory>[0]) =>
 *   makeDirectory(ports).find(1, { limit: 12 })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeDirectory = ({
  db,
  evidence,
  session,
}: {
  readonly db: Store;
  readonly evidence: Evidence;
  readonly session: Session;
}) => {
  const get = Effect.fnUntraced(function* (partyId: string) {
    const { partialPosts, ...party } = yield* db.one(PartyRow, partyQuery, partyId);
    const gaps = yield* db.rows(GapRow, gapQuery, partyId);
    return {
      ...party,
      gaps,
      ...(partialPosts === undefined || partialPosts === 0 ? {} : { partialPosts }),
    } satisfies M.Party;
  });
  const requireParty = (partyId: string) => db.one(M.PartyLabel, "SELECT id,name,kind FROM party WHERE id=?", partyId);
  const create = (input: M.Request<"Create">) =>
    db.write(
      Effect.gen(function* () {
        const name = Str.trim(input.name);
        if (name.length === 0) return yield* fail("invalid");
        const previous = yield* db.first(
          M.PartyLabel,
          "SELECT id,name,kind FROM party WHERE request_id=?",
          input.requestId
        );
        if (previous !== undefined) {
          if (previous.name !== name || previous.kind !== input.kind)
            return yield* M.PartyFailure.make({ code: "conflict", holder: previous });
          return yield* get(previous.id);
        }
        const id = key();
        yield* db.exec(
          "INSERT INTO party(id,name,kind,request_id) VALUES(?,?,?,?)",
          id,
          name,
          input.kind,
          input.requestId
        );
        yield* db.advance();
        return yield* get(id);
      })
    );
  const rename = (input: M.Request<"Rename">) =>
    db.write(
      Effect.gen(function* () {
        const name = Str.trim(input.name);
        if (name.length === 0) return yield* fail("invalid");
        const current = yield* requireParty(input.partyId);
        // A repeated call after a lost answer finds its own result.
        if (current.name === name) return yield* get(current.id);
        if (current.name !== input.expectedName)
          return yield* M.PartyFailure.make({ code: "conflict", holder: current });
        yield* db.exec("UPDATE party SET name=? WHERE id=?", name, current.id);
        yield* db.advance();
        return yield* get(current.id);
      })
    );
  const find = (client: number, input: M.Request<"Find">) =>
    db.read(
      Effect.gen(function* () {
        const search = searchText(input.search);
        const handle = Str.replace(/^@/, "")(search);
        const from = `FROM party p WHERE (?='' OR instr(party_search_name(p.name),party_search_name(?))>0 OR (?<>'' AND EXISTS(
      SELECT 1 FROM claim c CROSS JOIN account a ON ${joinedAccount}
        WHERE c.party_id=p.id AND instr(lower(a.handle),?)>0))) AND (? IS NULL OR p.kind=?)`;
        const kind = input.kind ?? null;
        const filter = [search, search, handle, handle, kind, kind];
        const total = yield* db.number(`SELECT count(*) n ${from}`, ...filter);
        const meta = yield* pageMeta(db);
        return yield* session.page(
          client,
          "find",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              FindRow,
              `SELECT ${summaryColumns},${matches} ${from} AND (p.name COLLATE NOCASE,p.id)>(?,?) ORDER BY p.name COLLATE NOCASE,p.id LIMIT ?`,
              handle,
              handle,
              handle,
              ...filter,
              after?.rank ?? "",
              after?.id ?? "",
              limit
            ),
          (row) => ({ id: row.id, rank: row.name })
        );
      })
    );
  const load = (id: string) => db.one(Account, `${accountQuery} WHERE a.id=?`, id);
  // Unlinked files are only known by path until verification. Match a path
  // already in the library to its item, then count each affected item once.
  const affectedItems = (ids: readonly string[]) => `WITH selected(id) AS (VALUES ${A.join(
    A.map(ids, () => "(?)"),
    ","
  )}), affected(item_id) AS (
    SELECT g.item_id FROM selected t JOIN account_item g ON g.account_id=t.id WHERE ${showTile}
    UNION SELECT coalesce(o.item_id,d.path) FROM selected t JOIN discovery d ON d.account_id=t.id
    LEFT JOIN occurrence o ON o.path=d.path AND o.current=1 AND o.available=1
    WHERE d.uncertain=0 AND NOT EXISTS(SELECT 1 FROM ignored)
      AND NOT EXISTS(SELECT 1 FROM claim WHERE account_id=d.account_id)
  )`;
  const additions = (ids: readonly string[], partyId: string) =>
    db.one(
      S.Struct({ files: S.Int, gained: S.Int, existing: S.Int }),
      `${affectedItems(ids)}
      SELECT count(*) files, count(*) FILTER (WHERE g.item_id IS NULL) gained,
        count(*) FILTER (WHERE g.excluded=0) existing FROM affected e
        LEFT JOIN gallery g ON g.party_id=? AND g.item_id=e.item_id`,
      ...ids,
      partyId
    );
  // Media linked by hand stays, so it is not leaving. Count each visible item once. A confirmed appearance takes precedence
  // when both a second source and a positive answer retain the item.
  const departures = (accountId: string) =>
    db.one(
      S.Struct({ leaving: S.Int, retainedByAccount: S.Int, retainedByAppearance: S.Int }),
      `SELECT count(*) leaving,
        count(*) FILTER (WHERE g.verdict<>'appears' AND EXISTS(
          SELECT 1 FROM account_item other WHERE other.item_id=g.item_id
          AND other.party_id=g.party_id AND other.account_id<>g.account_id)) retainedByAccount,
        count(*) FILTER (WHERE g.verdict='appears') retainedByAppearance
      FROM account_item g WHERE g.account_id=? AND g.party_id IS NOT NULL AND g.excluded=0 AND ${showTile}
        AND NOT EXISTS(SELECT 1 FROM party_item l WHERE l.party_id=g.party_id AND l.item_id=g.item_id)`,
      accountId
    );
  const profileFor = Effect.fnUntraced(function* (row: Account): Effect.fn.Return<M.Profile, M.PartyFailure> {
    const id = row.canonical ?? row.id;
    const owner = row.owner === null ? null : yield* requireParty(row.owner);
    const posts = yield* db.number(`SELECT count(*) n FROM post_account WHERE account_id=?`, id);
    const files =
      owner === null
        ? yield* db.number(`${affectedItems([id])} SELECT count(*) n FROM affected`, id)
        : yield* db.number(`SELECT count(*) n FROM account_item g WHERE g.account_id=? AND ${showTile}`, id);
    return {
      standing: row.standing,
      site: row.site,
      account: row.handle,
      url: row.url,
      accountId: id,
      owner,
      posts,
      files,
      state: owner === null ? "unclaimed" : "claimed",
      ...(row.stopped === 1 ? { updatesStopped: true as const } : {}),
    };
  });
  const profiles = (client: number, input: M.Request<"Profiles">) =>
    db.read(
      Effect.gen(function* () {
        const search = searchText(input.search);
        const account = input.accountId ?? null;
        const renamed = input.renamedFrom ?? null;
        const where = `WHERE a.canonical IS NULL AND (? IS NULL OR c.party_id=?) AND (? IS NULL OR a.id=?)
      AND (? IS NULL OR (${renameTarget})) AND
      (instr(lower(a.handle),?)>0 OR instr(a.site,?)>0 OR instr(lower(a.url),?)>0
       OR EXISTS(SELECT 1 FROM account b WHERE b.canonical=a.id AND (instr(lower(b.handle),?)>0 OR instr(lower(b.url),?)>0)))`;
        const partyId = input.partyId ?? null;
        const args = [partyId, partyId, account, account, renamed, renamed, search, search, search, search, search];
        const total = yield* db.number(
          `SELECT count(*) n FROM account a LEFT JOIN claim c ON c.account_id=a.id ${where}`,
          ...args
        );
        const meta = yield* pageMeta(db, input.partyId);
        return yield* session.page(
          client,
          "profiles",
          input,
          meta,
          total,
          (after, limit) =>
            db
              .rows(
                Account,
                `${accountQuery} ${where} AND (a.handle,a.id)>(?,?) ORDER BY a.handle,a.id LIMIT ?`,
                ...args,
                after?.rank ?? "",
                after?.id ?? "",
                limit
              )
              .pipe(Effect.flatMap(Effect.forEach(profileFor, { concurrency: 1 }))),
          (row) => ({ id: row.accountId ?? "", rank: row.account })
        );
      })
    );
  /** Every account of a party that its updates include. */
  const updateLinks = (partyId: string) =>
    db.rows(UpdateLink, `${updateLinkQuery} AND c.party_id=? ORDER BY a.handle,a.id`, partyId);
  /** Whether a planned account is still the same link and its updates were never stopped since. */
  const canUpdate = ({ accountId, link, partyId }: Pick<UpdateLink, "accountId" | "link" | "partyId">) =>
    db
      .number(
        `SELECT EXISTS(SELECT 1 FROM (${updateLinkQuery} AND c.party_id=? AND a.id=?) WHERE link=?) n`,
        partyId,
        accountId,
        link
      )
      .pipe(Effect.map((n) => n === 1));
  const setAccountUpdates = (input: M.Request<"SetAccountUpdates">) =>
    db.write(
      Effect.gen(function* () {
        const account = yield* load(input.accountId);
        if (account.canonical !== null || account.owner !== input.partyId) return yield* fail("changed");
        // Nothing updates a former account, and its choice has to survive until it is restored.
        if (account.standing !== "live") return yield* fail("conflict");
        const stopped = input.stopped ? 1 : 0;
        if (account.stopped === stopped) return { revision: (yield* db.metadata).revision };
        yield* db.exec(
          `INSERT INTO claim_updates(account_id,stopped) VALUES(?,?)
          ON CONFLICT(account_id) DO UPDATE SET stopped=excluded.stopped,version=version+1`,
          account.id,
          stopped
        );
        // Finish exactly this update's readers even when the provider never emits another entry.
        // A separately requested listing and a file already admitted to Downloads have their own lifetime.
        if (input.stopped) {
          const now = yield* Clock.currentTimeMillis;
          yield* db.exec(
            `UPDATE social_run SET status='cancelled',reason='changed',finished=?
            WHERE account_id=? AND status IN ('queued','running') AND request_id IN (
              SELECT request_id FROM party_update_reader WHERE account_id=?
            )`,
            now,
            account.id,
            account.id
          );
        }
        return yield* db.advance();
      })
    );
  const resolve = Effect.fnUntraced(function* (
    inputs: readonly string[] | NonNullable<M.AccountDraft["footprints"]>,
    draft?: boolean
  ) {
    let seen = HashSet.empty<string>();
    const rows: M.Profile[] = [];
    for (const item of inputs) {
      const standing = typeof item === "string" ? "live" : "historical";
      const url = typeof item === "string" ? item : "";
      const parsed =
        typeof item === "string" ? profileAt(item) : profileForAccount({ site: item.site, account: item.handle });
      if (parsed === null) {
        const invalid = unknownProfile(url, null, standing);
        rows.push(typeof item === "string" ? invalid : { ...invalid, site: item.site, account: item.handle });
        continue;
      }
      const candidates = yield* evidence.accounts(parsed, standing);
      const first = candidates[0];
      const value = first === undefined ? unknownProfile(url, parsed, standing) : yield* profileFor(first);
      const signature = value.accountId ?? `${parsed.site}/${Str.toLowerCase(parsed.account)}`;
      if (candidates.length > 1) rows.push({ ...value, accountId: null, owner: null, state: "ambiguous" });
      else if (draft === true && HashSet.has(seen, signature)) rows.push({ ...value, state: "duplicate" });
      else rows.push(value);
      seen = HashSet.add(seen, signature);
    }
    return rows;
  });
  // A saved queue can outlive a claim. Standalone URLs may also be new to this library.
  const canMap = Effect.fnUntraced(function* (
    partyId: string | null,
    url: string,
    claim?: { readonly id: string; readonly version: number; readonly link: string }
  ) {
    const profile = parsePartyProfile(url);
    if (profile === null) return partyId === null;
    if (profile.site === "github" || profile.site === "discord") return false;
    if (claim !== undefined) {
      const current = yield* db.first(Account, `${accountQuery} WHERE a.id=?`, claim.id);
      if (
        partyId === null ||
        current === undefined ||
        current.version !== claim.version ||
        !(yield* canUpdate({ partyId, accountId: claim.id, link: claim.link })) ||
        current.owner !== partyId ||
        current.canonical !== null ||
        current.standing !== "live" ||
        current.site !== profile.site ||
        current.handle !== profile.account
      )
        return false;
    }
    return (
      (yield* db.number(
        `SELECT (EXISTS(SELECT 1 FROM account a LEFT JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
        WHERE a.site=? AND a.handle=? AND a.standing='live' AND (? IS NULL OR c.party_id=?))
        OR (? IS NULL AND NOT EXISTS(SELECT 1 FROM account WHERE site=? AND handle=?))) n`,
        profile.site,
        profile.account,
        partyId,
        partyId,
        partyId,
        profile.site,
        profile.account
      )) === 1
    );
  });
  const correction = (input: M.AccountDraft) =>
    db.one(
      CorrectionRow,
      `
    SELECT id,party_id,action,source_id,target_id,old_owner,new_owner,source_version,target_version
    FROM correction WHERE id=? AND party_id=?`,
      input.undoId ?? "",
      input.partyId
    );
  const checkStanding = Effect.fnUntraced(function* (source: Account, next: Account["standing"]) {
    if (source.standing === next) return yield* fail("conflict");
    // An account that no party holds and that has no files does not keep its name.
    if (
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM (${namesakes}) t WHERE EXISTS(SELECT 1 FROM claim WHERE account_id=t.id)
          OR EXISTS(SELECT 1 FROM observation WHERE account_id=t.id)
          OR EXISTS(SELECT 1 FROM observation WHERE observed_id=t.id)) n`,
        source.id,
        source.id,
        next
      )) !== 0
    )
      return yield* fail("nameInUse");
  });
  const validateUndo = Effect.fnUntraced(function* (input: M.AccountDraft) {
    const change = yield* correction(input);
    const source = yield* load(change.source_id);
    const target = change.target_id === null ? null : yield* load(change.target_id);
    if (source.version !== change.source_version || (target !== null && target.version !== change.target_version))
      return yield* fail("conflict");
    const conflicts = yield* db.number(
      `SELECT count(*) n FROM correction_member m JOIN observation s ON m.observation_id=s.id
      WHERE m.correction_id=? AND (s.version<>m.version OR s.account_id<>?)`,
      change.id,
      change.target_id
    );
    // An account that gave its name back must still be as that change left it.
    const renamed = yield* db.number(
      `SELECT count(*) n FROM correction_name n JOIN account a ON a.id=n.account_id
      WHERE n.correction_id=? AND a.version<>n.version`,
      change.id
    );
    if (conflicts + renamed > 0) return yield* fail("conflict");
    if (change.action === "retire" || change.action === "restore")
      yield* checkStanding(source, change.action === "retire" ? "live" : "historical");
    // All footprints admitted together share a revision and undo atomically.
    const linked =
      change.action === "link"
        ? yield* db.rows(
            Account,
            `${accountQuery} JOIN correction h ON h.source_id=a.id
       WHERE h.revision=(SELECT revision FROM correction WHERE id=?) AND h.action='link'
         AND h.party_id=? AND h.source_version=a.version`,
            change.id,
            input.partyId
          )
        : [];
    if (
      change.action === "link" &&
      linked.length !==
        (yield* db.number(
          "SELECT count(*) n FROM correction WHERE revision=(SELECT revision FROM correction WHERE id=?) AND action='link' AND party_id=?",
          change.id,
          input.partyId
        ))
    )
      return yield* fail("conflict");
    return { source, target, change, linked };
  });
  const impact = Effect.fnUntraced(function* (input: M.AccountDraft) {
    yield* requireParty(input.partyId);
    let rows: M.Profile[] = [];
    let changes = 0;
    let uncertain = 0;
    let receiving = input.action === "transfer" || input.action === "link" ? input.partyId : null;
    let departing = input.action === "transfer" || input.action === "unlink" ? input.accountId : undefined;
    if (
      input.footprints !== undefined &&
      (input.action !== "link" || input.urls !== undefined || input.accountId !== undefined)
    )
      return yield* fail("invalid");
    if (input.action === "link") {
      if (input.accountId !== undefined) {
        if (input.urls !== undefined) return yield* fail("invalid");
        const selected = yield* load(input.accountId);
        if (selected.canonical !== null) return yield* fail("conflict");
        const profile = yield* profileFor(selected);
        rows.push(profile);
      } else {
        const items = input.footprints ?? input.urls;
        if (items === undefined || items.length === 0 || items.length > 100) return yield* fail("invalid");
        rows = yield* resolve(items, true);
      }
      for (const [index, row] of rows.entries()) {
        if (row.standing === "historical" && row.owner?.id === input.partyId && row.state === "claimed")
          rows[index] = { ...row, state: "duplicate" };
        if (row.state === "unclaimed") {
          if (
            row.standing === "historical" &&
            (yield* db.number(
              `SELECT EXISTS(SELECT 1 FROM account a JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
              WHERE a.site=? AND a.handle=? AND a.standing='live' AND c.party_id=?) n`,
              row.site,
              row.account,
              input.partyId
            )) !== 0
          )
            return yield* fail("nameInUse");
          changes++;
          if (row.accountId !== null) {
            uncertain += yield* db.number(
              `SELECT count(*) n FROM observation s JOIN occurrence o ON o.id=s.occurrence_id
              JOIN content i ON i.id=o.item_id WHERE s.account_id=? AND o.available=1 AND ${visible} AND s.state='uncertain'`,
              row.accountId
            );
            if ((yield* evidence.hasIgnores) === 0)
              uncertain += yield* db.number(
                "SELECT count(*) n FROM discovery WHERE account_id=? AND uncertain=1",
                row.accountId
              );
          }
        }
      }
      if (
        A.some(
          rows,
          (row) =>
            row.state === "ambiguous" ||
            row.state === "invalid" ||
            (row.state === "claimed" && row.owner?.id !== input.partyId)
        )
      )
        changes = 0;
    } else if (input.action === "undo") {
      const { source, target, change, linked } = yield* validateUndo(input);
      if (change.action === "transfer" || change.action === "unlink") {
        receiving = change.old_owner;
        if (change.action === "transfer") departing = source.id;
      }
      if (change.action === "link") {
        rows = yield* Effect.forEach(linked, profileFor, { concurrency: 1 });
      } else {
        const from = yield* profileFor(source);
        rows.push(from);
      }
      if (target !== null) {
        const to = yield* profileFor(target);
        rows.push(to);
      }
      changes = linked.length || 1;
    } else {
      const source = yield* load(input.accountId ?? "");
      if (source.canonical !== null || source.owner === null) return yield* fail("conflict");
      if (input.action === "transfer" ? source.owner === input.partyId : source.owner !== input.partyId)
        return yield* fail("conflict");
      const from = yield* profileFor(source);
      rows.push(from);
      if (input.action === "retire" || input.action === "restore") {
        yield* checkStanding(source, input.action === "retire" ? "historical" : "live");
      } else if (source.standing === "historical" && input.action !== "unlink") return yield* fail("conflict");
      else if (input.action === "join") {
        const target = yield* load(input.targetId ?? "");
        if (
          target.standing !== "live" ||
          target.id === source.id ||
          target.site !== source.site ||
          target.canonical !== null ||
          target.owner !== input.partyId
        )
          return yield* fail("conflict");
        if ((yield* db.number("SELECT count(*) n FROM account WHERE canonical=?", source.id)) > 0)
          return yield* fail("conflict");
        {
          const to = yield* profileFor(target);
          rows.push(to);
        }
      } else if (input.action === "split") {
        const ids = input.observationIds ?? [];
        if (ids.length === 0) return yield* fail("invalid");
        const count = yield* db.number(
          `SELECT count(*) n FROM observation WHERE account_id=? AND id IN (${placeholders(ids)})`,
          source.id,
          ...ids
        );
        if (count !== ids.length) return yield* fail("conflict");
      }
      changes = 1;
    }
    const affected: string[] = [];
    for (const row of rows)
      if (row.accountId !== null && row.state !== "duplicate" && (input.action !== "link" || row.state === "unclaimed"))
        affected.push(row.accountId);
    // Two profiles can name one merged account, and accounts that were split can share a post.
    const posts = yield* db.number(
      `SELECT count(DISTINCT mapped_id) n FROM post_account WHERE account_id IN (${placeholders(affected)})`,
      ...affected
    );
    const selection = input.observationIds ?? [];
    const size = affected.length === 0 ? 0 : affected.length === 1 ? (rows[0]?.files ?? 0) : undefined;
    const incoming = receiving !== null && affected.length > 0 ? yield* additions(affected, receiving) : undefined;
    const outgoing = departing === undefined ? undefined : yield* departures(departing);
    const files =
      input.action === "split"
        ? yield* db.number(`${byAccount} AND s.id IN (${placeholders(selection)})`, input.accountId, ...selection)
        : (incoming?.files ??
          size ??
          (yield* db.number(`${affectedItems(affected)} SELECT count(*) n FROM affected`, ...affected)));
    const retainedByAccount = outgoing?.retainedByAccount ?? 0;
    const retainedByAppearance = outgoing?.retainedByAppearance ?? 0;
    const lost = (outgoing?.leaving ?? 0) - retainedByAccount - retainedByAppearance;
    return {
      rows,
      files,
      posts,
      changes,
      uncertain,
      gained: incoming?.gained ?? 0,
      existing: incoming?.existing ?? 0,
      lost,
      retainedByAccount,
      retainedByAppearance,
    };
  });
  const prepare = (input: M.AccountDraft) =>
    db.read(
      Effect.gen(function* () {
        const whole = yield* impact(input);
        const draft = linkable(input, whole.rows);
        const summary: M.AccountPreview = {
          ...(draft === input ? whole : { ...(yield* impact(draft)), rows: whole.rows }),
          revision: (yield* db.metadata).revision,
          token: null,
        };
        return summary;
      })
    );
  const preview = Effect.fnUntraced(function* (
    client: number,
    input: M.AccountDraft,
    calculate: typeof prepare = prepare
  ) {
    // Unlinked discoveries are local to the admitting connection. All durable
    // correction previews can use a separate reader without copying file lists.
    const summary = yield* (input.action === "link" ? prepare : calculate)(input);
    const { revision } = summary;
    if ((yield* db.metadata).revision !== revision) return yield* fail("stalePreview");
    const token =
      summary.changes === 0
        ? null
        : yield* session.preview(client, revision, { kind: "accounts", draft: linkable(input, summary.rows) });
    return { ...summary, token };
  });
  const endCollection = Effect.fnUntraced(function* (accountId: string) {
    // A consent to fetch one linked profile cannot transfer to a different owner.
    const time = yield* Clock.currentTimeMillis;
    yield* db.exec(
      "UPDATE social_run SET status='cancelled',reason='changed',finished=? WHERE account_id=? AND status IN ('queued','running')",
      time,
      accountId
    );
  });
  const claim = Effect.fnUntraced(function* (id: string, partyId: string | null) {
    yield* endCollection(id);
    // Undo Split changes the source version but leaves its claim intact.
    // Deleting that claim would withdraw a still valid review decision.
    yield* db.exec("DELETE FROM claim WHERE account_id=? AND party_id IS NOT ?", id, partyId);
    if (partyId !== null)
      yield* db.exec(
        "INSERT INTO claim(account_id,party_id) VALUES(?,?) ON CONFLICT(account_id) DO NOTHING",
        id,
        partyId
      );
    yield* db.exec("UPDATE account SET version=version+1 WHERE id=?", id);
  });
  const setStanding = Effect.fnUntraced(function* (id: string, standing: Account["standing"]) {
    yield* endCollection(id);
    yield* db.exec("UPDATE account SET standing=?,version=version+1 WHERE id=? OR canonical=?", standing, id, id);
    yield* db.exec(
      `INSERT OR IGNORE INTO dirty_map SELECT m.id FROM account a
      JOIN account b ON b.site=a.site AND b.handle=a.handle JOIN mapped_post m ON m.observed_id=b.id
      WHERE a.id=? OR a.canonical=?`,
      id,
      id
    );
  });
  // One live account has a name. An unused one gives it back, together with the posts that were found under it.
  // The correction notes both, so that its undo can return them.
  const takeName = Effect.fnUntraced(function* (id: string, correctionId: string) {
    for (const other of yield* db.rows(TextId, namesakes, id, id, "live")) {
      if (other.id === id) continue;
      yield* db.exec(
        `INSERT INTO correction_post(correction_id,mapped_id,before_id)
        SELECT ?,m.id,m.observed_id FROM mapped_post m WHERE m.observed_id=? AND NOT EXISTS(
          SELECT 1 FROM mapped_post own WHERE own.observed_id=? AND own.listing=m.listing AND own.post=m.post)`,
        correctionId,
        other.id,
        id
      );
      yield* db.exec(
        `UPDATE mapped_post SET observed_id=? WHERE observed_id=?
        AND id IN (SELECT mapped_id FROM correction_post WHERE correction_id=?)`,
        id,
        other.id,
        correctionId
      );
      yield* db.exec(
        "UPDATE account SET standing='historical',version=version+1 WHERE id=? OR canonical=?",
        other.id,
        other.id
      );
      yield* db.exec(
        "INSERT INTO correction_name(correction_id,account_id,version) SELECT ?,id,version FROM account WHERE id=?",
        correctionId,
        other.id
      );
    }
  });
  // The account has the version from before, so an earlier change of it can be undone too. A post that got
  // files in the meantime stays with them. Without them it would count as missing.
  const returnName = Effect.fnUntraced(function* (correctionId: string) {
    yield* db.exec(
      `UPDATE OR IGNORE mapped_post SET observed_id=c.before_id FROM correction_post c
      WHERE c.correction_id=? AND c.mapped_id=mapped_post.id AND NOT EXISTS(SELECT 1 FROM observation s
        WHERE s.observed_id=mapped_post.observed_id AND s.listing=mapped_post.listing AND s.post=mapped_post.post)`,
      correctionId
    );
    yield* db.exec(
      `UPDATE account SET standing='live',version=version-1
      WHERE coalesce(canonical,id) IN (SELECT account_id FROM correction_name WHERE correction_id=?)`,
      correctionId
    );
  });
  const reverse = Effect.fnUntraced(function* (input: M.AccountDraft) {
    const { source, target, change, linked } = yield* validateUndo(input);
    if (change.action === "link") {
      for (const account of linked) yield* claim(account.id, null);
      yield* db.exec(
        "DELETE FROM correction WHERE revision=(SELECT revision FROM correction WHERE id=?) AND action='link' AND party_id=?",
        change.id,
        input.partyId
      );
      return;
    }
    if (target !== null) {
      yield* db.exec(
        `UPDATE observation SET account_id=m.before_id,version=observation.version+1
        FROM correction_member m WHERE m.correction_id=? AND m.observation_id=observation.id`,
        change.id
      );
      if (change.action === "split") {
        if (
          (yield* db.number(
            "SELECT count(*) n FROM observation WHERE account_id=? OR observed_id=?",
            target.id,
            target.id
          )) > 0
        )
          return yield* fail("conflict");
        yield* claim(target.id, null);
      } else {
        yield* db.exec(
          `UPDATE observation SET account_id=?,version=version+1
          WHERE observed_id=? AND account_id=? AND version=1`,
          source.id,
          source.id,
          target.id
        );
        yield* db.exec("UPDATE account SET canonical=NULL WHERE id=?", source.id);
        yield* db.exec("UPDATE account SET version=version+1 WHERE id=?", target.id);
      }
    }
    if (change.action === "retire") {
      yield* takeName(source.id, change.id);
      yield* setStanding(source.id, "live");
    } else if (change.action === "restore") {
      yield* returnName(change.id);
      yield* setStanding(source.id, "historical");
    } else yield* claim(source.id, change.old_owner);
    // A claim that came back is stopped again. One that was there all along keeps its present choice.
    yield* db.exec(
      `INSERT OR IGNORE INTO claim_updates(account_id,stopped) SELECT c.account_id,1 FROM claim c
      WHERE c.account_id=? AND EXISTS(SELECT 1 FROM correction_stopped WHERE correction_id=?)`,
      source.id,
      change.id
    );
    yield* db.exec("DELETE FROM correction WHERE id=?", change.id);
    if (change.action === "split" && target !== null) yield* db.exec("DELETE FROM account WHERE id=?", target.id);
  });
  const change = Effect.fnUntraced(function* (input: M.AccountDraft, rows: ReadonlyArray<M.Profile>) {
    // Preserve the exact canonical claims in preview order for review receipts.
    const linked: string[] = [];
    if (input.action === "link") {
      for (const row of rows) {
        if (row.state !== "unclaimed") continue;
        if (row.standing === "historical") {
          const { account, ambiguous } = yield* evidence.ensure(row, "historical");
          if (ambiguous || account.owner !== null || account.canonical !== null) return yield* fail("conflict");
          yield* claim(account.id, input.partyId);
          linked.push(account.id);
          yield* db.exec(
            `INSERT INTO correction(id,party_id,action,source_id,new_owner,source_version,revision)
            SELECT ?,?,'link',a.id,?,a.version,l.revision+1 FROM account a CROSS JOIN library l WHERE a.id=?`,
            key(),
            input.partyId,
            input.partyId,
            account.id
          );
          continue;
        }
        if (input.accountId !== undefined) {
          yield* claim(input.accountId, input.partyId);
          linked.push(input.accountId);
          continue;
        }
        const parsed = parsePartyProfile(row.url);
        if (parsed === null) return yield* fail("invalid");
        const { account, ambiguous } = yield* evidence.ensure(parsed);
        if (ambiguous || account.owner !== null) return yield* fail("conflict");
        const accountId = account.canonical ?? account.id;
        yield* claim(accountId, input.partyId);
        linked.push(accountId);
      }
      return linked;
    }
    if (input.action === "undo") {
      yield* reverse(input);
      return linked;
    }
    const source = yield* load(input.accountId ?? "");
    const id = key();
    let targetId: string | null = null;
    if (input.action === "retire" || input.action === "restore") {
      yield* setStanding(source.id, input.action === "retire" ? "historical" : "live");
    } else if (input.action === "split") {
      yield* discovery.beforeSplit(source.id);
      yield* endCollection(source.id);
      targetId = key();
      yield* db.exec(
        "INSERT INTO account(id,site,handle,url) VALUES(?,?,?,?)",
        targetId,
        source.site,
        source.handle,
        source.url
      );
      yield* claim(targetId, input.partyId);
      // Both halves have the address that was stopped.
      if (source.stopped === 1) yield* db.exec("INSERT INTO claim_updates(account_id,stopped) VALUES(?,1)", targetId);
      yield* db.exec("UPDATE account SET version=version+1 WHERE id=?", source.id);
    } else if (input.action === "join") {
      targetId = input.targetId ?? "";
      yield* claim(source.id, null);
      yield* db.exec("UPDATE account SET canonical=? WHERE id=?", targetId, source.id);
      yield* db.exec("UPDATE account SET version=version+1 WHERE id=?", targetId);
    } else yield* claim(source.id, input.action === "unlink" ? null : input.partyId);
    yield* db.exec(
      `INSERT INTO correction(id,party_id,action,source_id,target_id,old_owner,new_owner,source_version,target_version,revision)
      SELECT ?,?,?,?,?,?,?,(SELECT version FROM account WHERE id=?),(SELECT version FROM account WHERE id=?),revision+1 FROM library`,
      id,
      input.partyId,
      input.action,
      source.id,
      targetId,
      source.owner,
      input.action === "unlink" ? null : input.partyId,
      source.id,
      targetId
    );
    if (source.stopped === 1 && ["unlink", "transfer", "join"].includes(input.action))
      yield* db.exec("INSERT INTO correction_stopped(correction_id) VALUES(?)", id);
    if (input.action === "restore") yield* takeName(source.id, id);
    if (targetId !== null) {
      const ids = input.action === "split" ? (input.observationIds ?? []) : [];
      const where = ids.length > 0 ? ` AND id IN (${placeholders(ids)})` : "";
      yield* db.exec(
        `INSERT INTO correction_member(correction_id,observation_id,before_id,version)
        SELECT ?,id,account_id,version+1 FROM observation WHERE account_id=?${where}`,
        id,
        source.id,
        ...ids
      );
      yield* db.exec(
        `UPDATE observation SET account_id=?,version=version+1 WHERE id IN
        (SELECT observation_id FROM correction_member WHERE correction_id=?)`,
        targetId,
        id
      );
    }
    return linked;
  });
  const discovery = makeDiscovery({ db, session, requireParty, resolve, profileFor, impact });
  const commit = (input: M.AccountDraft, revision: number, review?: ReviewCommit) =>
    db.write(
      Effect.gen(function* () {
        if (review !== undefined) {
          const prior = yield* discovery.receipt(review.client, review.token);
          if (prior !== undefined) return prior;
        }
        if ((yield* db.metadata).revision !== revision) return yield* fail("stalePreview");
        const draft = review === undefined ? input : yield* discovery.before(input.partyId, review);
        const summary = yield* impact(draft);
        if (summary.changes === 0 || (review !== undefined && summary.changes !== review.selection.length))
          return yield* fail("stalePreview");
        const linked = yield* change(draft, summary.rows);
        const result = yield* db.advance();
        if (review !== undefined) yield* discovery.after(draft, review, result.revision, linked);
        if (["join", "split", "retire", "restore", "undo"].includes(draft.action)) yield* discovery.reconcile();
        return result;
      })
    );
  const apply = Effect.fnUntraced(function* (client: number, token: string, save: typeof commit = commit) {
    const prior = yield* discovery.receipt(client, token);
    if (prior !== undefined) return prior;
    const meta = yield* db.metadata;
    const entry = yield* session.selection(client, token, "accounts", meta.revision);
    if (entry.result !== undefined) return entry.result;
    if (entry.change.kind !== "accounts") return yield* fail("invalid");
    const result = yield* save(entry.change.draft, entry.revision, entry.change.review);
    entry.result = result;
    return result;
  });
  return {
    discovery,
    get,
    requireParty,
    create,
    rename,
    find,
    profiles,
    updateLinks,
    canUpdate,
    setAccountUpdates,
    resolve,
    canMap,
    prepare,
    preview,
    commit,
    apply,
  };
};
/**
 * Directory reads, link previews, commits and undo for a single store.
 *
 * @category models
 * @since 0.0.0
 */
export type Directory = ReturnType<typeof makeDirectory>;
