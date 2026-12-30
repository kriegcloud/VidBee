import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import { healthSelection } from "./PartyHealth.js";
import { encodePartyJson } from "./PartyStore.js";
import { updateAccountCurrent } from "./PartyUpdateStore.js";
import type { DownloadScope, PartyFailure } from "../../../shared/Parties.model.js";
import type { Candidate } from "./PartyDownloadPort.js";
import type { PartyServices } from "./PartyServices.js";

const Row = S.Struct({
  key: S.String,
  partyId: S.String,
  accountId: S.String,
  mappedId: S.String,
  site: S.String,
  profile: S.String,
  listing: S.String,
  post: S.String,
  url: S.String,
  link: S.Struct({ site: S.String, post: S.String, url: S.String }).pipe(S.fromJsonString, S.NullOr),
  media: LiteralKit(["image", "video", "mixed", "unknown"]),
  receipt: S.NullOr(S.String),
  saved: S.NullOr(S.Int),
  partial: S.BooleanFromBit,
  present: S.Int,
  missing: S.NullOr(S.Int),
  expected: S.NullOr(S.Int),
  kind: LiteralKit(["new", "missing", "partial", "excluded", "unavailable", "unknown"]),
  stamps: S.String.pipe(S.Array, S.fromJsonString, S.NullOr),
});

// A prior physical file stamp gives a size estimate. Legacy and synthetic
// stamps have no reliable size. Never count a partially known receipt as exact.
const sizeOf = (stamp: string | null) => /^1:\d+:\d+:(\d+):-?\d+:-?\d+$/.exec(stamp ?? "")?.[1];
const estimate = (stamps: ReadonlyArray<string> | null) => {
  if (stamps === null) return null;
  let bytes = 0;
  for (const stamp of stamps) {
    const size = sizeOf(stamp);
    if (size === undefined) return null;
    bytes += Number(size);
    if (!Number.isSafeInteger(bytes)) return null;
  }
  return bytes;
};

const queryRows = (app: PartyServices, selection: ReturnType<typeof healthSelection>) =>
  app.db
    .rows(
      Row,
      `${selection.sql}, lost AS (
    SELECT DISTINCT e.account_id,e.mapped_id,e.task_id,e.occurrence_id,e.slot,
      coalesce(pm.completed,o.saved) saved,o.stamp,c.kind
    FROM evidence e CROSS JOIN slots s USING(account_id,mapped_id,slot)
    CROSS JOIN occurrence o ON o.id=e.occurrence_id
    CROSS JOIN content c ON c.id=o.item_id
    LEFT JOIN promoted_member pm ON pm.task_id=e.task_id AND pm.occurrence_id=e.occurrence_id
    WHERE s.status=1 AND e.status=1 AND e.task_id<>'' AND e.task_id NOT LIKE 'publisher:%'
  ), receipts AS (
    SELECT account_id,mapped_id,task_id,max(saved) saved,count(DISTINCT slot) missing,json_group_array(stamp) stamps,
      CASE WHEN min(kind)<>max(kind) THEN 'mixed' WHEN min(kind) IN ('image','video') THEN min(kind) ELSE 'unknown' END media
    FROM lost GROUP BY account_id,mapped_id,task_id
  )
  SELECT CASE WHEN r.task_id IS NOT NULL THEN json_array('receipt',r.task_id)
      -- Every post that names one publication as its source shares the download of that publication.
      WHEN k.post IS NOT NULL THEN json_array('post',k.site,k.post)
      -- Browser maps can divide the same post into disjoint photo and video queues.
      WHEN a.site IN ('onlyfans','fansly') THEN json_array('post',a.site,d.post,m.media)
      ELSE json_array('post',a.site,d.post) END key,
    d.party_id partyId,d.account_id accountId,d.mapped_id mappedId,a.site,a.url profile,d.listing,d.post,m.url,
    CASE WHEN k.post IS NOT NULL THEN json_object('site',k.site,'post',k.post,'url',k.url) END link,
    coalesce(nullif(m.media,'unknown'),r.media,'unknown') media,r.task_id receipt,r.saved,r.stamps,
    d.state='partial' partial,d.saved present,nullif(d.expected,0) expected,
    CASE WHEN r.task_id IS NOT NULL THEN r.missing WHEN d.expected>0 THEN d.expected-d.saved
      WHEN d.missing>0 THEN d.missing END missing,
    CASE WHEN d.state='never' THEN 'new'
      WHEN d.state IN ('missing','partial') AND d.missing>0 THEN 'missing'
      WHEN d.state='partial' THEN 'partial'
      WHEN d.state='present' THEN 'excluded'
      WHEN d.state='unknown' THEN 'unknown' ELSE 'unavailable' END kind
  FROM posts d JOIN mapped_post m ON m.id=d.mapped_id JOIN account a ON a.id=d.observed_id AND a.standing='live'
  JOIN account selected ON selected.id=d.account_id AND selected.standing='live'
  LEFT JOIN mapped_link k ON k.mapped_id=d.mapped_id
  LEFT JOIN receipts r ON r.account_id=d.account_id AND r.mapped_id=d.mapped_id AND d.state IN ('missing','partial')
  ORDER BY d.party_id,d.account_id,d.listing,d.mapped_id,r.task_id`,
      ...selection.args
    )
    .pipe(
      Effect.map((rows) =>
        A.map(rows, ({ stamps, link, ...row }) => ({
          ...row,
          ...(link === null ? {} : { link }),
          bytes: estimate(stamps),
        }))
      )
    );

/**
 * Return every scoped post and distinct recovery receipt before policy filtering.
 *
 * **Example** (Read the rows for a preview)
 * ```ts
 * import { candidates } from "./PartyDownloadCandidates.js"
 * export const preview = (app: Parameters<typeof candidates>[0]) =>
 *   candidates(app, {partyIds: [], accountIds: [], listings: [], policy: "all", media: "all"})
 * ```
 * @category queries
 * @since 0.0.0
 */
export const candidates = Effect.fnUntraced(function* (app: PartyServices, scope: DownloadScope) {
  const doubt = yield* app.evidence.doubt;
  return yield* queryRows(app, healthSelection({ filters: scope, doubt }));
});

/**
 * Whether a download fetches files again that are still here. An unknown total counts as a repeat.
 *
 * **Example** (Ask before a gallery is fetched again)
 * ```ts
 * import { repeatsFiles } from "./PartyDownloadCandidates.js"
 * export const ask = repeatsFiles({ kind: "missing", present: 9, missing: 1, files: 10 })
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const repeatsFiles = ({
  kind,
  member,
  present,
  missing,
  files,
}: Pick<Candidate, "kind" | "member" | "present" | "missing"> & { readonly files: number | null }) =>
  kind !== "new" && member === undefined && files !== 1 && (files === null || present !== 0 || files > (missing ?? 0));

type Post = Pick<Candidate, "partyId" | "accountId" | "mappedId" | "listing">;
/**
 * Read the present rows of one saved post for one owner.
 *
 * **Example** (Read a held post again)
 * ```ts
 * import { postCandidates } from "./PartyDownloadCandidates.js"
 * export const again = (app: Parameters<typeof postCandidates>[0]) =>
 *   (post: Parameters<typeof postCandidates>[1]) => postCandidates(app, post)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const postCandidates = Effect.fnUntraced(function* (
  app: PartyServices,
  { partyId, accountId, mappedId, listing }: Post
) {
  const doubt = yield* app.evidence.doubt;
  return yield* queryRows(app, healthSelection({ partyId, accountId, mappedId, listing, doubt }));
});

const Id = S.Struct({ id: S.String });
const observed = `FROM mapped_post m JOIN observation s ON s.observed_id=m.observed_id AND s.listing=m.listing
  AND s.post=m.post JOIN occurrence o ON o.id=s.occurrence_id
  WHERE m.id=? AND s.account_id=? AND o.current=1 AND s.state IN ('supported','attached')`;

/**
 * Look at the recorded files of this post only, so that a decision does not rest on an old check. Returns those that
 * are here. Moving a file out of the trash and back changes its times, so its size tells whether it is the same one.
 */
const lookAgain = Effect.fnUntraced(function* (app: PartyServices, row: Candidate) {
  const files = yield* app.db.rows(
    Id,
    `SELECT DISTINCT o.id ${observed} AND (? IS NULL OR s.member=?) ORDER BY o.id LIMIT 1024`,
    row.mappedId,
    row.accountId,
    row.member ?? null,
    row.member ?? null
  );
  const here: Array<string> = [];
  for (const { id } of files) {
    const file = yield* app.evidence.current(id);
    if (file === undefined) continue;
    const found = yield* app.media.checkHealth(file);
    if (found.state !== "present") continue;
    const size = sizeOf(found.stamp);
    if (found.stamp === file.stamp || (size !== undefined && size === sizeOf(file.stamp))) here.push(id);
  }
  return here;
});

/** The files behind a recovery receipt or a single member are all here, whatever else the post lacks. */
const isRestored = Effect.fnUntraced(function* (
  app: PartyServices,
  { mappedId, accountId, member, receipt }: Candidate,
  here: ReadonlyArray<string>
) {
  if (receipt === null && member === undefined) return false;
  const seen = yield* encodePartyJson(here);
  const { total, found } = yield* app.db.one(
    S.Struct({ total: S.Int, found: S.Int }),
    `SELECT count(*) total,count(*) FILTER(WHERE o.id IN (SELECT value FROM json_each(?)) OR (o.available=1 AND
      NOT EXISTS(SELECT 1 FROM health_probe WHERE occurrence_id=o.id))) found
    ${observed} AND ${receipt === null ? "s.member=?" : "s.task_id=?"}`,
    seen,
    mappedId,
    accountId,
    receipt ?? member
  );
  return receipt === null ? found > 0 : total > 0 && found === total;
});

const isSameSource = (next: Candidate, row: Candidate) =>
  next.media === row.media &&
  next.profile === row.profile &&
  next.url === row.url &&
  next.link?.url === row.link?.url &&
  next.post === row.post &&
  next.site === row.site;
const isOutstanding = ({ kind }: Candidate) => kind !== "unavailable" && kind !== "excluded" && kind !== "unknown";
const isSameWork = (next: Candidate, row: Candidate) =>
  next.key === row.key &&
  next.saved === row.saved &&
  isOutstanding(next) &&
  // The same receipt repeats the same transfer, however many of its files are gone now.
  (row.receipt !== null ||
    (next.bytes === row.bytes && next.kind === row.kind && next.partial === row.partial) ||
    // A sibling browser download can turn a new post into a partial one.
    (row.member !== undefined && row.kind === "new" && next.kind === "partial"));

/**
 * What became of a reviewed download: still the same work, no longer needed, or a change that needs a new preview.
 * @category models
 * @since 0.0.0
 */
export type Checked =
  | { readonly state: "current"; readonly row: Candidate }
  | { readonly state: "present" }
  | { readonly state: "review"; readonly reason: "wider" | "source" | "account" | "files" };

/**
 * Recheck ownership, locator and evidence for one reviewed download. Repairs and changed posts are looked up on disk
 * first. Only the files of this post are read.
 *
 * **Example** (Verify a pending row)
 * ```ts
 * import { checkCandidate } from "./PartyDownloadCandidates.js"
 * export const check = (app: Parameters<typeof checkCandidate>[0]) =>
 *   (row: Parameters<typeof checkCandidate>[1]) => checkCandidate(app, row)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const checkCandidate = Effect.fnUntraced(function* (
  app: PartyServices,
  row: Candidate
): Effect.fn.Return<Checked, PartyFailure> {
  const find = (rows: ReadonlyArray<Candidate>) =>
    A.findFirst(rows, (next) => isSameWork(next, row) && isSameSource(next, row));
  let rows: ReadonlyArray<Candidate> = yield* postCandidates(app, row);
  let found = find(rows);
  if (O.isNone(found) || found.value.kind !== "new") {
    const here = yield* lookAgain(app, row);
    rows = yield* postCandidates(app, row);
    found = find(rows);
    if (rows.length > 0 && (A.every(rows, ({ kind }) => kind === "excluded") || (yield* isRestored(app, row, here))))
      return { state: "present" };
  }
  if (O.isSome(found)) {
    if (row.partyUpdateId !== undefined) {
      const allowed = yield* updateAccountCurrent(
        app.db,
        { updateId: row.partyUpdateId, partyId: row.partyId, accountId: row.accountId },
        true
      );
      if (!allowed) return { state: "review", reason: "account" };
    }
    return {
      state: "current",
      row: {
        ...found.value,
        ...(row.member === undefined ? {} : { member: row.member }),
        ...(row.partyUpdateId === undefined ? {} : { partyUpdateId: row.partyUpdateId }),
      },
    };
  }
  if (rows.length === 0) {
    const known = yield* app.db.number("SELECT EXISTS(SELECT 1 FROM mapped_post WHERE id=?) n", row.mappedId);
    return { state: "review", reason: known === 1 ? "account" : "source" };
  }
  if (!A.some(rows, (next) => isSameSource(next, row))) return { state: "review", reason: "source" };
  // The post can only be fetched as a whole now, although some of its files are here.
  const wider = A.some(
    rows,
    (next) => isOutstanding(next) && next.receipt === null && next.kind !== "new" && (next.present ?? 0) > 0
  );
  return { state: "review", reason: wider ? "wider" : "files" };
});
