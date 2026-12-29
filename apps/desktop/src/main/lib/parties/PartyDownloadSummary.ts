import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as M from "../../../shared/Parties.model.js";
import { encodePartyJson } from "./PartyStore.js";
import type { DownloadPort } from "./PartyDownloadPort.js";
import type { Store } from "./PartyStore.js";

/**
 * SQL list of the reasons that hold a download until a new preview approves it.
 *
 * **Example** (Select the held downloads)
 * ```ts
 * import { heldReasons } from "./PartyDownloadSummary.js"
 * export const held = `SELECT task FROM download_item WHERE state='skipped' AND reason IN ${heldReasons}`
 * ```
 * @category queries
 * @since 0.0.0
 */
export const heldReasons = "('wider','source','account','files','destination')";

const itemLimit = 200;
const shown = `CASE WHEN i.state<>'skipped' THEN i.state WHEN i.reason='present' THEN 'present'
  WHEN i.reason IN ${heldReasons} THEN 'review' ELSE 'skipped' END`;
const items = `(SELECT i.batch,i.task,i.party,i.path,i.owners,i.checked,i.found,i.gone,i.expected,${shown} shown
  FROM download_item i WHERE i.batch IN (SELECT value FROM json_each(?)))`;
const finished = "WHERE shown='completed'";
const counts = `count(i.task) total,count(*) FILTER(WHERE shown='pending') pending,
  count(*) FILTER(WHERE shown='active') active,count(*) FILTER(${finished}) completed,
  count(*) FILTER(WHERE shown='failed') failed,count(*) FILTER(WHERE shown='review') review,
  count(*) FILTER(WHERE shown='present') present,count(*) FILTER(WHERE shown='skipped') skipped,
  json_object('waiting',count(*) FILTER(${finished} AND checked='waiting'),
    'complete',count(*) FILTER(${finished} AND checked='complete'),
    'incomplete',count(*) FILTER(${finished} AND checked='incomplete'),
    'unavailable',count(*) FILTER(${finished} AND checked='unavailable'),
    'unknown',count(*) FILTER(${finished} AND coalesce(checked,'unknown')='unknown'),
    'present',coalesce(sum(found) FILTER(${finished}),0),'missing',coalesce(sum(gone) FILTER(${finished}),0),
    'expected',CASE WHEN count(*) FILTER(${finished} AND (checked='waiting' OR expected IS NULL))=0
      THEN sum(expected) FILTER(${finished}) END) files`;
const Counts = S.Struct({
  total: S.Int,
  pending: S.Int,
  active: S.Int,
  completed: S.Int,
  failed: S.Int,
  review: S.Int,
  present: S.Int,
  skipped: S.Int,
  files: S.fromJsonString(M.DownloadFileProgress),
});
const { id, createdAt, phase, reason, posts, affected } = M.DownloadBatch.fields;
const Batch = S.Struct({
  id,
  createdAt,
  phase,
  reason,
  posts,
  affected,
  ...Counts.fields,
  tracked: S.BooleanFromBit,
  scope: S.fromJsonString(M.DownloadScope),
});
const Party = S.Struct({
  batch: S.String,
  partyId: S.String,
  name: S.NullOr(S.String),
  posts,
  ...Counts.fields,
  shared: S.Int,
  folders: S.fromJsonString(M.DownloadPartyProgress.fields.folders),
});

// Everyone who gets a download, once. Earlier versions recorded only its first owner.
const owned = `(SELECT DISTINCT p.batch,p.party,p.task FROM download_part p
    WHERE p.batch IN (SELECT value FROM json_each(?)) AND (? IS NULL OR p.party=?)
  UNION ALL SELECT x.batch,x.party,x.task FROM download_batch b JOIN download_item x ON x.batch=b.id
    WHERE b.tracked=0 AND b.id IN (SELECT value FROM json_each(?)) AND (? IS NULL OR x.party=?))`;

/** Read the selected batches in the given order. */
const summaries = Effect.fnUntraced(function* (db: Store, ids: ReadonlyArray<string>, partyId: string | undefined) {
  if (ids.length === 0) return [];
  const selected = yield* encodePartyJson(ids);
  const party = partyId ?? null;
  const owners = [selected, party, party, selected, party, party];
  const batches = yield* db.rows(
    Batch,
    `SELECT b.id,b.scope,b.created createdAt,b.phase,b.reason,b.tracked,${counts},
      CASE WHEN b.tracked=1 THEN (SELECT count(*) FROM (
        SELECT DISTINCT site,post FROM download_part WHERE batch=b.id)) END posts,
      CASE WHEN b.tracked=1 THEN (SELECT count(DISTINCT party) FROM download_part WHERE batch=b.id)
        ELSE count(DISTINCT i.party) END affected
    FROM json_each(?) selected JOIN download_batch b ON b.id=selected.value LEFT JOIN ${items} i ON i.batch=b.id
    GROUP BY b.id ORDER BY selected.key`,
    selected,
    selected
  );
  const parties = yield* db.rows(
    Party,
    `WITH own AS MATERIALIZED (SELECT o.batch,o.party,i.task,i.path,i.owners,i.checked,i.found,i.gone,i.expected,i.shown
        FROM ${owned} o JOIN ${items} i ON i.task=o.task),
      places AS (SELECT batch,party,path,count(*) downloads,count(*) FILTER(WHERE owners>1) shared
        FROM own GROUP BY batch,party,path)
    SELECT i.batch,i.party partyId,p.name,${counts},count(*) FILTER(WHERE owners>1) shared,
      CASE WHEN (SELECT tracked FROM download_batch WHERE id=i.batch)=1 THEN (SELECT count(*) FROM (
        SELECT DISTINCT site,post FROM download_part WHERE batch=i.batch AND party=i.party)) END posts,
      (SELECT json_group_array(json_object('path',path,'downloads',downloads,'shared',shared)) FROM (
        SELECT * FROM places WHERE batch=i.batch AND party=i.party ORDER BY path)) folders
    FROM own i LEFT JOIN party p ON p.id=i.party GROUP BY i.batch,i.party ORDER BY p.name,i.party`,
    ...owners,
    selected
  );
  const partiesOf = A.groupBy(parties, ({ batch }) => batch);
  return A.map(batches, ({ tracked, ...batch }): M.DownloadBatch => {
    const partiesKnown = tracked || batch.scope.partyIds.length === 1;
    return {
      ...batch,
      partiesKnown,
      shared: !partiesKnown || batch.affected > 1,
      parties: A.map(partiesOf[batch.id] ?? [], ({ batch: _batch, ...row }) => row),
    };
  });
});

/**
 * Read one confirmed batch with the progress of everyone it affects.
 *
 * **Example** (Read a batch after a change)
 * ```ts
 * import { readBatch } from "./PartyDownloadSummary.js"
 * export const read = (db: Parameters<typeof readBatch>[0]) => (id: string) => readBatch(db, id)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const readBatch = Effect.fnUntraced(function* (db: Store, id: string) {
  const { id: found } = yield* db.one(
    S.Struct({ id: S.String }),
    "SELECT id FROM download_batch WHERE id=? AND phase<>'preview'",
    id
  );
  const batches = yield* summaries(db, [found], undefined);
  return A.getUnsafe(batches, 0);
});

const { inQueue: _inQueue, files: _files, partyIds: _partyIds, ...plainItem } = M.DownloadBatchItem.fields;
const Item = S.Struct({
  ...plainItem,
  partyIds: S.String.pipe(S.Array, S.fromJsonString),
  files: S.fromJsonString(M.DownloadFileCheck).pipe(S.NullOr),
});
const readItems = Effect.fnUntraced(function* (
  db: Store,
  batch: string,
  { partyId, itemsOffset = 0, itemState }: M.Request<"DownloadBatches">
) {
  // One more than a page tells whether another one follows.
  const rows = yield* db.rows(
    Item,
    `SELECT i.task taskId,shown state,CASE WHEN shown IN ('review','skipped') THEN i.reason END reason,
      i.party partyId,i.candidate->>'$.accountId' accountId,i.candidate->>'$.mappedId' mappedId,
      i.candidate->>'$.site' site,i.candidate->>'$.post' post,i.candidate->>'$.url' url,i.path,
      CASE WHEN EXISTS(SELECT 1 FROM download_part WHERE task=i.task)
        THEN (SELECT json_group_array(DISTINCT party) FROM download_part WHERE task=i.task)
        ELSE json_array(i.party) END partyIds,
      CASE WHEN shown='completed' THEN json_object('state',coalesce(i.checked,'unknown'),
        'present',coalesce(i.found,0),'missing',coalesce(i.gone,0),'expected',i.expected) END files
    FROM (SELECT *,rowid position,${shown} shown FROM download_item i WHERE batch=?) i
    WHERE (? IS NULL OR shown=?) AND (? IS NULL OR i.party=? OR EXISTS(
      SELECT 1 FROM download_part WHERE task=i.task AND party=?))
    ORDER BY CASE WHEN shown='failed' THEN 0 WHEN shown='review' THEN 1 WHEN shown='active' THEN 2
      WHEN i.checked='incomplete' THEN 3 ELSE 4 END,i.round,position LIMIT ? OFFSET ?`,
    batch,
    itemState ?? null,
    itemState ?? null,
    partyId ?? null,
    partyId ?? null,
    partyId ?? null,
    itemLimit + 1,
    itemsOffset
  );
  return {
    rows: A.take(rows, itemLimit),
    nextItemsOffset: rows.length > itemLimit ? itemsOffset + itemLimit : null,
  };
});

/**
 * List confirmed batches, the newest first. A request for one batch includes a page of its downloads.
 *
 * **Example** (List what a party takes part in)
 * ```ts
 * import { listBatches } from "./PartyDownloadSummary.js"
 * export const ofParty = (...[db, , port]: Parameters<typeof listBatches>) => listBatches(db, { partyId: "p" }, port)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const listBatches = Effect.fnUntraced(function* (
  db: Store,
  input: M.Request<"DownloadBatches">,
  port: Pick<DownloadPort, "status">
) {
  const party = input.partyId ?? null;
  const ids = yield* db.rows(
    S.Struct({ id: S.String }),
    `SELECT b.id FROM download_batch b WHERE b.phase<>'preview' AND (? IS NULL OR EXISTS(
      SELECT 1 FROM download_item WHERE batch=b.id AND party=?) OR EXISTS(
      SELECT 1 FROM download_part WHERE batch=b.id AND party=?))
    AND (? IS NULL OR b.id=?) AND (? IS NULL OR b.phase=?) ORDER BY b.created DESC,b.rowid DESC LIMIT ?`,
    party,
    party,
    party,
    input.id ?? null,
    input.id ?? null,
    input.phase ?? null,
    input.phase ?? null,
    input.limit ?? -1
  );
  const batches = yield* summaries(
    db,
    A.map(ids, (row) => row.id),
    input.partyId
  );
  if (input.id === undefined) return batches;
  return yield* Effect.forEach(
    batches,
    Effect.fnUntraced(function* (batch) {
      const { rows, nextItemsOffset } = yield* readItems(db, batch.id, input);
      const listed: M.DownloadBatch = {
        ...batch,
        nextItemsOffset,
        items: A.map(rows, ({ files, ...item }) => ({
          ...item,
          ...(files === null ? {} : { files }),
          inQueue: port.status(item.taskId) !== "unavailable",
        })),
      };
      return listed;
    }),
    { concurrency: 1 }
  );
});
