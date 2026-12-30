import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as MutableHashMap from "effect/MutableHashMap";
import * as N from "effect/Number";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as M from "../../../shared/Parties.model.js";
import { candidates, checkCandidate, postCandidates, repeatsFiles } from "./PartyDownloadCandidates.js";
import { heldReasons, readBatch } from "./PartyDownloadSummary.js";
import { encodePartyJson, fail, key, TextId } from "./PartyStore.js";
import type * as Semaphore from "effect/Semaphore";
import type { Candidate, DownloadPort, Target } from "./PartyDownloadPort.js";
import type { PartyServices } from "./PartyServices.js";
import type { Store } from "./PartyStore.js";

const lifetime = 300_000;
const Scope = S.fromJsonString(M.DownloadScope);
const Part = S.Struct({ listing: S.String, profile: S.String, site: S.String });
const FileCount = S.Int.pipe(S.NullOr, S.optionalKey);
/**
 * Decode a reviewed post as a batch keeps it. The file counts are missing in batches of earlier versions.
 *
 * **Example** (Read the saved post of a download)
 * ```ts
 * import { SavedCandidate } from "./PartyDownloadPlan.js"
 * import * as S from "effect/Schema"
 * export const Row = S.Struct({ task: S.String, candidate: SavedCandidate })
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SavedCandidate = S.fromJsonString(
  S.Struct({
    also: Part.pipe(S.Array, S.optionalKey),
    member: S.optionalKey(S.String),
    partyUpdateId: S.optionalKey(S.String),
    key: S.String,
    partyId: S.String,
    accountId: S.String,
    mappedId: S.String,
    site: S.String,
    profile: S.String,
    listing: S.String,
    post: S.String,
    url: S.String,
    link: S.optionalKey(S.Struct({ site: S.String, post: S.String, url: S.String })),
    partial: S.Boolean,
    media: LiteralKit(["image", "video", "mixed", "unknown"]),
    bytes: S.NullOr(S.Int),
    receipt: S.NullOr(S.String),
    saved: S.NullOr(S.Int),
    present: FileCount,
    missing: FileCount,
    expected: FileCount,
    kind: LiteralKit(["new", "missing", "partial", "excluded", "unavailable", "unknown"]),
  })
);

/** A selected post, with the held download that it takes over in a new preview of exceptions. */
type Selected = { readonly row: Candidate; readonly held?: string; readonly member?: string };
type Source = {
  readonly row: Candidate;
  readonly target: Target;
  readonly files: number | null;
  readonly held?: string;
};

const matches = (scope: M.DownloadScope, row: Candidate) =>
  row.kind !== "excluded" &&
  (scope.review !== undefined ||
    ((scope.media === "all" || scope.media === row.media) &&
      (scope.policy === "all" || scope.policy === row.kind || (scope.policy === "partial" && row.partial))));

const Held = S.Struct({
  task: S.String,
  partyId: S.String,
  accountId: S.String,
  mappedId: S.String,
  listing: S.String,
  candidate: SavedCandidate,
});
/** Read the held downloads of a batch again. Only their own posts, members and repairs can come back. */
const heldSelection = Effect.fnUntraced(function* (app: PartyServices, review: M.DownloadReview) {
  const tasks = review.taskIds === undefined ? null : yield* encodePartyJson(review.taskIds);
  const parts = yield* app.db.rows(
    Held,
    `SELECT i.task,coalesce(p.party,i.party) partyId,coalesce(p.account,i.candidate->>'$.accountId') accountId,
      coalesce(p.mapped,i.candidate->>'$.mappedId') mappedId,coalesce(p.listing,i.candidate->>'$.listing') listing,
      i.candidate FROM download_item i LEFT JOIN download_part p ON p.task=i.task
    WHERE i.batch=? AND i.state='skipped' AND i.reason IN ${heldReasons}
      AND (? IS NULL OR i.task IN (SELECT value FROM json_each(?))) ORDER BY i.rowid,p.rowid`,
    review.batchId,
    tasks,
    tasks
  );
  const selected: Array<Selected> = [];
  const present: Array<string> = [];
  let lost = 0;
  for (const owners of R.values(A.groupBy(parts, ({ task }) => task))) {
    const { task, candidate } = owners[0];
    // This also looks at the files on disk, so a file that came back counts.
    const checked = yield* checkCandidate(app, candidate);
    if (checked.state === "present") {
      present.push(task);
      continue;
    }
    let found = false;
    for (const owner of owners) {
      const rows = yield* postCandidates(app, owner);
      const repeated = A.filter(rows, ({ receipt }) => receipt === candidate.receipt);
      // A repair that is gone can only come back as the whole post. Other lost files were never held.
      const own =
        candidate.receipt === null
          ? rows
          : A.isReadonlyArrayNonEmpty(repeated)
            ? repeated
            : A.filter(rows, ({ receipt }) => receipt === null);
      for (const row of own) {
        found = true;
        selected.push({ row, held: task, ...(candidate.member === undefined ? {} : { member: candidate.member }) });
      }
    }
    if (!found) lost++;
  }
  return { selected, present, lost };
});

/** Put all sources of one download together. The original comes before posts that link to it, else the first counts. */
const combine = (group: A.NonEmptyReadonlyArray<Source>, conflictOf: (paths: ReadonlyArray<string>) => string) => {
  const { row, target } = Option.getOrElse(
    A.findFirst(group, (source) => source.row.link === undefined),
    () => group[0]
  );
  const paths = A.sort(A.dedupe(A.map(group, (source) => source.target.path)), Order.String);
  const known = A.flatMap(group, (source) => (source.files === null ? [] : [source.files]));
  const files = known.length < group.length ? null : A.reduce(known, 0, (most, next) => N.max(most, next));
  const parts = A.dedupeWith(
    group,
    (one, next) =>
      one.row.partyId === next.row.partyId &&
      one.row.accountId === next.row.accountId &&
      one.row.mappedId === next.row.mappedId &&
      one.row.listing === next.row.listing &&
      one.row.profile === next.row.profile
  );
  const replaces = A.dedupe(A.flatMap(group, ({ held }) => (held === undefined ? [] : [held])));
  return {
    task: key(),
    row,
    target,
    files,
    gallery: A.some(group, (source) => repeatsFiles({ ...source.row, files: source.files })) ? 1 : 0,
    conflict: paths.length > 1 ? conflictOf(paths) : null,
    owners: A.dedupe(A.map(parts, (part) => part.row.partyId)).length,
    replaces: replaces.length === 0 ? null : replaces,
    parts: A.map(parts, (part) => ({
      party: part.row.partyId,
      account: part.row.accountId,
      mapped: part.row.mappedId,
      post: part.row.post,
      listing: part.row.listing,
      profile: part.row.profile,
      site: part.row.site,
      url: part.row.url,
      path: part.target.path,
      // Only a choice of this folder needs them.
      ...(part.target.path === target.path ? {} : { candidate: part.row, target: part.target }),
    })),
  };
};

const collect = (sources: ReadonlyArray<Source>) => {
  const groups: Array<A.NonEmptyArray<Source>> = [];
  const known = MutableHashMap.empty<string, A.NonEmptyArray<Source>>();
  for (const source of sources) {
    const { row } = source;
    const identity = row.member === undefined ? `post ${row.key}` : `member ${row.site} ${row.member}`;
    const group = MutableHashMap.get(known, identity);
    if (Option.isSome(group)) group.value.push(source);
    else {
      const created: A.NonEmptyArray<Source> = [source];
      groups.push(created);
      MutableHashMap.set(known, identity, created);
    }
  }
  const conflicts = MutableHashMap.empty<string, string>();
  const conflictOf = (paths: ReadonlyArray<string>) => {
    const name = A.join(paths, "\0");
    return Option.getOrElse(MutableHashMap.get(conflicts, name), () => {
      const id = key();
      MutableHashMap.set(conflicts, name, id);
      return id;
    });
  };
  return A.map(groups, (group) => combine(group, conflictOf));
};

const Ids = S.String.pipe(S.Array, S.fromJsonString);
const { conflictId: _conflictId, partyIds: _partyIds, ...plainGallery } = M.DownloadGallery.fields;
const Gallery = S.Struct({ ...plainGallery, conflictId: S.NullOr(S.String), partyIds: Ids, additionalPosts: Ids });
// A lost file has a known size, but the files that are fetched again with it do not.
const size = "CASE WHEN i.gallery=0 OR i.files=i.candidate->>'$.missing' THEN i.candidate->>'$.bytes' END";
const eligible = "CASE WHEN i.gallery=0 THEN i.task END";

/** Count what a saved preview offers. */
const describe = Effect.fnUntraced(function* (db: Store, token: string) {
  const { known, unknown, repairs, ...totals } = yield* db.one(
    S.Struct({
      eligible: S.Int,
      posts: S.Int,
      known: S.Int,
      unknown: S.Int,
      knownBytes: S.Int,
      unknownSizes: S.Int,
      repairs: S.fromJsonString(M.DownloadRepairs),
    }),
    `WITH items AS (SELECT i.gallery,i.files,i.candidate->>'$.missing' missing,${size} bytes
        FROM download_item i WHERE i.batch=?),
      sources AS (SELECT DISTINCT i.gallery,p.site,p.post
        FROM download_item i JOIN download_part p ON p.task=i.task WHERE i.batch=?)
    SELECT count(*) FILTER(WHERE gallery=0) eligible,(SELECT count(*) FROM sources WHERE gallery=0) posts,
      coalesce(sum(files) FILTER(WHERE gallery=0),0) known,count(*) FILTER(WHERE gallery=0 AND files IS NULL) unknown,
      coalesce(sum(bytes) FILTER(WHERE gallery=0),0) knownBytes,
      count(*) FILTER(WHERE gallery=0 AND bytes IS NULL) unknownSizes,
      json_object('downloads',count(*) FILTER(WHERE gallery=1),'posts',(SELECT count(*) FROM sources WHERE gallery=1),
        'additionalPosts',(SELECT count(*) FROM (SELECT site,post FROM sources WHERE gallery=1
          EXCEPT SELECT site,post FROM sources WHERE gallery=0)),
        'missing',coalesce(sum(missing) FILTER(WHERE gallery=1),0),
        'unknownMissing',count(*) FILTER(WHERE gallery=1 AND missing IS NULL),
        'files',coalesce(sum(files) FILTER(WHERE gallery=1),0),
        'unknownFiles',count(*) FILTER(WHERE gallery=1 AND files IS NULL),
        'knownBytes',coalesce(sum(bytes) FILTER(WHERE gallery=1),0),
        'unknownSizes',count(*) FILTER(WHERE gallery=1 AND bytes IS NULL)) repairs FROM items`,
    token,
    token
  );
  const destinations = yield* db.rows(
    S.Struct({ path: S.String, free: S.NullOr(S.Int), downloads: S.Int }),
    `SELECT p.path,min(coalesce(p.target,i.target)->>'$.free') free,
      count(DISTINCT CASE WHEN i.gallery=0 AND i.conflict IS NULL THEN i.task END) downloads
    FROM download_item i JOIN download_part p ON p.task=i.task WHERE i.batch=? GROUP BY p.path ORDER BY p.path`,
    token
  );
  const groups = yield* db.rows(
    S.Struct({ id: S.String, downloads: S.Int, galleries: S.Int }),
    `SELECT conflict id,count(*) FILTER(WHERE gallery=0) downloads,count(*) FILTER(WHERE gallery=1) galleries
    FROM download_item WHERE batch=? AND conflict IS NOT NULL GROUP BY conflict
    ORDER BY downloads DESC,galleries DESC,min(rowid)`,
    token
  );
  const offered = yield* db.rows(
    S.Struct({ id: S.String, path: S.String, free: S.NullOr(S.Int), partyIds: Ids }),
    `SELECT i.conflict id,p.path,min(coalesce(p.target,i.target)->>'$.free') free,
        json_group_array(DISTINCT p.party) partyIds
      FROM download_item i JOIN download_part p ON p.task=i.task WHERE i.batch=? AND i.conflict IS NOT NULL
      GROUP BY i.conflict,p.path ORDER BY p.path`,
    token
  );
  const folders = A.groupBy(offered, ({ id }) => id);
  const galleries = yield* db.rows(
    Gallery,
    `WITH ordinary AS MATERIALIZED (
       SELECT DISTINCT p.site,p.post FROM download_part p JOIN download_item i ON p.task=i.task
       WHERE p.batch=? AND i.gallery=0)
    SELECT i.task id,i.candidate->>'$.site' site,i.candidate->>'$.post' post,i.candidate->>'$.url' url,
      (SELECT json_group_array(DISTINCT CAST(json_array(p.site,p.post) AS TEXT) || '') FROM download_part p
        LEFT JOIN ordinary o ON o.site=p.site AND o.post=p.post
        WHERE p.task=i.task AND o.site IS NULL) additionalPosts,
      i.candidate->>'$.present' present,i.candidate->>'$.missing' missing,i.files,${size} bytes,i.path,
      i.conflict conflictId,(SELECT json_group_array(DISTINCT party) FROM download_part WHERE task=i.task) partyIds
    FROM download_item i WHERE i.batch=? AND i.gallery=1 ORDER BY i.rowid LIMIT 500`,
    token,
    token
  );
  const parties = yield* db.rows(
    M.DownloadPreviewParty,
    `SELECT p.party partyId,coalesce(n.name,p.party) name,
      count(DISTINCT CASE WHEN i.gallery=0 THEN json_array(p.site,p.post) END) posts,
      count(DISTINCT ${eligible}) downloads,count(DISTINCT CASE WHEN i.owners>1 THEN ${eligible} END) shared,
      count(DISTINCT CASE WHEN i.gallery=1 THEN i.task END) galleries
    FROM download_item i JOIN download_part p ON p.task=i.task LEFT JOIN party n ON n.id=p.party
    WHERE i.batch=? GROUP BY p.party ORDER BY name,p.party`,
    token
  );
  return {
    ...totals,
    files: { known, unknown },
    repairs,
    destinations,
    conflicts: A.map(groups, (group) => ({
      ...group,
      folders: A.map(folders[group.id] ?? [], ({ path, free, partyIds }) => ({ path, free, partyIds })),
    })),
    galleries: A.map(
      galleries,
      ({ conflictId, ...gallery }): M.DownloadGallery => (conflictId === null ? gallery : { ...gallery, conflictId })
    ),
    parties,
  };
});

/**
 * Save a selection for review. Nothing starts before its token is confirmed. The files are read outside the
 * transaction and the admissions permit, so other library work and running batches go on meanwhile.
 *
 * **Example** (Preview for one client)
 * ```ts
 * import { stagePlan } from "./PartyDownloadPlan.js"
 * export const preview = (input: Parameters<typeof stagePlan>[0]) => stagePlan(input)
 * ```
 * @category services
 * @since 0.0.0
 */
export const stagePlan = Effect.fnUntraced(function* ({
  app,
  scope: requested,
  client,
  session,
  inspect,
  admissions,
}: {
  readonly app: PartyServices;
  readonly scope: M.DownloadScope;
  readonly client: number;
  readonly session: string;
  readonly inspect: DownloadPort["prepare"];
  readonly admissions: Semaphore.Semaphore;
}): Effect.fn.Return<M.DownloadPreview, M.PartyFailure> {
  const { db } = app;
  const { partyUpdateId } = requested;
  if (
    partyUpdateId !== undefined &&
    (requested.partyIds.length !== 1 || requested.accountIds.length === 0 || requested.review !== undefined)
  )
    return yield* fail("invalid");
  let excluded = 0;
  let unavailable = 0;
  let unknownFiles = 0;
  let duplicates = 0;
  const prepare = Effect.fnUntraced(function* ({ row, held, member: wanted }: Selected) {
    const none: ReadonlyArray<Source> = [];
    if (row.kind === "unavailable") {
      unavailable++;
      return none;
    }
    if (row.kind === "unknown") {
      unknownFiles++;
      return none;
    }
    if (!matches(requested, row)) {
      excluded++;
      return none;
    }
    const result = yield* inspect(app, row).pipe(Effect.orElseSucceed(() => undefined));
    if (result === undefined || result.state === "unavailable") {
      unavailable++;
      return none;
    }
    if (result.state === "duplicate") {
      duplicates++;
      return none;
    }
    const source = { target: result.target, files: result.files ?? null, ...(held === undefined ? {} : { held }) };
    if (result.members === undefined) return A.of<Source>({ ...source, row });
    return A.map(
      A.filter(result.members, (member) => wanted === undefined || member === wanted),
      (member): Source => ({ ...source, row: { ...row, member }, files: 1 })
    );
  });
  const { completed } = yield* db.one(
    S.Struct({ completed: S.String }),
    "SELECT json_group_array(task) completed FROM download_item WHERE state='completed'"
  );
  let scope = requested;
  let selected: ReadonlyArray<Selected>;
  let present: ReadonlyArray<string> = [];
  if (requested.review === undefined) {
    const rows = yield* candidates(app, requested);
    selected = A.map(
      rows,
      (row): Selected => ({
        row: partyUpdateId === undefined ? row : { ...row, partyUpdateId },
      })
    );
  } else {
    const before = yield* readBatch(db, requested.review.batchId);
    const held = yield* heldSelection(app, requested.review);
    // Reviewing held work is a fresh manual preview. Never borrow an earlier update's identity.
    const { partyIds, accountIds, media, policy, listings } = before.scope;
    scope = { partyIds, accountIds, media, policy, listings, review: requested.review };
    selected = held.selected;
    present = held.present;
    excluded += present.length;
    unavailable += held.lost;
  }
  const sources = yield* Effect.forEach(selected, prepare, { concurrency: 1 }).pipe(Effect.map(A.flatten));
  const planned = collect(sources);
  // A party update may repeat a transfer but cannot decide between conflicting destination folders.
  const items = partyUpdateId === undefined ? planned : A.filter(planned, (item) => item.conflict === null);
  unavailable += planned.length - items.length;
  const prepared = A.reduce(items, 0, (total, { parts }) => total + parts.length);
  const token = key();
  const save = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* db.exec(
      `DELETE FROM download_batch WHERE phase='preview' AND (created<=? OR session<>? OR id IN
      (SELECT id FROM download_batch WHERE phase='preview' ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 7))`,
      now - lifetime,
      session
    );
    const encodedScope = yield* S.encodeEffect(Scope)(scope);
    yield* db.exec(
      "INSERT INTO download_batch(id,scope,created,phase,client,session,tracked) VALUES(?,?,?,'preview',?,?,1)",
      token,
      encodedScope,
      now,
      client,
      session
    );
    for (const chunk of A.chunksOf(items, 256)) {
      const encoded = yield* encodePartyJson(chunk);
      yield* db.exec(
        `INSERT INTO download_item(batch,identity,party,round,candidate,target,task,state,path,owners,conflict,
          gallery,files,replaces)
        SELECT ?,planned,value->>'$.row.partyId',0,value->'$.row',value->'$.target',value->>'$.task','preview',
          value->>'$.target.path',value->>'$.owners',value->>'$.conflict',value->>'$.gallery',value->>'$.files',
          value->>'$.replaces'
        FROM (SELECT value,CASE WHEN value->>'$.row.member' IS NULL THEN value->>'$.row.key'
          ELSE json_array('member',value->>'$.row.site',value->>'$.row.member') END planned FROM json_each(?))
        WHERE NOT EXISTS(SELECT 1 FROM download_item r WHERE r.identity=planned AND r.state IN ('pending','active'))`,
        token,
        encoded
      );
      yield* db.exec(
        `INSERT INTO download_part(task,party,account,mapped,batch,post,listing,profile,site,url,path,candidate,target)
        SELECT e.value->>'$.task',p.value->>'$.party',p.value->>'$.account',p.value->>'$.mapped',?,p.value->>'$.post',
          p.value->>'$.listing',p.value->>'$.profile',p.value->>'$.site',p.value->>'$.url',p.value->>'$.path',
          p.value->'$.candidate',p.value->'$.target'
        FROM json_each(?) e CROSS JOIN json_each(e.value,'$.parts') p
        WHERE EXISTS(SELECT 1 FROM download_item WHERE task=e.value->>'$.task')`,
        token,
        encoded
      );
    }
    // The rows were read before these downloads finished, so they still offer the same posts.
    yield* db.exec(
      `DELETE FROM download_item WHERE batch=? AND identity IN (
        SELECT identity FROM download_item WHERE state='completed' AND task NOT IN (SELECT value FROM json_each(?)))`,
      token,
      completed
    );
    if (present.length > 0) {
      const restored = yield* encodePartyJson(present);
      yield* db.exec(
        `UPDATE download_item SET reason='present' WHERE state='skipped' AND reason IN ${heldReasons}
        AND task IN (SELECT value FROM json_each(?))`,
        restored
      );
    }
    const kept = yield* db.one(
      S.Struct({ parts: S.Int, items: S.Int }),
      `SELECT (SELECT count(*) FROM download_part WHERE batch=?) parts,
        (SELECT count(*) FROM download_item WHERE batch=?) items`,
      token,
      token
    );
    return { kept, plan: yield* describe(db, token) };
  });
  const { kept, plan } = yield* admissions.withPermit(db.write(save));
  const shared = kept.parts - kept.items;
  const queued = duplicates + prepared - kept.parts;
  return {
    token,
    ...plan,
    excluded,
    unavailable,
    ...(unknownFiles > 0 ? { unknownFiles } : {}),
    duplicates: shared + queued,
    shared,
    queued,
  };
});

/**
 * Close a batch without open downloads. The reason of a stop stays while failed downloads remain.
 *
 * **Example** (Settle a batch after a change)
 * ```ts
 * import { finishBatch } from "./PartyDownloadPlan.js"
 * export const settle = (db: Parameters<typeof finishBatch>[0]) => (id: string) => finishBatch(db, id)
 * ```
 * @category services
 * @since 0.0.0
 */
export const finishBatch = Effect.fnUntraced(function* (db: Store, id: string) {
  yield* db.exec(
    `UPDATE download_batch SET phase='complete',
    reason=CASE WHEN EXISTS(SELECT 1 FROM download_item WHERE batch=download_batch.id AND state='failed')
      THEN reason ELSE NULL END
    WHERE id=? AND phase IN ('running','paused') AND NOT EXISTS(
      SELECT 1 FROM download_item WHERE batch=? AND state IN ('pending','active'))`,
    id,
    id
  );
});
/**
 * SQL condition for a download_item row whose download another batch has.
 *
 * **Example** (Find downloads that cannot start)
 * ```ts
 * import { reserved } from "./PartyDownloadPlan.js"
 * export const taken = `SELECT task FROM download_item WHERE ${reserved}`
 * ```
 * @category queries
 * @since 0.0.0
 */
export const reserved = `EXISTS(SELECT 1 FROM download_item r WHERE r.identity=download_item.identity
  AND r.state IN ('pending','active'))`;
/**
 * SQL value of the turn that follows all others.
 *
 * **Example** (Send a batch to the end of the line)
 * ```ts
 * import { nextTurn } from "./PartyDownloadPlan.js"
 * export const last = `UPDATE download_batch SET turn=${nextTurn} WHERE id=?`
 * ```
 * @category queries
 * @since 0.0.0
 */
export const nextTurn = "(SELECT coalesce(max(turn),0)+1 FROM download_batch)";

/** Keep the approved galleries. One that is not part of the preview refuses the start. */
const approveGalleries = Effect.fnUntraced(function* (
  db: Store,
  { token, galleries = [] }: M.Request<"StartDownloads">
) {
  if (galleries === "all") return;
  const chosen = A.dedupe(galleries);
  const approved = yield* encodePartyJson(chosen);
  const known = yield* db.number(
    "SELECT count(*) n FROM download_item WHERE batch=? AND gallery=1 AND task IN (SELECT value FROM json_each(?))",
    token,
    approved
  );
  if (known !== chosen.length) return yield* fail("invalid");
  yield* db.exec(
    "DELETE FROM download_item WHERE batch=? AND gallery=1 AND task NOT IN (SELECT value FROM json_each(?))",
    token,
    approved
  );
});

/** Apply one folder to each group of shared downloads. The party that uses the folder then owns their queue tasks. */
const chooseFolders = Effect.fnUntraced(function* (
  db: Store,
  { token, folders = [] }: M.Request<"StartDownloads">,
  offered: ReadonlyArray<{ readonly id: string; readonly path: string }>
) {
  if (A.dedupe(A.map(folders, ({ conflictId }) => conflictId)).length !== folders.length) return yield* fail("invalid");
  for (const { conflictId, path } of folders)
    if (!A.some(offered, (folder) => folder.id === conflictId && folder.path === path)) return yield* fail("invalid");
  const chosen = HashSet.fromIterable(A.map(folders, ({ conflictId }) => conflictId));
  const open = yield* db.rows(
    TextId,
    "SELECT DISTINCT conflict id FROM download_item WHERE batch=? AND conflict IS NOT NULL",
    token
  );
  if (A.some(open, ({ id }) => !HashSet.has(chosen, id))) return yield* fail("folder");
  for (const { conflictId, path } of folders)
    yield* db.exec(
      `UPDATE download_item SET candidate=p.candidate,target=p.target,path=p.path,party=p.party
      FROM (SELECT task,candidate,target,path,party,min(rowid) FROM download_part
        WHERE batch=? AND path=? AND candidate IS NOT NULL GROUP BY task) p
      WHERE download_item.batch=? AND download_item.task=p.task AND conflict=? AND download_item.path<>p.path`,
      token,
      path,
      token,
      conflictId
    );
});

/**
 * Start a reviewed selection with its approved galleries and folders. Run it in a write transaction, so that a
 * refused choice leaves the token usable.
 *
 * **Example** (Confirm in a transaction)
 * ```ts
 * import { confirmPlan } from "./PartyDownloadPlan.js"
 * export const confirm = (...[db, ...input]: Parameters<typeof confirmPlan>) => db.write(confirmPlan(db, ...input))
 * ```
 * @category services
 * @since 0.0.0
 */
export const confirmPlan = Effect.fnUntraced(function* (
  db: Store,
  input: M.Request<"StartDownloads">,
  client: number,
  session: string
) {
  const { token } = input;
  const now = yield* Clock.currentTimeMillis;
  const found = yield* db.first(
    TextId,
    `UPDATE download_batch SET phase='running',created=?,client=NULL,session=NULL,turn=${nextTurn}
    WHERE id=? AND phase='preview' AND client=? AND session=? AND created>?
      AND (scope->>'$.partyUpdateId' IS NULL OR EXISTS(
        SELECT 1 FROM party_update u WHERE u.id=download_batch.scope->>'$.partyUpdateId'
          AND u.party_id=download_batch.scope->>'$.partyIds[0]'
          AND u.body->>'$.batch'=download_batch.id AND u.body->>'$.result.phase'='saving'))
    RETURNING id`,
    now,
    token,
    client,
    session,
    now - lifetime
  );
  if (found === undefined) return yield* fail("stalePreview");
  // Read the choices before unapproved galleries leave. One of theirs is needless, but not wrong.
  const offered = yield* db.rows(
    S.Struct({ id: S.String, path: S.String }),
    `SELECT DISTINCT i.conflict id,p.path FROM download_item i JOIN download_part p ON p.task=i.task
    WHERE i.batch=? AND i.conflict IS NOT NULL`,
    token
  );
  yield* approveGalleries(db, input);
  yield* chooseFolders(db, input, offered);
  yield* db.exec("UPDATE download_part SET candidate=NULL,target=NULL WHERE batch=? AND candidate IS NOT NULL", token);
  yield* db.exec(
    `WITH ranks AS MATERIALIZED (
      SELECT rowid item,row_number() OVER(PARTITION BY candidate->>'$.accountId' ORDER BY rowid) position
      FROM download_item WHERE batch=? AND NOT ${reserved})
    UPDATE download_item SET round=ranks.position,state='pending' FROM ranks WHERE download_item.rowid=ranks.item`,
    token
  );
  yield* db.exec(
    "UPDATE download_item SET state='skipped',reason='duplicate' WHERE batch=? AND state='preview'",
    token
  );
  yield* db.exec(
    `UPDATE download_item SET reason='replaced' WHERE state='skipped' AND reason IN ${heldReasons} AND task IN (
      SELECT r.value FROM download_item i CROSS JOIN json_each(i.replaces) r
      WHERE i.batch=? AND i.state='pending' AND i.replaces IS NOT NULL)`,
    token
  );
  yield* finishBatch(db, token);
  return yield* readBatch(db, token);
});
