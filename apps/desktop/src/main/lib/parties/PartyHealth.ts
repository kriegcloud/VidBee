import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as N from "effect/Number";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as M from "../../../shared/Parties.model.js";
import { LostFiles } from "./PartyEvidence.js";
import type { PartyServices } from "./PartyServices.js";

type Doubt = Effect.Success<PartyServices["evidence"]["doubt"]>;
// A gap belongs to the observed account. Accounts that were joined or that share a handle can hold the same downloads.
const doubtedAccounts = `SELECT same.id FROM account_gap x JOIN account g ON g.id=x.account_id
  JOIN account named ON named.site=g.site AND named.handle=g.handle
  JOIN account same ON coalesce(same.canonical,same.id)=coalesce(named.canonical,named.id)`;
const waitingFiles = `FROM observation w JOIN occurrence o ON o.id=w.occurrence_id AND o.current=1 AND o.available=1
  WHERE w.observed_id=m.observed_id AND w.listing=m.listing AND w.post=m.post AND w.state='uncertain'`;
// Files that were found stay found. Only a count of zero needs a finished check of everything that could hold a file.
/**
 * Keep the post list, download admission and file checks on the same definition
 * of a checked zero. The query must call the mapped locator m.
 *
 * **Example** (Avoid inferring a loss while the inventory is incomplete)
 * ```ts
 * import { postEvidence } from "./PartyHealth.js"
 * export const unresolved = postEvidence("all").unsure
 * ```
 * @category queries
 * @since 0.0.0
 */
export const postEvidence = (doubt: Doubt) => ({
  waiting: waitingFiles,
  unsure:
    doubt === "all"
      ? "1"
      : `(${doubt === "accounts" ? `m.observed_id IN (${doubtedAccounts}) OR ` : ""}EXISTS(SELECT 1 ${waitingFiles}))`,
});

// Use the resolved owner, but match observations on the immutable locator.
// mapped_page also contains a synthetic all-accounts row for each Party.
/**
 * Build the shared health classification for a preview or a single mapped post.
 *
 * **Example** (Select an account)
 * ```ts
 * import { healthSelection } from "./PartyHealth.js"
 * export const account = healthSelection({ accountId: "a", doubt: "all" })
 * ```
 * @category queries
 * @since 0.0.0
 */
export const healthSelection = (
  scope: M.HealthScope & { readonly filters?: M.DownloadScope; readonly doubt: Doubt }
): { readonly args: ReadonlyArray<string>; readonly sql: string } => {
  const { filters, doubt } = scope;
  const predicates = ["p.account_id<>''"];
  const args: Array<string> = [];
  const match = (column: string, value: string | undefined) => {
    if (value === undefined) return;
    predicates.push(`${column}=?`);
    args.push(value);
  };
  match("p.party_id", scope.partyId);
  match("p.account_id", scope.accountId);
  match("p.mapped_id", scope.mappedId);
  match("m.listing", scope.listing);
  const include = (column: string, values: ReadonlyArray<string>) => {
    if (values.length === 0) return;
    predicates.push(
      `${column} IN (${A.join(
        A.map(values, () => "?"),
        ","
      )})`
    );
    args.push(...values);
  };
  if (filters !== undefined) {
    include("p.party_id", filters.partyIds);
    include("p.account_id", filters.accountIds);
    include("m.listing", filters.listings);
  }
  // An item narrows the selected posts. Keep the rest of each gallery for coverage
  // and to detect other copies before narrowing the recovery receipts to that item.
  if (scope.itemId !== undefined) {
    predicates.push(`(p.mapped_id,p.account_id) IN (
      SELECT m.id,s.account_id FROM occurrence o CROSS JOIN observation s ON s.occurrence_id=o.id
      CROSS JOIN mapped_post m ON m.observed_id=s.observed_id AND m.listing=s.listing AND m.post=s.post
      LEFT JOIN mapped_member l ON l.mapped_id=m.id AND l.member=s.member
      WHERE o.item_id=? AND o.current=1 AND s.state IN ('supported','attached') AND l.listed IS NOT 0
        AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=o.item_id))`);
    args.push(scope.itemId);
  }
  // One file of a post can be on record several times: under its first path, as a copy, or from a second download.
  // Count it once, by its listed member key, else by any member key, else by its content. A record without the better
  // key takes the one that the same content has elsewhere in the post. Within each file, a live copy wins, then
  // changed, unavailable and finally missing.
  // A new download can bring a post back with other bytes and no keys. So a download whose files are all here stands
  // for the whole post, if it has as many files as the map expects and as any other download had. Two different keys
  // name two different files, so a download with keys does not stand for a missing file with another key.
  return {
    args,
    sql: `WITH selected AS MATERIALIZED (
      SELECT p.party_id,p.account_id,p.mapped_id,m.observed_id,m.listing,m.post,m.expected
      FROM mapped_page p JOIN mapped_post m ON m.id=p.mapped_id
      WHERE ${A.join(predicates, " AND ")}
    ), evidence AS MATERIALIZED (
      SELECT account_id,mapped_id,occurrence_id,item_id,status,task_id,
        CASE WHEN substr(best,1,1)<substr(own,1,1) THEN best ELSE own END slot
      FROM (SELECT *,min(own) OVER (PARTITION BY account_id,mapped_id,item_id) best FROM (
        SELECT d.account_id,d.mapped_id,o.id occurrence_id,o.item_id,s.task_id,
          CASE WHEN l.listed=1 THEN '0:'||s.member WHEN s.member<>'' THEN '1:'||s.member ELSE '2:'||o.item_id END own,
          CASE WHEN h.state='changed' THEN 3 WHEN h.state='unavailable' THEN 2 WHEN o.available=1 OR EXISTS(
            SELECT 1 FROM occurrence v LEFT JOIN health_probe probe ON probe.occurrence_id=v.id
            WHERE v.item_id=o.item_id AND v.available=1 AND v.current=1 AND probe.state IS NULL
          ) THEN 4 ELSE 1 END status
        FROM selected d JOIN observation s INDEXED BY observed_locator
          ON s.observed_id=d.observed_id AND s.listing=d.listing AND s.post=d.post AND s.account_id=d.account_id
        JOIN occurrence o ON o.id=s.occurrence_id AND o.current=1
        LEFT JOIN mapped_member l ON l.mapped_id=d.mapped_id AND l.member=s.member
        LEFT JOIN health_probe h ON h.occurrence_id=o.id
        WHERE s.state IN ('supported','attached') AND l.listed IS NOT 0
          AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=o.item_id)))
    ), files AS (
      SELECT account_id,mapped_id,occurrence_id,item_id,min(slot) slot,status
      FROM evidence GROUP BY account_id,mapped_id,occurrence_id
    ), downloads AS (
      SELECT account_id,mapped_id,count(*) files,max(slot<'2:') keyed,CASE WHEN min(status)=4 THEN sum(live) END live
      FROM (
        SELECT account_id,mapped_id,task_id,slot,max(status) status,
          count(DISTINCT CASE WHEN status=4 THEN occurrence_id END) live
        FROM evidence WHERE task_id<>'' GROUP BY account_id,mapped_id,task_id,slot
      ) GROUP BY account_id,mapped_id,task_id
    ), totals AS MATERIALIZED (
      SELECT account_id,mapped_id,size,min(CASE WHEN live>=size THEN keyed END) whole FROM (
        SELECT t.account_id,t.mapped_id,t.live,t.keyed,
          max(d.expected,max(t.files) OVER (PARTITION BY t.account_id,t.mapped_id)) size
        FROM downloads t JOIN selected d USING(account_id,mapped_id) WHERE d.expected>0
      ) GROUP BY account_id,mapped_id
    ), slots AS (
      SELECT f.account_id,f.mapped_id,f.slot,
        max(CASE WHEN w.whole=0 OR (w.whole=1 AND f.slot>='2:') THEN 4 ELSE f.status END) status
      FROM files f LEFT JOIN totals w USING(account_id,mapped_id) GROUP BY f.account_id,f.mapped_id,f.slot
    ), coverage AS (
    SELECT account_id,mapped_id,count(*) FILTER(WHERE status=4) saved,
      count(*) FILTER(WHERE status=1) missing,max(status=2) offline,max(status=3) changed
    FROM slots GROUP BY account_id,mapped_id
  ), counted AS (
    SELECT d.party_id,d.account_id,d.mapped_id,d.observed_id,d.listing,d.post,c.missing,c.offline,c.changed,
      coalesce(w.size,d.expected) expected,
      CASE WHEN w.whole IS NOT NULL AND c.missing=0 THEN w.size
        WHEN d.expected>0 THEN min(c.saved,coalesce(w.size,d.expected)-(c.missing>0)) ELSE c.saved END saved
    FROM selected d LEFT JOIN coverage c USING(account_id,mapped_id) LEFT JOIN totals w USING(account_id,mapped_id)
  ), posts AS MATERIALIZED (
    SELECT party_id,account_id,mapped_id,observed_id,listing,post,expected,coalesce(saved,0) saved,
      coalesce(CASE WHEN expected>0 THEN min(missing,expected-saved) ELSE missing END,0) missing,
      CASE WHEN changed THEN 'changed' WHEN offline THEN 'unavailable'
        WHEN saved>0 AND (missing>0 OR saved<expected) THEN 'partial'
        WHEN missing>0 THEN 'missing'
        WHEN saved IS NULL THEN CASE WHEN ${postEvidence(doubt).unsure} THEN 'unknown' ELSE 'never' END
        WHEN expected IS NULL THEN 'unknown' ELSE 'present' END state
    FROM counted m
  )`,
  };
};

const counts = `json_object('present',count(*) FILTER(WHERE state='present'),
  'missing',count(*) FILTER(WHERE state='missing'),'partial',count(*) FILTER(WHERE state='partial'),
  'never',count(*) FILTER(WHERE state='never'),'unavailable',count(*) FILTER(WHERE state='unavailable'),
  'unknown',count(*) FILTER(WHERE state='unknown'),'changed',count(*) FILTER(WHERE state='changed'))`;
// A file that stands for posts of several accounts counts for each of those posts.
const media = `json_object('listed',coalesce(sum(expected),0),'saved',coalesce(sum(saved),0),
  'missing',coalesce(sum(CASE WHEN expected>0 THEN max(expected-saved,missing) ELSE missing END),0),
  'uncounted',count(*) FILTER(WHERE expected IS NULL),
  'sourceChanged',count(*) FILTER(WHERE EXISTS(
    SELECT 1 FROM mapped_member WHERE mapped_id=posts.mapped_id AND listed=0)))`;
const Report = S.Struct({
  media: S.fromJsonString(M.HealthMedia),
  counts: S.fromJsonString(M.HealthCounts),
  sources: S.fromJsonString(M.HealthReport.fields.sources),
  rows: S.fromJsonString(M.HealthReport.fields.rows),
  total: S.Int,
});

type LastReport = {
  readonly input: M.Request<"Health">;
  readonly revision: number;
  readonly probes: number;
  readonly report: Omit<M.HealthReport, "scan">;
};
// The health window asks every second while a check runs, and most answers are equal. Keep one per open library.
const lastReports = new WeakMap<PartyServices, LastReport>();

/**
 * Count mapped posts before filtering and fetch member labels only for the requested page.
 *
 * **Example** (Show the first page of partial galleries)
 * ```ts
 * import { readHealth } from "./PartyHealth.js"
 * export const partial = (app: Parameters<typeof readHealth>[0]) => (scan: Parameters<typeof readHealth>[2]) =>
 *   readHealth(app, { state: "partial" }, scan)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const readHealth = Effect.fnUntraced(function* (
  app: PartyServices,
  input: M.Request<"Health">,
  scan: M.HealthScan
) {
  // Read the key first, so that a change during the query makes the next call read again.
  const { revision } = yield* app.db.metadata;
  const probes = yield* app.evidence.probeChanges;
  const last = lastReports.get(app);
  if (last?.revision === revision && last.probes === probes && Equal.equals(last.input, input))
    return { ...last.report, scan };
  const doubt = yield* app.evidence.doubt;
  const query = healthSelection({ ...input, doubt });
  const report = yield* app.db.one(
    Report,
    `${query.sql}, summary AS (
    SELECT party_id,account_id,listing,${counts} counts,${media} media FROM posts GROUP BY party_id,account_id,listing
  ), sources AS (
    SELECT p.id partyId,p.name party,a.id accountId,a.handle account,a.site,a.standing,coalesce(s.listing,'') listing,
      coalesce(s.counts,(SELECT ${counts} FROM posts WHERE 0)) counts,
      coalesce(s.media,(SELECT ${media} FROM posts WHERE 0)) media
    FROM claim c JOIN party p ON p.id=c.party_id JOIN account a ON a.id=c.account_id
    LEFT JOIN summary s USING(party_id,account_id)
    WHERE (? IS NULL OR c.party_id=?) AND (? IS NULL OR c.account_id=?) AND (s.listing IS NOT NULL OR ?)
    ORDER BY p.name,p.id,a.site,a.handle,a.id,s.listing
  ), page AS MATERIALIZED (
    SELECT * FROM posts WHERE ? IS NULL OR state=? ORDER BY party_id,account_id,listing,mapped_id LIMIT ? OFFSET ?
  ), details AS (
    SELECT r.*,p.name party,a.site,a.standing,a.handle account,
      (SELECT json_group_array(json_object('itemId',item_id,'name',path)) FROM (
        SELECT f.item_id,min(o.path) path FROM files f JOIN slots k USING(account_id,mapped_id,slot) JOIN occurrence o ON o.id=f.occurrence_id
        WHERE k.status=1 AND f.mapped_id=r.mapped_id AND f.account_id=r.account_id GROUP BY f.item_id ORDER BY f.item_id
      )) members
    FROM page r JOIN party p ON p.id=r.party_id JOIN account a ON a.id=r.account_id
    ORDER BY r.party_id,r.account_id,r.listing,r.mapped_id
  )
  SELECT ${counts} counts,${media} media,count(*) FILTER(WHERE ? IS NULL OR state=?) total,
    (SELECT json_group_array(json_object('partyId',partyId,'party',party,'accountId',accountId,'account',account,
      'standing',standing,'site',site,'listing',listing,'counts',json(counts),'media',json(media))) FROM sources) sources,
    (SELECT json_group_array(json_object('partyId',party_id,'party',party,'accountId',account_id,'account',account,
      'standing',standing,'site',site,'listing',listing,'mappedId',mapped_id,'post',post,'state',state,'expected',expected,
      'saved',saved,'missing',missing,'members',json(members))) FROM details) rows
  FROM posts`,
    ...query.args,
    input.partyId ?? null,
    input.partyId ?? null,
    input.accountId ?? null,
    input.accountId ?? null,
    input.listing === undefined && input.mappedId === undefined && input.itemId === undefined ? 1 : 0,
    input.state ?? null,
    input.state ?? null,
    N.min(input.limit ?? 50, 100),
    input.offset ?? 0,
    input.state ?? null,
    input.state ?? null
  );
  const named = {
    ...report,
    rows: A.map(report.rows, (row) => ({
      ...row,
      members: A.map(row.members, (member) => ({ ...member, name: A.lastNonEmpty(Str.split(member.name, /[/\\]/)) })),
    })),
  };
  lastReports.set(app, { input, revision, probes, report: named });
  return { ...named, scan };
});

/**
 * Return unique task receipts, with their lost files, only for confirmed missing members in the selected scope.
 *
 * **Example** (Find receipts for one account)
 * ```ts
 * import { recoveryCandidates } from "./PartyHealth.js"
 * export const account = (app: Parameters<typeof recoveryCandidates>[0]) => (accountId: string) =>
 *   recoveryCandidates(app, { accountId })
 * ```
 * @category queries
 * @since 0.0.0
 */
export const recoveryCandidates = Effect.fnUntraced(function* (app: PartyServices, scope: M.HealthScope) {
  const doubt = yield* app.evidence.doubt;
  const query = healthSelection({ ...scope, doubt });
  // Keep evidence on the outside of the join so SQLite seeks each slot by
  // account, post and member instead of scanning all missing slots per file.
  return yield* app.db.rows(
    S.Struct({ id: S.String, saved: S.Int, lost: LostFiles }),
    `${query.sql}
    SELECT e.task_id id,max(coalesce(pm.completed,o.saved)) saved,
      json_group_array(DISTINCT json_object('path',o.path,'stamp',o.stamp)) lost
    FROM evidence e CROSS JOIN slots s USING(account_id,mapped_id,slot)
    CROSS JOIN occurrence o ON o.id=e.occurrence_id
    LEFT JOIN promoted_member pm ON pm.task_id=e.task_id AND pm.occurrence_id=e.occurrence_id
    JOIN account a ON a.id=e.account_id AND a.standing='live'
    JOIN mapped_post m ON m.id=e.mapped_id JOIN account origin ON origin.id=m.observed_id AND origin.standing='live'
    WHERE s.status=1 AND e.status=1 AND e.task_id<>'' AND e.task_id NOT LIKE 'publisher:%'
      AND (? IS NULL OR e.item_id=?) GROUP BY e.task_id ORDER BY e.task_id`,
    ...query.args,
    scope.itemId ?? null,
    scope.itemId ?? null
  );
});
