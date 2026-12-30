import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as H from "effect/HashSet";
import * as MutableHashSet from "effect/MutableHashSet";
import * as N from "effect/Number";
import * as Order from "effect/Order";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as M from "../../../shared/Parties.model.js";
import { pageMeta, showTile, visible, waitingMatch } from "./PartyEvidence.js";
import { healthSelection, postEvidence } from "./PartyHealth.js";
import { encodePartyJson, fail } from "./PartyStore.js";
import type { Directory } from "./PartyDirectory.js";
import type { Evidence } from "./PartyEvidence.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

const TileRow = S.Struct({
  ...M.Tile.fields,
  partialPost: M.Tile.fields.partialPost.pipe(S.fromJsonString, S.NullOr),
  verified: S.BooleanFromBit,
  excluded: S.BooleanFromBit,
  reference: S.BooleanFromBit,
  cover: S.BooleanFromBit,
  linked: S.BooleanFromBit,
  direct: S.BooleanFromBit,
  sources: M.Origin.pipe(S.Array, S.fromJsonString),
});
const listedTile = ({ partialPost, ...tile }: typeof TileRow.Type): M.Tile =>
  partialPost === null ? tile : { ...tile, partialPost };
// CROSS JOIN keeps SQLite's direct attribution lookup on this item's files.
// Starting from the Party's claims can read the whole account for each tile.
const tileFields = `g.item_id id, i.version,i.kind,g.saved savedAt,g.verified,g.verdict,g.excluded,
  coalesce((SELECT path FROM occurrence WHERE item_id=i.id AND available=1 ORDER BY saved DESC,id LIMIT 1),
    (SELECT path FROM occurrence WHERE item_id=i.id AND available=0 ORDER BY saved DESC,id LIMIT 1)) path,
  EXISTS(SELECT 1 FROM reference WHERE party_id=g.party_id AND item_id=i.id) reference,
  EXISTS(SELECT 1 FROM reference WHERE party_id=g.party_id AND item_id=i.id AND cover=1) cover,
  EXISTS(SELECT 1 FROM party_item WHERE party_id=g.party_id AND item_id=i.id) linked,
  EXISTS(SELECT 1 FROM party_item WHERE party_id=g.party_id AND item_id=i.id)
    OR EXISTS(SELECT 1 FROM occurrence o CROSS JOIN observation s ON s.occurrence_id=o.id
      CROSS JOIN claim c ON c.account_id=s.account_id
      WHERE o.item_id=i.id AND c.party_id=g.party_id AND s.state IN ('supported','attached')) direct,
  (SELECT count(*) FROM occurrence WHERE item_id=i.id AND available=1) copies,
  (SELECT json_object('id',m.id,'saved',p.saved,'expected',m.expected)
    FROM occurrence o CROSS JOIN observation s ON s.occurrence_id=o.id
    CROSS JOIN claim c ON c.account_id=s.account_id AND c.party_id=g.party_id
    CROSS JOIN mapped_post m ON m.observed_id=s.observed_id AND m.listing=s.listing AND m.post=s.post
    CROSS JOIN post_page p ON p.party_id=g.party_id AND p.account_id='' AND p.mapped_id=m.id
    WHERE o.item_id=i.id AND o.current=1 AND o.available=1 AND s.state IN ('supported','attached')
      AND p.coverage='partial' AND m.expected>p.saved AND p.saved>0
    ORDER BY m.id LIMIT 1) partialPost,
  (SELECT count(*) FROM occurrence o JOIN observation s ON s.occurrence_id=o.id
   WHERE o.item_id=i.id AND s.state IN ('supported','attached')) sourceCount,
  (SELECT json_group_array(json_object('site',site,'account',handle,'listing',listing))
    FROM (SELECT DISTINCT a.site,a.handle,s.listing FROM occurrence o
      JOIN observation s ON s.occurrence_id=o.id JOIN account a ON a.id=s.observed_id
      WHERE o.item_id=i.id AND s.state IN ('supported','attached') LIMIT 3)) sources`;
const tileFrom = "FROM gallery g JOIN content i ON i.id=g.item_id";
const sourceFields =
  "s.id,a.site,a.handle account,s.listing,s.post,s.reason,o.path,s.version,s.state,s.account_id accountId";
const sourceFrom = `FROM observation s JOIN account a ON a.id=s.observed_id
  JOIN occurrence o ON o.id=s.occurrence_id JOIN content i ON i.id=o.item_id`;
/**
 * The matches of waiting files with the doubt and the question of each. The one parameter is the party. A file with
 * matches in several questions stays in the first, a reused handle before a choice of posts before an account, and
 * meets the next question only when the answer leaves it waiting.
 */
const questionRows = `WITH waiting AS (
    SELECT s.id,s.version,s.listing,s.post,s.reason,s.state,s.account_id,s.observed_id,a.site,a.handle,r.handle owner,
      o.item_id,o.path,o.saved,i.kind,
      CASE WHEN instr(s.reason,':')>0 THEN substr(s.reason,1,instr(s.reason,':')-1) ELSE s.reason END evidence,
      (SELECT count(DISTINCT coalesce(t.canonical,t.id)) FROM account t WHERE t.site=a.site AND t.handle=a.handle)>1 reused
    ${sourceFrom} JOIN account r ON r.id=s.account_id JOIN claim c ON c.account_id=s.account_id
    WHERE c.party_id=? AND ${waitingMatch}
  ), doubt AS (
    SELECT waiting.*,CASE WHEN reused THEN 'reused-handle'
      WHEN evidence IN ('ambiguous-native-id','browser-media-id','instagram-media-id')
        AND min(post) OVER file<>max(post) OVER file THEN 'post' ELSE 'account' END cause
    FROM waiting WINDOW file AS (PARTITION BY item_id,observed_id,account_id,evidence)
  ), keyed AS (
    SELECT doubt.*,CASE cause WHEN 'reused-handle' THEN 0 WHEN 'post' THEN 1 ELSE 2 END rank,
      json_array(cause,observed_id,account_id,CASE cause WHEN 'account' THEN listing ELSE '' END,evidence) question
    FROM doubt
  ), matches AS (
    SELECT * FROM (SELECT keyed.*,first_value(question) OVER (PARTITION BY item_id ORDER BY rank,question) asked FROM keyed)
    WHERE question=asked
  )`;
const QuestionMatch = S.Struct({
  id: S.String,
  version: S.Int,
  itemId: S.String,
  question: S.String,
  cause: M.SourceCause,
  site: S.String,
  account: S.String,
  owner: S.String,
  listing: S.String,
  evidence: S.String,
  post: S.String,
  path: S.String,
  kind: M.Tile.fields.kind,
});
const questionMatches = `${questionRows} SELECT id,version,item_id itemId,question,cause,site,handle account,owner,listing,
  evidence,post,path,kind FROM matches`;
/** Any added, removed or changed match gives another version. The rows must be in a fixed order. */
const questionVersion = (rows: ReadonlyArray<typeof QuestionMatch.Type>) =>
  `${rows.length}-${N.sumAll(A.map(rows, (row) => row.version))}-${Hash.string(
    A.join(
      A.map(rows, (row) => `${row.id}:${row.version}`),
      " "
    )
  )}`;
const detailParties = `WITH affected(id) AS (
    SELECT c.party_id FROM occurrence o JOIN observation s ON s.occurrence_id=o.id
      JOIN claim c ON c.account_id=s.account_id WHERE o.item_id=?
    UNION SELECT party_id FROM answer_version WHERE item_id=?
    UNION SELECT party_id FROM reference WHERE item_id=?
    UNION SELECT party_id FROM exclusion WHERE item_id=?
    UNION SELECT party_id FROM party_item WHERE item_id=?
  )`;
const PartyDetail = S.Struct({
  ...M.PartyLabel.fields,
  verdict: M.Tile.fields.verdict,
  version: S.Int,
  reference: S.BooleanFromBit,
  cover: S.BooleanFromBit,
  excluded: S.BooleanFromBit,
});
const CopyRow = S.Struct({ id: S.String, path: S.String, available: S.BooleanFromBit });
const PostRow = S.Struct({
  ...M.Post.fields,
  link: S.Struct({ url: S.NullOr(S.String), author: S.NullOr(S.String) }).pipe(S.fromJsonString, S.NullOr),
  repair: S.NullOr(M.Post.fields.repair.schema),
});
const PostAccount = S.Struct({ id: S.String, files: S.Int, posts: S.Int });
const mappedFiles = `SELECT 1 FROM observation b JOIN occurrence o ON o.id=b.occurrence_id AND o.current=1
  JOIN claim c ON c.account_id=b.account_id AND c.party_id=p.party_id
  LEFT JOIN health_probe h ON h.occurrence_id=o.id
  WHERE b.observed_id=m.observed_id AND b.listing=m.listing AND b.post=m.post AND p.account_id IN ('',b.account_id)
    AND b.state IN ('supported','attached') AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=o.item_id)`;
type Doubt = Effect.Success<Evidence["doubt"]>;
const effectiveCoverage = (doubt: Doubt) =>
  `CASE WHEN p.coverage='missing' AND ${postEvidence(doubt).unsure} THEN 'unknown' ELSE p.coverage END`;
const statusFilter = (doubt: Doubt, status: M.PostStatus) => {
  const coverage = effectiveCoverage(doubt);
  if (status === "unverified") return `${coverage}='unknown' AND p.saved=0`;
  return status === "uncounted" ? `${coverage}='unknown' AND p.saved>0` : `${coverage}='${status}'`;
};
const DetailRow = S.Struct({
  ...PostRow.fields,
  checked: S.BooleanFromBit,
  recorded: S.BooleanFromBit,
  waiting: S.Int,
});
const FileRow = S.Struct({
  ...M.PostFile.fields,
  excluded: S.BooleanFromBit,
  total: S.Int,
});
const withRepair = ({ repair, link, ...post }: typeof PostRow.Type): M.Post => ({
  ...post,
  ...(link === null ? {} : { link }),
  ...(repair === null ? {} : { repair }),
});
/** The files that one post lists. A post seldom has more, and the answer says how many there are. */
const postFiles = 200;
const keptCopy = "EXISTS(SELECT 1 FROM occurrence v WHERE v.item_id=o.item_id AND v.available=1)";
// Only "repeat" can restart a recorded download (see missingTasks). The planner refuses a post with a file it
// cannot read and a post that a copy elsewhere completes, so those two give their reason instead. A former account is
// no longer collected, so its posts have no repair.
const mappedPosts = (
  doubt: Doubt,
  table: "post_page" | "mapped_page" = "mapped_page"
) => `SELECT m.id,a.standing,a.site,a.handle account,m.listing,m.post,m.url,a.url profileUrl,m.author,m.expected,
  (SELECT json_object('url',url,'author',author) FROM mapped_link WHERE mapped_id=m.id) link,
  p.saved,${effectiveCoverage(doubt)} coverage,
  CASE WHEN a.standing='historical' OR p.coverage NOT IN ('partial','unavailable') THEN NULL
    WHEN EXISTS(${mappedFiles} AND h.state IS NOT NULL) THEN 'unreadable'
    WHEN EXISTS(${mappedFiles} AND o.available=0 AND b.task_id<>'' AND b.task_id NOT LIKE 'publisher:%'
      AND NOT ${keptCopy}) THEN 'repeat'
    WHEN EXISTS(${mappedFiles} AND o.available=0 AND NOT ${keptCopy}) THEN 'missing'
    WHEN p.saved+(SELECT count(*) FROM (${mappedFiles} AND o.available=0 GROUP BY o.item_id))
      >=coalesce(m.expected,1) THEN 'copied'
    WHEN p.coverage='partial' THEN 'partial' ELSE 'new' END repair
  FROM ${table} p CROSS JOIN mapped_post m ON m.id=p.mapped_id CROSS JOIN account a ON a.id=m.observed_id`;
const ItemVersion = S.Struct({
  version: S.Int,
  kind: M.Tile.fields.kind,
  sha: S.NullOr(S.String),
  excluded: S.BooleanFromBit,
});
const ascending = (row: { readonly id: string }) => ({ id: row.id, rank: 0 });

/**
 * Read paged membership, mapped coverage and source evidence. Previewing a global forget requires a verified identity.
 *
 * **Example** (Show the first page of confirmed appearances)
 *
 * ```ts
 * import { makeLibrary } from "./PartyLibrary.js"
 * export const confirmed = (ports: Parameters<typeof makeLibrary>[0]) =>
 *   makeLibrary(ports).gallery(1, { partyId: "band", confirmed: true }, "library")
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeLibrary = ({
  db,
  session,
  directory,
  evidence,
}: {
  readonly db: Store;
  readonly evidence: Pick<Evidence, "doubt">;
  readonly session: Session;
  readonly directory: Directory;
}) => {
  const eligible = Effect.fnUntraced(function* (
    input: { readonly partyId: string; readonly itemId: string; readonly version?: number },
    allowExcluded = false
  ) {
    const item = yield* db.one(
      ItemVersion,
      `SELECT i.version,i.kind,i.sha,g.excluded ${tileFrom}
      WHERE g.party_id=? AND g.item_id=? AND ${showTile}`,
      input.partyId,
      input.itemId
    );
    if (item.excluded && allowExcluded !== true) return yield* fail("missing");
    if (input.version !== undefined && item.version !== input.version) return yield* fail("changed");
    return item;
  });
  const tile = (partyId: string, itemId: string) =>
    db
      .one(
        TileRow,
        `SELECT ${tileFields} ${tileFrom}
    WHERE g.party_id=? AND g.item_id=? AND g.excluded=0 AND ${showTile}`,
        partyId,
        itemId
      )
      .pipe(Effect.map(listedTile));
  const forgettable = Effect.fnUntraced(function* (input: M.Request<"PreviewForget">) {
    const row = yield* db.one(
      ItemVersion,
      `SELECT i.version,i.kind,i.sha,g.excluded ${tileFrom}
        WHERE g.party_id=? AND g.item_id=? AND ${showTile}
      UNION ALL SELECT i.version,i.kind,i.sha,g.excluded FROM unavailable_item g JOIN content i ON i.id=g.item_id
        WHERE g.party_id=? AND g.item_id=? AND ${showTile}`,
      input.partyId,
      input.itemId,
      input.partyId,
      input.itemId
    );
    if (row.version !== input.version) return yield* fail("changed");
    if (row.sha === null) return yield* fail("pending");
    return row.sha;
  });
  const gallery = (
    client: number,
    input: M.LibraryQuery,
    view: "library" | "appearances" | "exclusions" | "unavailable"
  ) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const where = ["g.party_id=?", showTile, "g.excluded=?"];
        const args: Array<string | number> = [input.partyId, view === "exclusions" ? 1 : 0];
        if (view === "appearances") where.push("g.kind<>'audio'");
        if (input.kind !== undefined) {
          where.push("g.kind=?");
          args.push(input.kind);
        }
        if (input.confirmed === true) where.push("g.verdict='appears'");
        if (input.hideAbsent === true) where.push("g.verdict<>'absent'");
        const search = Str.trim(input.search ?? "");
        if (search !== "") {
          where.push(`EXISTS(SELECT 1 FROM occurrence so JOIN social_member sm ON sm.occurrence_id=so.id
            JOIN social_post sp ON sp.id=sm.post_id WHERE so.item_id=g.item_id
            AND (instr(lower(sp.caption||' '||sp.hashtags),lower(?))>0
              OR EXISTS(SELECT 1 FROM social_comment sc WHERE sc.post_id=sp.id AND instr(lower(sc.text),lower(?))>0)
              OR EXISTS(SELECT 1 FROM social_tag st JOIN social_actor sa ON sa.id=st.actor_id
                WHERE st.post_id=sp.id AND (st.member_id IS NULL OR st.member_id=sm.id)
                AND st.superseded=0 AND instr(lower('@'||sa.handle),lower(?))>0)))`);
          args.push(search, search, search);
        }
        if (input.verdict !== undefined) {
          where.push("g.verdict=?");
          args.push(input.verdict);
        }
        if (input.references === true)
          where.push("EXISTS(SELECT 1 FROM reference WHERE party_id=g.party_id AND item_id=g.item_id)");
        const table =
          view === "unavailable" ? "unavailable_item" : input.accountId === undefined ? "gallery" : "account_item";
        if (input.accountId !== undefined) {
          where.push("g.account_id=?");
          args.push(input.accountId);
        }
        const conditions = A.join(where, " AND ");
        const total = yield* db.number(`SELECT count(*) n FROM ${table} g WHERE ${conditions}`, ...args);
        const meta = yield* pageMeta(db, input.partyId);
        return yield* session.page(
          client,
          view,
          input,
          meta,
          total,
          (after, limit) =>
            db
              .rows(
                TileRow,
                `SELECT ${tileFields} FROM ${table} g JOIN content i ON i.id=g.item_id WHERE ${conditions} AND (g.saved,g.item_id)<(?,?)
       ORDER BY g.saved DESC,g.item_id DESC LIMIT ?`,
                ...args,
                after?.rank ?? Number.MAX_SAFE_INTEGER,
                after?.id ?? "",
                limit
              )
              .pipe(Effect.map(A.map(listedTile))),
          (row) => ({ id: row.id, rank: row.savedAt })
        );
      })
    );
  const mapped = (client: number, input: M.Request<"Mapped">) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const doubt = yield* evidence.doubt;
        const meta = yield* pageMeta(db, input.partyId);
        const args = [input.partyId, input.accountId ?? ""];
        const conditions = ["p.party_id=? AND p.account_id=?"];
        if (input.missing === true) conditions.push("p.coverage<>'saved'");
        if (input.status !== undefined) conditions.push(statusFilter(doubt, input.status));
        // Explicit records (including a saved plan) keep their exact identifiers.
        // An update can have a receipt on any one of several identical listings.
        const table = input.ids === undefined ? "post_page" : "mapped_page";
        if (input.update !== undefined) {
          const shown = input.ids === undefined ? "coalesce(l.shown_id,r.mapped_id)" : "r.mapped_id";
          conditions.push(`p.mapped_id IN (SELECT ${shown} FROM party_update_post r JOIN party_update u ON u.id=r.update_id
            LEFT JOIN repeated_listing l ON l.mapped_id=r.mapped_id
            WHERE r.update_id=? AND r.result=? AND u.party_id=? AND (?='' OR r.account_id=?))`);
          args.push(
            input.update.updateId,
            input.update.result,
            input.partyId,
            input.accountId ?? "",
            input.accountId ?? ""
          );
        }
        if (input.ids !== undefined) {
          conditions.push("p.mapped_id IN (SELECT value FROM json_each(?))");
          const ids = yield* encodePartyJson(input.ids);
          args.push(ids);
        }
        const where = A.join(conditions, " AND ");
        const from = `${table} p${input.status === undefined ? "" : " CROSS JOIN mapped_post m ON m.id=p.mapped_id"}`;
        const total = yield* db.number(`SELECT count(*) n FROM ${from} WHERE ${where}`, ...args);
        return yield* session.page(
          client,
          "mapped",
          input,
          meta,
          total,
          (after, limit) =>
            db
              .rows(
                PostRow,
                `${mappedPosts(doubt, table)} WHERE ${where} AND p.mapped_id>? ORDER BY p.mapped_id LIMIT ?`,
                ...args,
                after?.id ?? "",
                limit
              )
              .pipe(Effect.map(A.map(withRepair))),
          ascending
        );
      })
    );
  const post = (input: M.Request<"Post">) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const doubt = yield* evidence.doubt;
        const { revision } = yield* db.metadata;
        const { checked, recorded, waiting, ...row } = yield* db.one(
          DetailRow,
          `SELECT d.*,NOT ${postEvidence(doubt).unsure} checked,(SELECT count(DISTINCT o.item_id) ${postEvidence(doubt).waiting}) waiting,
            EXISTS(SELECT 1 FROM observation b WHERE b.observed_id=m.observed_id AND b.listing=m.listing
              AND b.post=m.post AND b.state IN ('supported','attached')) recorded
          FROM (${mappedPosts(doubt)} WHERE p.party_id=? AND p.account_id=? AND p.mapped_id=?) d
          JOIN mapped_post m ON m.id=d.id`,
          input.partyId,
          input.accountId ?? "",
          input.mappedId
        );
        const query = healthSelection({ ...input, doubt });
        // An older version of a file that is here again is not lost, so a row needs the state of its slot.
        const rows = yield* db.rows(
          FileRow,
          `${query.sql}, listed AS (
            SELECT f.item_id,f.occurrence_id,k.status,row_number() OVER (
              PARTITION BY f.slot ORDER BY k.status DESC,o.available DESC,o.saved DESC,o.id) place
            FROM files f JOIN slots k USING(account_id,mapped_id,slot) JOIN occurrence o ON o.id=f.occurrence_id
            WHERE f.status=k.status
          ) SELECT i.id itemId,i.kind,o.path name,CASE l.status WHEN 4 THEN iif(o.available=1,'present','copied')
              WHEN 3 THEN 'changed' WHEN 2 THEN 'unavailable' ELSE 'missing' END state,
            EXISTS(SELECT 1 FROM exclusion WHERE party_id=? AND item_id=i.id) excluded,count(*) OVER () total
          FROM listed l JOIN occurrence o ON o.id=l.occurrence_id JOIN content i ON i.id=l.item_id
          WHERE l.place=1 ORDER BY l.status DESC,o.path,i.id LIMIT ${postFiles}`,
          ...query.args,
          input.partyId
        );
        // A recorded download runs again as a whole. Its known files say how much that can be.
        const transfer =
          row.repair === "repeat"
            ? yield* db.number(
                `${query.sql} SELECT coalesce(max(n),0) n FROM (
                  SELECT count(DISTINCT s.occurrence_id) n FROM observation s
                  JOIN occurrence o ON o.id=s.occurrence_id AND o.current=1
                  WHERE s.task_id IN (SELECT e.task_id FROM evidence e JOIN slots k USING(account_id,mapped_id,slot)
                    WHERE k.status=1 AND e.status=1 AND e.task_id<>'' AND e.task_id NOT LIKE 'publisher:%')
                  GROUP BY s.task_id)`,
                ...query.args
              )
            : 0;
        const accounts = yield* db.rows(
          PostAccount,
          `SELECT p.account_id id,
            (SELECT count(*) FROM account_item g WHERE g.account_id=p.account_id AND g.party_id=p.party_id
              AND g.excluded=0 AND ${showTile}) files,
            (SELECT count(*) FROM post_page q WHERE q.party_id=p.party_id AND q.account_id=p.account_id) posts
          FROM mapped_page p WHERE p.party_id=? AND p.mapped_id=? AND p.account_id<>'' AND (? IS NULL OR p.account_id=?)
          LIMIT 2`,
          input.partyId,
          input.mappedId,
          input.accountId ?? null,
          input.accountId ?? null
        );
        const [account] = accounts;
        return {
          revision,
          post: withRepair(row),
          checked,
          recorded,
          waiting,
          files: A.map(rows, ({ total: _, name, ...file }) => ({
            ...file,
            name: A.lastNonEmpty(Str.split(name, /[/\\]/)),
          })),
          total: rows[0]?.total ?? 0,
          transfer: transfer > 1 ? transfer : null,
          account: accounts.length === 1 && account !== undefined ? account : null,
        } satisfies M.PostDetail;
      })
    );
  const questions = (partyId: string) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(partyId);
        const meta = yield* pageMeta(db, partyId);
        const rows = yield* db.rows(QuestionMatch, `${questionMatches} ORDER BY rank,question,saved DESC,id`, partyId);
        const found = A.map(
          A.isReadonlyArrayNonEmpty(rows) ? A.groupWith(rows, (left, right) => left.question === right.question) : [],
          (group): M.SourceQuestion => {
            const [first] = group;
            const seen = MutableHashSet.empty<string>();
            const files = A.filter(group, ({ itemId }) => {
              if (MutableHashSet.has(seen, itemId)) return false;
              MutableHashSet.add(seen, itemId);
              return true;
            });
            return {
              key: first.question,
              version: questionVersion(A.sortWith(group, (row) => row.id, Order.String)),
              cause: first.cause,
              site: first.site,
              account: first.account,
              listing: first.listing,
              owner: first.owner,
              evidence: first.evidence,
              files: files.length,
              matches: group.length,
              samples: A.map(A.take(files, 4), ({ itemId, kind, path }) => ({ id: itemId, kind, path })),
            };
          }
        );
        return {
          rows: [],
          total: N.sumAll(A.map(found, ({ files }) => files)),
          next: null,
          revision: meta.revision,
          partial: meta.partial === 1,
          questions: found,
        };
      })
    );
  const questionPage = (client: number, input: M.Request<"Sources">, question: string) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const meta = yield* pageMeta(db, input.partyId);
        const args = [input.partyId, question];
        const total = yield* db.number(`${questionRows} SELECT count(*) n FROM matches WHERE question=?`, ...args);
        return yield* session.page(
          client,
          "question",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              M.Association,
              `${questionRows} SELECT id,site,handle account,listing,post,reason,path,version,state,account_id accountId,
                item_id itemId,kind FROM matches WHERE question=? AND (item_id,id)>(?,?) ORDER BY item_id,id LIMIT ?`,
              ...args,
              after?.rank ?? "",
              after?.id ?? "",
              limit
            ),
          // The matches of one file stay together, because an answer weighs them against each other.
          (row) => ({ id: row.id, rank: row.itemId ?? "" })
        );
      })
    );
  const sources = (client: number, input: M.Request<"Sources">): Effect.Effect<M.SourcePage, M.PartyFailure> =>
    input.questions === true
      ? questions(input.partyId)
      : input.question === undefined
        ? matching(client, input)
        : questionPage(client, input, input.question);
  const matching = (client: number, input: M.Request<"Sources">) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const meta = yield* pageMeta(db, input.partyId);
        const args = [input.partyId, input.state ?? "uncertain", input.accountId ?? null, input.accountId ?? null];
        const from = `${sourceFrom} JOIN claim c ON c.account_id=s.account_id WHERE c.party_id=? AND s.state=?
      AND (? IS NULL OR s.account_id=?) AND o.available=1 AND ${visible}${input.waiting === true ? ` AND ${waitingMatch}` : ""}`;
        const total = yield* db.number(`SELECT count(*) n ${from}`, ...args);
        return yield* session.page(
          client,
          "sources",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              M.Association,
              `SELECT ${sourceFields} ${from} AND s.id>? ORDER BY s.id LIMIT ?`,
              ...args,
              after?.id ?? "",
              limit
            ),
          ascending
        );
      })
    );
  const answerQuestion = (
    partyId: string,
    action: M.Request<"ResolveSources">["action"],
    question: NonNullable<M.Request<"ResolveSources">["question"]>
  ) =>
    db.write(
      Effect.gen(function* () {
        yield* directory.requireParty(partyId);
        const rows = yield* db.rows(
          QuestionMatch,
          `${questionMatches} WHERE question=? ORDER BY id`,
          partyId,
          question.key
        );
        const first = rows[0];
        if (first === undefined || questionVersion(rows) !== question.version) return yield* fail("conflict");
        const itemsOf = (ids: ReadonlyArray<string> = []) => {
          const named = H.fromIterable(ids);
          return A.map(
            A.filter(rows, (row) => H.has(named, row.id)),
            (row) => row.itemId
          );
        };
        const known = H.fromIterable(A.map(rows, (row) => row.id));
        const { chosen = [], none = [], except = [] } = question;
        if (!A.every([...chosen, ...none, ...except], (id) => H.has(known, id))) return yield* fail("invalid");
        const picked = itemsOf(chosen);
        const refused = H.fromIterable(itemsOf(none));
        const kept = H.fromIterable(picked);
        if (
          action === "choose"
            ? except.length > 0 ||
              chosen.length + none.length === 0 ||
              H.size(kept) !== picked.length ||
              A.some(picked, (item) => H.has(refused, item))
            : // One answer for all files is only right where all share the doubt about the account.
              first.cause !== "account" || chosen.length + none.length > 0
        )
          return yield* fail("invalid");
        const left = H.fromIterable(itemsOf(except));
        const right = H.fromIterable(chosen);
        const answer = (row: typeof QuestionMatch.Type) =>
          action !== "choose"
            ? H.has(left, row.itemId)
              ? undefined
              : action === "attach"
            : H.has(refused, row.itemId)
              ? false
              : H.has(kept, row.itemId)
                ? first.cause !== "post" || H.has(right, row.id)
                : undefined;
        const undo: Array<M.Correction> = [];
        for (const row of rows) {
          const theirs = answer(row);
          if (theirs === undefined) continue;
          yield* db.exec(
            "UPDATE observation SET state=?,version=version+1 WHERE id=?",
            theirs ? "attached" : "dismissed",
            row.id
          );
          undo.push({ id: row.id, version: row.version + 1 });
        }
        const delta = undo.length === 0 ? yield* db.metadata : yield* db.advance();
        return {
          revision: delta.revision,
          changed: A.map(undo, ({ id }) => id),
          skipped: [],
          conflicted: [],
          undo,
        };
      })
    );
  const resolveSources = (input: M.Request<"ResolveSources">): Effect.Effect<M.CorrectionResult, M.PartyFailure> =>
    input.question === undefined ? resolveMatches(input) : answerQuestion(input.partyId, input.action, input.question);
  const resolveMatches = (input: M.Request<"ResolveSources">) =>
    db.write(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const changed: string[] = [];
        const skipped: string[] = [];
        const conflicted: string[] = [];
        for (const row of input.rows ?? []) {
          const match = yield* db.first(
            M.Association,
            `SELECT ${sourceFields} ${sourceFrom} JOIN claim c ON c.account_id=s.account_id
        WHERE s.id=? AND c.party_id=? AND o.available=1 AND ${visible}`,
            row.id,
            input.partyId
          );
          if (match === undefined || match.state === "supported") {
            skipped.push(row.id);
            continue;
          }
          if (match.version !== row.version) {
            conflicted.push(row.id);
            continue;
          }
          if (input.action === "reopen" ? match.state === "uncertain" : match.state !== "uncertain") {
            skipped.push(row.id);
            continue;
          }
          const state = input.action === "reopen" ? "uncertain" : input.action === "attach" ? "attached" : "dismissed";
          yield* db.exec("UPDATE observation SET state=?,version=version+1 WHERE id=?", state, row.id);
          changed.push(row.id);
        }
        const delta = changed.length === 0 ? yield* db.metadata : yield* db.advance();
        return { revision: delta.revision, changed, skipped, conflicted };
      })
    );
  const partyCount = (id: string) => db.number(`${detailParties} SELECT count(*) n FROM affected`, id, id, id, id, id);
  const section = Effect.fnUntraced(function* (client: number, input: M.Request<"Details">, view: string) {
    const meta = yield* pageMeta(db, input.partyId);
    const id = input.itemId;
    if (input.section === "parties") {
      const total = yield* partyCount(id);
      return yield* session.page(
        client,
        view,
        input,
        meta,
        total,
        (after, limit) =>
          db
            .rows(
              PartyDetail,
              `${detailParties} SELECT p.id,p.name,p.kind,coalesce(a.verdict,'unjudged') verdict,coalesce(v.version,0) version,
          r.item_id IS NOT NULL reference,coalesce(r.cover,0) cover,e.item_id IS NOT NULL excluded
          FROM affected k JOIN party p ON p.id=k.id
          LEFT JOIN appearance a ON a.party_id=p.id AND a.item_id=?
          LEFT JOIN answer_version v ON v.party_id=p.id AND v.item_id=?
          LEFT JOIN reference r ON r.party_id=p.id AND r.item_id=?
          LEFT JOIN exclusion e ON e.party_id=p.id AND e.item_id=?
          WHERE p.id>? ORDER BY p.id LIMIT ?`,
              id,
              id,
              id,
              id,
              id,
              id,
              id,
              id,
              id,
              after?.id ?? "",
              limit
            )
            .pipe(
              Effect.map(
                A.map(
                  (row): M.Detail => ({
                    id: row.id,
                    section: "parties",
                    party: { id: row.id, name: row.name, kind: row.kind },
                    verdict: row.verdict,
                    version: row.version,
                    cover: row.cover,
                    reference: row.reference,
                    excluded: row.excluded,
                  })
                )
              )
            ),
        ascending
      );
    }
    if (input.section === "copies") {
      const total = yield* db.number("SELECT count(*) n FROM occurrence WHERE item_id=?", id);
      return yield* session.page(
        client,
        view,
        input,
        meta,
        total,
        (after, limit) =>
          db
            .rows(
              CopyRow,
              "SELECT id,path,available FROM occurrence WHERE item_id=? AND id>? ORDER BY id LIMIT ?",
              id,
              after?.id ?? "",
              limit
            )
            .pipe(Effect.map(A.map((row): M.Detail => ({ ...row, section: "copies" })))),
        ascending
      );
    }
    const total = yield* db.number(`SELECT count(*) n ${sourceFrom} WHERE i.id=?`, id);
    return yield* session.page(
      client,
      view,
      input,
      meta,
      total,
      (after, limit) =>
        db
          .rows(
            M.Association,
            `SELECT ${sourceFields} ${sourceFrom} WHERE i.id=? AND s.id>? ORDER BY s.id LIMIT ?`,
            id,
            after?.id ?? "",
            limit
          )
          .pipe(Effect.map(A.map((source): M.Detail => ({ id: source.id, section: "sources", source })))),
      ascending
    );
  });
  const details = (client: number, input: M.Request<"Details">) =>
    db.read(
      Effect.gen(function* () {
        yield* eligible(input, true);
        return yield* section(client, input, "details");
      })
    );
  const previewForget = (client: number, input: M.Request<"PreviewForget">) =>
    db.read(
      Effect.gen(function* () {
        yield* forgettable(input);
        const page = yield* section(client, { ...input, section: input.section ?? "parties" }, "forget");
        const id = input.itemId;
        const copies = yield* db.number("SELECT count(*) n FROM occurrence WHERE item_id=?", id);
        const sources = yield* db.number(`SELECT count(*) n ${sourceFrom} WHERE i.id=?`, id);
        const parties = yield* partyCount(id);
        const judgments = yield* db.number("SELECT count(*) n FROM appearance WHERE item_id=?", id);
        const references = yield* db.number("SELECT count(*) n FROM reference WHERE item_id=?", id);
        const token = yield* session.preview(client, page.revision, { kind: "forget", draft: input });
        return { ...page, copies, sources, parties, judgments, references, token };
      })
    );
  return { eligible, forgettable, tile, gallery, mapped, post, sources, resolveSources, details, previewForget };
};
/**
 * Library queries, source decisions and forget previews bound to the same directory and session.
 *
 * @category models
 * @since 0.0.0
 */
export type Library = ReturnType<typeof makeLibrary>;
