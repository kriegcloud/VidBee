import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { Origin, PartyFailure } from "../../../shared/Parties.model.js";
import { FaceReason, FaceRow, faceLimit } from "../../../shared/PartyFaces.model.js";
import { encodePartyJson, fail, key, TextId } from "./PartyStore.js";
import type { FaceCommand, FacePage, FaceQueue } from "../../../shared/PartyFaces.model.js";
import type { Store } from "./PartyStore.js";

const $I = $DesktopId.create("main/lib/parties/PartyFaces");
const bit = S.BooleanFromBit;
const coordinate = S.Finite.check(S.isBetween({ minimum: 0, maximum: 1 }));
const vector = S.Array(S.Finite).check(S.isMinLength(128), S.isMaxLength(128));
/**
 * Validated worker output. Feature vectors never cross the desktop RPC.
 *
 * **Example** (Reject an incomplete worker record)
 *
 * ```ts
 * import { Detection } from "./PartyFaces.js"
 * import * as S from "effect/Schema"
 * export const incomplete = !S.is(Detection)({ seconds: 5, score: 0.95 })
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const Detection = S.Struct({
  seconds: S.Finite.check(S.isGreaterThanOrEqualTo(0)),
  box: S.Array(coordinate).check(S.isMinLength(4), S.isMaxLength(4)),
  score: coordinate,
  embedding: vector,
  crop: S.NonEmptyString.check(S.isMaxLength(131072)),
});
const Job = S.Struct({
  id: S.String,
  path: S.String,
  stamp: S.String,
  ticket: S.String,
  deep: bit,
  kind: LiteralKit(["image", "video"]),
});
/**
 * One file could not be searched. The queue goes on with the next one, unless the engine itself is missing.
 *
 * **Example** (Report a damaged photo)
 *
 * ```ts
 * import { FaceProblem } from "./PartyFaces.js"
 * export const damaged = FaceProblem.make({ reason: "unreadable" })
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class FaceProblem extends S.TaggedError<FaceProblem, { readonly brand: unique symbol }>()(
  "FaceProblem",
  { reason: FaceReason },
  $I.annote("FaceProblem", { description: "The reason why one file could not be searched for faces." })
) {}
/**
 * Only the desktop host can supply a worker or turn a verified path into a media URL.
 *
 * @category services
 * @since 0.0.0
 */
export interface FaceDriver {
  readonly detect: (job: typeof Job.Type) => Stream.Stream<typeof Detection.Type, PartyFailure | FaceProblem>;
  readonly url: (path: string) => string;
}
const Settings = S.Struct({ enabled: bit, paused: bit, revision: S.Int });
const Entry = S.Struct({ ...FaceRow.fields, reference: bit, confirmed: bit, suggested: bit });
const current = "o.available=1 AND o.current=1";
const present = (item: string) => `EXISTS(SELECT 1 FROM occurrence o WHERE o.item_id=${item} AND ${current})`;
const reviewable = `f.staging IS NULL AND f.dismissed=0 AND ${present("f.item_id")}`;
// Someone set the whole visit aside. Its lead stands for later frames too.
const ignored = "EXISTS(SELECT 1 FROM face_ignore g WHERE g.face_id=f.moment)";
const queues: Record<FaceQueue, string> = {
  unassigned: "f.party_id IS NULL",
  groups: "f.party_id IS NULL AND v.party_id IS NULL",
  suggestions: "f.party_id IS NULL AND v.party_id IS NOT NULL",
  ignored: "f.party_id IS NULL",
  confirmed: `EXISTS(
    SELECT 1 FROM appearance a WHERE a.party_id=f.party_id AND a.item_id=f.item_id AND a.verdict='appears')`,
  references: "f.approved=1",
};
// Decisions name faces by ID. Everything that they change covers the whole visit of each face.
const inVisits = "(SELECT id FROM face_sample WHERE moment IN (SELECT value FROM json_each(?)))";
const encodeIds = S.encodeEffect(S.fromJsonString(S.Array(S.String)));
const idList = (ids: ReadonlyArray<string>) => encodeIds(ids).pipe(Effect.orDie);
const fileName = (path: string) => A.lastNonEmpty(Str.split(path, /[\\/]/));
// Keep weak comparisons only as evidence of ambiguity. A competing person or a
// second plausible face in the same frame makes the observation manual-only.
// A file that is hidden for a person is never offered to that person.
const suggestions = `candidates AS (
  SELECT face_id, min(party_id) party_id FROM face_suggestion
  GROUP BY face_id HAVING min(party_id)=max(party_id) AND max(similarity)>=0.60
), suggestions AS (
  SELECT sample.moment,c.party_id FROM candidates c JOIN face_sample sample ON sample.id=c.face_id
  WHERE sample.staging IS NULL AND NOT EXISTS(
    SELECT 1 FROM exclusion e WHERE e.item_id=sample.item_id AND e.party_id=c.party_id
  ) AND NOT EXISTS (
    SELECT 1 FROM face_sample peer
    WHERE peer.item_id=sample.item_id AND peer.seconds=sample.seconds AND peer.id<>sample.id
      AND peer.staging IS NULL AND (peer.party_id=c.party_id OR EXISTS(
        SELECT 1 FROM face_suggestion other WHERE other.face_id=peer.id AND other.party_id=c.party_id))
  )
), visits AS (
  SELECT moment,min(party_id) party_id FROM suggestions GROUP BY moment HAVING min(party_id)=max(party_id)
)`;
const changed = "UPDATE face_settings SET revision=revision+1";
const settings = (db: Store) => db.one(Settings, "SELECT enabled,paused,revision FROM face_settings");

const Failure = S.Struct({ id: S.String, path: S.NullOr(S.String), reason: FaceReason });
const report = Effect.fnUntraced(function* (db: Store): Effect.fn.Return<FacePage, PartyFailure> {
  const state = yield* settings(db);
  const { open, ...counts } = yield* db.one(
    S.Struct({ completed: S.Int, failed: S.Int, open: S.Int, waiting: S.Int, stopped: bit }),
    `SELECT count(*) FILTER(WHERE state='complete') completed,count(*) FILTER(WHERE state='failed') failed,
      count(*) FILTER(WHERE state='pending') open,
      count(*) FILTER(WHERE state='pending' AND NOT ${present("job.item_id")}) waiting,
      EXISTS(SELECT 1 FROM face_job WHERE reason='engine') stopped FROM face_job job`
  );
  const failures = yield* db.rows(
    Failure,
    `SELECT j.item_id id,j.reason,
      (SELECT o.path FROM occurrence o WHERE o.item_id=j.item_id ORDER BY o.available DESC,o.saved DESC LIMIT 1) path
    FROM face_job j WHERE j.reason IS NOT NULL AND j.state='failed' ORDER BY j.rowid DESC LIMIT 20`
  );
  return {
    ...state,
    ...counts,
    pending: open - counts.waiting,
    failures: A.map(failures, ({ id, path, reason }) => ({ id, file: fileName(path ?? ""), reason })),
    total: 0,
    totalFiles: 0,
    rows: [],
  };
});

// Suggestions to answer come first, then the people seen most often, then those with a name. A page
// ends with a complete group, so that nobody decides about half of one without noticing.
// Whole groups are placed first, so that only the faces of this page are sorted and read in full.
const page = Effect.fnUntraced(function* (db: Store, input: FaceCommand): Effect.fn.Return<FacePage, PartyFailure> {
  const offset = input.offset ?? 0;
  const queue = input.unnamedOnly === true ? "groups" : input.queue;
  // A person's own page has no use for faces without any relation to that person.
  const party = queue === "unassigned" || queue === "groups" ? undefined : input.partyId;
  const [scope, filter] =
    party === undefined
      ? ["", []]
      : [
          `AND coalesce(f.party_id,v.party_id)=?
           AND NOT EXISTS(SELECT 1 FROM exclusion e WHERE e.item_id=f.item_id AND e.party_id=?)`,
          [party, party],
        ];
  // Someone who was seen once is no recurring person. A list of possible examples shows them as well.
  const recurring = input.queue === "groups" && input.unnamedOnly !== true ? "HAVING count(*)>1" : "";
  const found = yield* db.rows(
    S.Struct({ ...Entry.fields, file: S.NullOr(S.String), total: S.Int, totalFiles: S.Int }),
    `WITH ${suggestions}, listed AS MATERIALIZED (
      SELECT f.id,f.item_id,f.cluster,f.seconds,coalesce(f.party_id,v.party_id) party_id,
        CASE WHEN f.party_id IS NOT NULL THEN 2 WHEN v.party_id IS NOT NULL THEN 0 ELSE 1 END state
      FROM face_sample f LEFT JOIN visits v ON v.moment=f.id
      WHERE f.id=f.moment AND ${reviewable} AND ${queue === "ignored" ? ignored : `NOT ${ignored}`}
        ${queue === undefined ? "" : `AND ${queues[queue]}`} ${scope}
    ), sized AS (
      SELECT state,coalesce(party_id,cluster) name,party_id,count(*) size FROM listed GROUP BY 1,2 ${recurring}
    ), ordered AS (
      SELECT s.state,s.name,s.size,sum(s.size) OVER () total,sum(s.size) OVER (
        ORDER BY s.state,CASE WHEN s.state=1 THEN -s.size END,lower(p.name),s.name ROWS UNBOUNDED PRECEDING)-s.size before
      FROM sized s LEFT JOIN party p ON p.id=s.party_id
    ), shown AS MATERIALIZED (
      SELECT * FROM ordered WHERE before<? AND before+size>?
    ), placed AS (
      SELECT l.*,i.kind,g.size,g.total,
        g.before+row_number() OVER (PARTITION BY g.before ORDER BY i.kind,l.item_id,l.seconds,l.id) place
      FROM shown g CROSS JOIN listed l ON l.state=g.state AND coalesce(l.party_id,l.cluster)=g.name
        JOIN content i ON i.id=l.item_id
    ) SELECT b.id,b.item_id itemId,b.cluster groupId,b.party_id partyId,b.kind,b.seconds,f.score,c.value crop,
      f.approved reference,b.state=0 suggested,b.size groupTotal,b.total,
      (SELECT count(DISTINCT l.item_id) FROM listed l
        ${recurring === "" ? "" : "WHERE l.cluster IN (SELECT name FROM sized)"}) totalFiles,
      b.state=2 AND EXISTS(
        SELECT 1 FROM appearance a WHERE a.party_id=b.party_id AND a.item_id=b.item_id AND a.verdict='appears') confirmed,
      (SELECT o.path FROM occurrence o WHERE o.item_id=b.item_id AND ${current} ORDER BY o.saved DESC LIMIT 1) file
    FROM placed b JOIN face_sample f ON f.id=b.id JOIN face_crop c ON c.face_id=b.id
    WHERE b.place>? AND b.place<=? ORDER BY b.place`,
    ...filter,
    offset + (input.limit ?? 48),
    offset,
    offset,
    offset + faceLimit
  );
  const [first] = found;
  // The list became shorter than the place that someone asked for. Its counts are still wanted.
  if (first === undefined && offset > 0) return { ...(yield* page(db, { ...input, offset: 0, limit: 1 })), rows: [] };
  return {
    ...(yield* report(db)),
    total: first?.total ?? 0,
    totalFiles: first?.totalFiles ?? 0,
    rows: A.map(found, ({ total: _, totalFiles: __, file, ...row }) => ({ ...row, file: fileName(file ?? "") })),
  };
});

const Verdict = S.Struct({ party: S.String, item: S.String, version: S.Int });
const withdraw = Effect.fnUntraced(function* (db: Store, visits: string, { decision, answers }: FaceCommand) {
  const supported = yield* db.rows(
    Verdict,
    `SELECT DISTINCT s.party_id party,f.item_id item,s.answer_version version
    FROM face_support s JOIN face_sample f ON f.id=s.face_id WHERE s.face_id IN ${inVisits} ORDER BY 1,2,3`,
    visits
  );
  yield* db.exec(`DELETE FROM face_suggestion WHERE source_id IN ${inVisits}`, visits);
  yield* db.exec(`DELETE FROM face_suggestion WHERE face_id IN ${inVisits}`, visits);
  yield* db.exec(`DELETE FROM face_support WHERE face_id IN ${inVisits}`, visits);
  const unsupported: (typeof Verdict.Type)[] = [];
  for (const verdict of supported) {
    const { party, item, version } = verdict;
    const last = yield* db.number(
      `SELECT EXISTS(SELECT 1 FROM answer_version WHERE party_id=? AND item_id=? AND version=?)
        AND NOT EXISTS(SELECT 1 FROM face_support s JOIN face_sample f ON f.id=s.face_id
          WHERE s.party_id=? AND f.item_id=? AND s.answer_version=?) n`,
      party,
      item,
      version,
      party,
      item,
      version
    );
    if (last === 1) unsupported.push(verdict);
  }
  const present =
    unsupported.length > 0 ? yield* encodePartyJson(unsupported).pipe(Effect.flatMap(db.digest)) : undefined;
  if (present !== undefined && decision === undefined)
    return yield* PartyFailure.make({ code: "conflict", answers: present });
  // Versions only grow, so a choice that was made for older answers never fits the present ones.
  if (answers !== present) return yield* fail("changed");
  if (present === undefined || decision === "keep") return;
  for (const { party, item } of unsupported) {
    yield* db.exec("DELETE FROM appearance WHERE party_id=? AND item_id=?", party, item);
    yield* db.exec("UPDATE answer_version SET version=version+1 WHERE party_id=? AND item_id=?", party, item);
  }
  yield* db.advance();
});

const confirm = Effect.fnUntraced(function* (db: Store, id: string, item: string, party: string) {
  const verdict = yield* db.first(
    S.Struct({ verdict: S.String }),
    "SELECT verdict FROM appearance WHERE party_id=? AND item_id=?",
    party,
    item
  );
  if (verdict?.verdict === "absent") return yield* fail("conflict");
  if (verdict === undefined) {
    yield* db.exec("INSERT INTO appearance VALUES(?,?,'appears')", party, item);
    yield* db.exec(
      `INSERT INTO answer_version(party_id,item_id,version) VALUES(?,?,1)
      ON CONFLICT(party_id,item_id) DO UPDATE SET version=version+1`,
      party,
      item
    );
  } else {
    // An independent file judgment must survive later correction of a face.
    if (
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM face_support s JOIN face_sample f ON s.face_id=f.id
      JOIN answer_version v ON v.party_id=s.party_id AND v.item_id=f.item_id AND v.version=s.answer_version
      WHERE s.party_id=? AND f.item_id=?) n`,
        party,
        item
      )) === 0
    )
      return;
  }
  yield* db.exec(
    `INSERT OR REPLACE INTO face_support SELECT ?,party_id,version FROM answer_version WHERE party_id=? AND item_id=?`,
    id,
    party,
    item
  );
});

// Compare unit vectors inside SQLite so a library scan never sends embeddings to the renderer. The
// store registers face_similarity. Materialize the scores, or each pair is compared twice.
const match = (db: Store, scope: "b.id=?" | `a.id IN ${string}`, value: string) =>
  db.exec(
    `WITH scores AS MATERIALIZED (
    SELECT a.id face,b.id source,b.party_id party,face_similarity(y.value,x.value) cosine
    FROM face_sample b CROSS JOIN face_vector y ON y.face_id=b.id
      CROSS JOIN face_sample a CROSS JOIN face_vector x ON x.face_id=a.id
    WHERE ${scope} AND b.approved=1 AND b.party_id IS NOT NULL AND a.party_id IS NULL AND a.dismissed=0
      AND NOT EXISTS(SELECT 1 FROM face_rejection r WHERE r.face_id=a.id AND r.party_id=b.party_id)
  ) INSERT OR REPLACE INTO face_suggestion SELECT face,source,party,cosine FROM scores WHERE cosine>=0.45`,
    value
  );

// Take visits out of their groups. Those that shared a group stay together. New faces join a group
// through its representative, so the faces that stay behind need one of their own.
const regroup = Effect.fnUntraced(function* (db: Store, visits: string) {
  const groups = yield* db.rows(
    S.Struct({ cluster: S.String, lead: S.String }),
    `SELECT cluster,id lead FROM (
      SELECT cluster,id,row_number() OVER (PARTITION BY cluster ORDER BY score DESC,id) place
      FROM face_sample WHERE id IN (SELECT value FROM json_each(?))
    ) WHERE place=1`,
    visits
  );
  const others = "cluster=? AND moment NOT IN (SELECT value FROM json_each(?))";
  for (const { cluster, lead } of groups) {
    const rest = yield* db.first(
      TextId,
      `SELECT id FROM face_sample WHERE ${others} AND staging IS NULL ORDER BY id=cluster DESC,score DESC,id LIMIT 1`,
      cluster,
      visits
    );
    if (rest === undefined) continue;
    yield* db.exec(`UPDATE face_sample SET cluster=? WHERE ${others}`, rest.id, cluster, visits);
    yield* db.exec(
      "UPDATE face_sample SET cluster=? WHERE cluster=? AND moment IN (SELECT value FROM json_each(?))",
      lead,
      cluster,
      visits
    );
  }
});

const retry = "state='pending',reason=NULL,ticket=hex(randomblob(16))";
const deepen = Effect.fnUntraced(function* (db: Store, input: FaceCommand) {
  if (input.itemId !== undefined) {
    const video = yield* db.one(
      TextId,
      `SELECT i.id FROM content i JOIN occurrence o ON o.item_id=i.id
      WHERE i.id=? AND i.kind='video' AND i.sha IS NOT NULL AND ${current}
      AND NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha) LIMIT 1`,
      input.itemId
    );
    yield* db.exec("INSERT OR IGNORE INTO face_job(item_id,state,ticket) VALUES(?,'pending','')", video.id);
    yield* db.exec(`UPDATE face_job SET ${retry},deep=1 WHERE item_id=?`, video.id);
    return;
  }
  const ids = input.ids ?? [];
  if (ids.length === 0) return yield* fail("invalid");
  const chosen = yield* idList(ids);
  yield* db.exec(
    `UPDATE face_job SET ${retry},deep=1 WHERE item_id IN (
      SELECT f.item_id FROM face_sample f WHERE f.id IN (SELECT value FROM json_each(?)) AND ${reviewable})`,
    chosen
  );
  if ((yield* db.number("SELECT changes() n")) === 0) return yield* fail("missing");
});

const Visit = S.Struct({ id: S.String, item: S.String, party: S.NullOr(S.String) });
const decide = Effect.fnUntraced(function* (db: Store, input: FaceCommand) {
  const { action, from, partyId: target } = input;
  const ids = input.ids ?? [];
  if (ids.length === 0) return yield* fail("invalid");
  const chosen = yield* idList(ids);
  const gone = yield* db.number(
    `SELECT count(*) n FROM json_each(?) c WHERE NOT EXISTS(SELECT 1 FROM face_sample f WHERE f.id=c.value AND ${reviewable})`,
    chosen
  );
  if (gone > 0) return yield* fail("missing");
  if (target !== undefined) yield* db.one(TextId, "SELECT id FROM party WHERE id=? AND kind='person'", target);
  const found = yield* db.rows(
    Visit,
    `SELECT DISTINCT moment id,item_id item,party_id party FROM face_sample
    WHERE id IN (SELECT value FROM json_each(?))`,
    chosen
  );
  const visits = yield* idList(A.map(found, (visit) => visit.id));
  const inList = "face_id IN (SELECT value FROM json_each(?))";
  const aside = yield* db.number(`SELECT count(*) n FROM face_ignore WHERE ${inList}`, visits);
  // An ignored face has to come back before anyone can say who it is.
  if (aside !== (action === "restore" ? found.length : 0)) return yield* fail("changed");
  if (action === "restore") return yield* db.exec(`DELETE FROM face_ignore WHERE ${inList}`, visits);
  if (action === "ignore") {
    if (A.some(found, (visit) => visit.party !== null)) return yield* fail("changed");
    return yield* db.exec("INSERT INTO face_ignore SELECT value FROM json_each(?)", visits);
  }
  const remember = "INSERT OR IGNORE INTO face_rejection SELECT id";
  const clear = `DELETE FROM face_rejection WHERE party_id=? AND face_id IN ${inVisits}`;
  if (action === "reject") {
    if (target === undefined) return yield* fail("invalid");
    if (A.some(found, (visit) => visit.party !== null)) return yield* fail("changed");
    // A lookalike may still match a different party. Preserve the unnamed face.
    yield* db.exec(`DELETE FROM face_suggestion WHERE party_id=? AND face_id IN ${inVisits}`, target, visits);
    yield* db.exec(`${remember},? FROM face_sample WHERE id IN ${inVisits}`, target, visits);
    yield* regroup(db, visits);
    return;
  }
  if (action === "correct") {
    if (from !== undefined && A.some(found, (visit) => visit.party !== from)) return yield* fail("changed");
    yield* withdraw(db, visits, input);
    if (target === undefined)
      yield* db.exec(`${remember},party_id FROM face_sample WHERE party_id IS NOT NULL AND id IN ${inVisits}`, visits);
    else yield* db.exec(clear, target, visits);
    yield* db.exec(
      `UPDATE face_sample SET party_id=?,approved=0,dismissed=0 WHERE id IN ${inVisits}`,
      target ?? null,
      visits
    );
    yield* regroup(db, visits);
    // Another person's examples can fit a face that has just lost a wrong name.
    if (target === undefined) yield* match(db, `a.id IN ${inVisits}`, visits);
    return;
  }
  // Without a name in the command every visit must have one already.
  if (target === undefined && A.some(found, (visit) => visit.party === null)) return yield* fail("invalid");
  const party = target ?? found[0]?.party ?? null;
  if (party === null) return yield* fail("invalid");
  if (A.some(found, (visit) => visit.party !== null && visit.party !== party)) return yield* fail("changed");
  yield* db.exec(clear, party, visits);
  yield* db.exec(`DELETE FROM face_suggestion WHERE face_id IN ${inVisits}`, visits);
  yield* db.exec(`UPDATE face_sample SET party_id=? WHERE id IN ${inVisits}`, party, visits);
  if (action === "approve") {
    // Only the picture that a person has looked at becomes an example.
    yield* db.exec("UPDATE face_sample SET approved=1 WHERE id IN (SELECT value FROM json_each(?))", chosen);
    for (const id of ids) yield* match(db, "b.id=?", id);
  }
  if (action === "confirm") {
    const hidden = yield* db.number(
      `SELECT EXISTS(SELECT 1 FROM exclusion e JOIN face_sample f ON f.item_id=e.item_id
      WHERE e.party_id=? AND f.id IN (SELECT value FROM json_each(?))) n`,
      party,
      visits
    );
    if (hidden === 1) return yield* fail("conflict");
    for (const { id, item } of found) yield* confirm(db, id, item, party);
    yield* db.advance();
  }
});

/**
 * Apply one control or review atomically, including any dependent library verdicts. The answer
 * carries the counts. Only the list action also returns faces.
 *
 * **Example** (Read the first page without changing any verdicts)
 *
 * ```ts
 * import { faceCommand } from "./PartyFaces.js"
 * import type { Store } from "./PartyStore.js"
 * export const firstPage = (db: Store) => faceCommand(db, { action: "list", limit: 48 })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const faceCommand = Effect.fnUntraced(function* (db: Store, input: FaceCommand) {
  const { action } = input;
  if (action === "status") return yield* db.read(report(db));
  if (action === "list") return yield* db.read(page(db, input));
  return yield* db.write(
    Effect.gen(function* () {
      const { enabled } = yield* settings(db);
      if (!enabled && action !== "enable" && action !== "delete") return yield* fail("invalid");
      if (action === "enable") {
        const now = yield* Clock.currentTimeMillis;
        yield* db.exec("UPDATE face_settings SET enabled=1,paused=0,since=coalesce(since,?)", now);
        yield* db.exec("UPDATE face_job SET reason=NULL WHERE reason='engine'");
      } else if (action === "disable") {
        yield* db.exec("UPDATE face_settings SET enabled=0");
      } else if (action === "delete") {
        if (input.confirmed !== true) return yield* fail("invalid");
        yield* db.exec("DELETE FROM face_job");
        yield* db.exec("UPDATE face_settings SET enabled=0,paused=0,since=NULL");
        yield* db.exec(changed);
      } else if (action === "pause") {
        yield* db.exec("UPDATE face_settings SET paused=1");
      } else if (action === "resume") {
        yield* db.exec("UPDATE face_settings SET paused=0");
        yield* db.exec("UPDATE face_job SET reason=NULL WHERE reason='engine'");
      } else if (action === "scan") {
        yield* db.exec("UPDATE face_settings SET since=0");
        yield* db.exec(`UPDATE face_job SET ${retry} WHERE state='failed' AND ${present("face_job.item_id")}`);
      } else if (action === "deep") {
        yield* deepen(db, input);
      } else {
        yield* decide(db, input);
        yield* db.exec(changed);
      }
      return yield* report(db);
    })
  );
});

const encodeVector = S.encodeEffect(S.fromJsonString(vector));
const encodeBox = S.encodeEffect(S.fromJsonString(Detection.fields.box));

// Compared with the area that both boxes cover together, 0 for separate boxes and 1 for equal ones.
const overlap = (left: ReadonlyArray<number>, right: ReadonlyArray<number>) => {
  const [ax = 0, ay = 0, aw = 0, ah = 0] = left;
  const [bx = 0, by = 0, bw = 0, bh = 0] = right;
  const width = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
  const height = Math.min(ay + ah, by + bh) - Math.max(ay, by);
  if (width <= 0 || height <= 0) return 0;
  const shared = width * height;
  return shared / (aw * ah + bw * bh - shared);
};

// Frames of one face at most this far apart belong to one visit. The first scan looks every three seconds.
const visitGap = 3.5;

const Known = S.Struct({ box: S.fromJsonString(Detection.fields.box) });
const Place = S.Struct({ cluster: S.String, moment: S.String });
const insert = Effect.fnUntraced(function* (db: Store, job: typeof Job.Type, face: typeof Detection.Type) {
  const id = key();
  const box = yield* encodeBox(face.box).pipe(Effect.catch(() => fail("invalid")));
  const embedding = yield* encodeVector(face.embedding).pipe(Effect.catch(() => fail("invalid")));
  if (
    (yield* db.number(
      `SELECT EXISTS(SELECT 1 FROM face_job j JOIN occurrence o ON o.item_id=j.item_id
    JOIN face_settings p WHERE p.enabled=1 AND p.paused=0 AND j.ticket=? AND j.state='pending'
    AND o.path=? AND o.stamp=? AND ${current}) n`,
      job.ticket,
      job.path,
      job.stamp
    )) === 0
  )
    return yield* fail("cancelled");
  // A closer scan sees the frames of the first one again, with slightly different boxes.
  const known = yield* db.rows(
    Known,
    "SELECT box FROM face_sample WHERE item_id=? AND seconds BETWEEN ? AND ? AND staging IS NULL",
    job.id,
    face.seconds - 0.05,
    face.seconds + 0.05
  );
  if (A.some(known, (seen) => overlap(seen.box, face.box) >= 0.5)) return;
  yield* db.exec(
    `INSERT OR IGNORE INTO face_sample(id,item_id,seconds,box,score,cluster,moment,staging)
    VALUES(?,?,?,?,?,?,?,?)`,
    id,
    job.id,
    face.seconds,
    box,
    face.score,
    id,
    id,
    job.ticket
  );
  if ((yield* db.number("SELECT changes() n")) === 0) return;
  yield* db.exec("INSERT INTO face_crop VALUES(?,?)", id, face.crop);
  yield* db.exec("INSERT INTO face_vector VALUES(?,?)", id, embedding);
  // A closer scan sees more of the visits that are known already, also of those that someone has judged.
  // Such a frame belongs to the visit around it, even when it looks more like a face from another file.
  const visit = yield* db.first(
    Place,
    `WITH scores AS MATERIALIZED (
      SELECT f.id,f.cluster,f.moment,face_similarity(?,v.value) cosine
      FROM face_sample f CROSS JOIN face_vector v ON v.face_id=f.id
      WHERE f.item_id=? AND f.seconds BETWEEN ? AND ? AND (f.staging IS NULL OR f.moment<>f.id)
    ) SELECT cluster,moment FROM scores WHERE cosine>=0.60 AND NOT EXISTS(
      SELECT 1 FROM face_sample peer WHERE peer.moment=scores.moment AND peer.seconds BETWEEN ? AND ?
    ) ORDER BY cosine DESC,id LIMIT 1`,
    embedding,
    job.id,
    face.seconds - visitGap,
    face.seconds + visitGap,
    face.seconds - 0.05,
    face.seconds + 0.05
  );
  if (visit !== undefined) {
    yield* db.exec("UPDATE face_sample SET cluster=?,moment=? WHERE id=?", visit.cluster, visit.moment, id);
    return yield* match(db, "a.id IN (?)", id);
  }
  // Only a group representative participates. After splitting off a rejected example,
  // identical scores must favor the established group over a random singleton.
  // Grouping never assigns a named identity.
  const group = yield* db.first(
    TextId,
    `WITH scores AS MATERIALIZED (
      SELECT b.id,face_similarity(?,v.value) cosine FROM face_sample b CROSS JOIN face_vector v ON v.face_id=b.id
      WHERE b.id=b.cluster AND (b.staging IS NULL OR b.staging=?) AND b.dismissed=0 AND b.id<>?
    ) SELECT id FROM scores WHERE cosine>=0.60 AND NOT EXISTS(
      SELECT 1 FROM face_sample peer WHERE peer.item_id=? AND peer.seconds=? AND peer.cluster=scores.id
    ) ORDER BY cosine DESC,
      (SELECT count(*) FROM face_sample member WHERE member.cluster=scores.id AND member.dismissed=0) DESC,
      scores.id LIMIT 1`,
    embedding,
    job.ticket,
    id,
    job.id,
    face.seconds
  );
  if (group !== undefined) yield* db.exec("UPDATE face_sample SET cluster=? WHERE id=?", group.id, id);
  yield* match(db, "a.id IN (?)", id);
});

const Frame = S.Struct({
  id: S.String,
  seconds: S.Finite,
  score: S.Finite,
  cluster: S.String,
  moment: S.String,
  published: bit,
});
/** Show the faces of a finished job. Each visit gets its best frame as lead, or joins one that is known already. */
const publish = Effect.fnUntraced(function* (db: Store, job: typeof Job.Type) {
  const frames = yield* db.rows(
    Frame,
    `SELECT id,seconds,score,cluster,moment,staging IS NULL published FROM face_sample
    WHERE item_id=? ORDER BY cluster,seconds,id`,
    job.id
  );
  const visits: Array<{ lead: string | null; added: Array<typeof Frame.Type> }> = [];
  let previous: typeof Frame.Type | undefined;
  let visit: (typeof visits)[number] | undefined;
  for (const frame of frames) {
    // A new frame has a lead already when it was found in the middle of a known visit.
    const lead = frame.published || frame.moment !== frame.id ? frame.moment : null;
    const continues = previous?.cluster === frame.cluster && frame.seconds - previous.seconds <= visitGap;
    if (visit === undefined || !continues || (lead !== null && visit.lead !== null && lead !== visit.lead)) {
      visit = { lead, added: [] };
      visits.push(visit);
    }
    visit.lead ??= lead;
    if (!frame.published) visit.added.push(frame);
    previous = frame;
  }
  for (const { lead, added } of visits) {
    const [first, ...others] = added;
    if (first === undefined) continue;
    const best = A.reduce(others, first, (top, frame) => (frame.score > top.score ? frame : top));
    const ids = yield* idList(A.map(added, (frame) => frame.id));
    yield* db.exec(
      "UPDATE face_sample SET staging=NULL,moment=? WHERE id IN (SELECT value FROM json_each(?))",
      lead ?? best.id,
      ids
    );
    if (lead === null) continue;
    // The earlier answers were about this visit, so they hold for its new frames too.
    yield* db.exec(
      `UPDATE face_sample SET party_id=(SELECT party_id FROM face_sample WHERE id=?)
      WHERE id IN (SELECT value FROM json_each(?))`,
      lead,
      ids
    );
    yield* db.exec(
      `INSERT OR IGNORE INTO face_rejection
      SELECT f.value,r.party_id FROM json_each(?) f JOIN face_rejection r ON r.face_id=?`,
      ids,
      lead
    );
    yield* db.exec(
      `DELETE FROM face_suggestion WHERE face_id IN (SELECT value FROM json_each(?)) AND (
        EXISTS(SELECT 1 FROM face_rejection r WHERE r.face_id=face_suggestion.face_id AND r.party_id=face_suggestion.party_id)
        OR EXISTS(SELECT 1 FROM face_sample f WHERE f.id=face_suggestion.face_id AND f.party_id IS NOT NULL))`,
      ids
    );
  }
  yield* db.exec("UPDATE face_job SET state='complete',reason=NULL WHERE ticket=?", job.ticket);
  if (A.some(frames, (frame) => !frame.published)) yield* db.exec(changed);
});

/**
 * Admit only verified, available content. One job per content identity across paths.
 *
 * **Example** (Admit newly verified local content)
 *
 * ```ts
 * import { queueFaces } from "./PartyFaces.js"
 * import type { Store } from "./PartyStore.js"
 * export const admit = (db: Store) => queueFaces(db)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const queueFaces = (db: Store) =>
  db.exec(`INSERT OR IGNORE INTO face_job(item_id,state,ticket)
  SELECT i.id,'pending',hex(randomblob(16)) FROM face_settings p JOIN content i JOIN occurrence o ON o.item_id=i.id
  WHERE p.enabled=1 AND o.saved>=p.since AND ${current} AND i.kind IN ('image','video') AND i.sha IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha)`);

/**
 * Run a single bounded stream. A cancelled job stays pending and replays idempotently.
 *
 * **Example** (Process one job with the current file stamp)
 *
 * ```ts
 * import { processFaceJob } from "./PartyFaces.js"
 * import type { Store } from "./PartyStore.js"
 * import type { FaceDriver } from "./PartyFaces.js"
 * export const next = (db: Store) => (driver: FaceDriver) => (inspect: Parameters<typeof processFaceJob>[2]) =>
 *   processFaceJob(db, driver, inspect)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const processFaceJob = Effect.fnUntraced(function* (
  db: Store,
  driver: FaceDriver,
  inspect: (path: string) => Effect.Effect<string | null>
) {
  const job = yield* db.first(
    Job,
    `SELECT j.item_id id,o.path,o.stamp,j.ticket,j.deep,i.kind FROM face_settings p
    JOIN face_job j JOIN content i ON i.id=j.item_id JOIN occurrence o ON o.item_id=i.id
    WHERE p.enabled=1 AND p.paused=0 AND j.state='pending' AND ${current}
    ORDER BY j.deep DESC,o.saved DESC LIMIT 1`
  );
  if (job === undefined) return false;
  // A partial stream is never reviewable. Keep previously published samples during deep scans.
  const discard = db.exec("DELETE FROM face_sample WHERE item_id=? AND staging IS NOT NULL", job.id);
  const failed = (reason: FaceReason) =>
    db.exec("UPDATE face_job SET state='failed',reason=? WHERE ticket=?", reason, job.ticket);
  const run = Effect.gen(function* () {
    yield* discard;
    if ((yield* inspect(job.path)) !== job.stamp) return yield* fail("changed");
    yield* driver.detect(job).pipe(Stream.runForEach((face) => db.write(insert(db, job, face))));
    if ((yield* inspect(job.path)) !== job.stamp) return yield* fail("changed");
    yield* db.write(
      Effect.gen(function* () {
        if (
          (yield* db.number(
            "SELECT EXISTS(SELECT 1 FROM face_job j JOIN face_settings p WHERE j.ticket=? AND p.enabled=1 AND p.paused=0) n",
            job.ticket
          )) === 0
        )
          return yield* fail("cancelled");
        yield* publish(db, job);
      })
    );
  });
  yield* run.pipe(
    Effect.onError(() => discard.pipe(Effect.ignore)),
    Effect.catch((problem) => {
      if (problem._tag === "FaceProblem") {
        // Without a working engine every file would fail. Wait for a person to repair it and resume. When this
        // attempt was replaced while it ran, the new one finds out by itself.
        return problem.reason === "engine"
          ? db.write(
              Effect.andThen(
                db.exec("UPDATE face_job SET reason='engine' WHERE ticket=?", job.ticket),
                db.exec(
                  "UPDATE face_settings SET paused=1 WHERE EXISTS(SELECT 1 FROM face_job WHERE ticket=?)",
                  job.ticket
                )
              )
            )
          : failed(problem.reason);
      }
      return problem.code === "cancelled" ? Effect.void : failed(problem.code === "changed" ? "changed" : "unknown");
    })
  );
  return true;
});

/**
 * Resolve by face identity and recheck the recorded version before playback.
 *
 * **Example** (Verify an observation before opening the player)
 *
 * ```ts
 * import { faceMedia } from "./PartyFaces.js"
 * import type { Store } from "./PartyStore.js"
 * import type { FaceDriver } from "./PartyFaces.js"
 * export const open = (db: Store) => (driver: FaceDriver) => (inspect: Parameters<typeof faceMedia>[3]) =>
 *   faceMedia(db, "visit-1", driver, inspect)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const faceMedia = Effect.fnUntraced(function* (
  db: Store,
  id: string,
  driver: FaceDriver,
  inspect: (path: string) => Effect.Effect<string | null>
) {
  const row = yield* db.one(
    S.Struct({
      ...Known.fields,
      item: S.String,
      path: S.String,
      stamp: S.String,
      seconds: S.Finite,
      kind: Job.fields.kind,
    }),
    `SELECT f.item_id item,f.box,o.path,o.stamp,f.seconds,i.kind FROM face_sample f JOIN content i ON i.id=f.item_id
    JOIN occurrence o ON o.item_id=i.id WHERE f.id=? AND f.staging IS NULL AND ${current} LIMIT 1`,
    id
  );
  if ((yield* inspect(row.path)) !== row.stamp) return yield* fail("changed");
  const sources = yield* db.rows(
    Origin,
    `SELECT DISTINCT a.site,a.handle account,s.listing FROM occurrence o
    JOIN observation s ON s.occurrence_id=o.id JOIN account a ON a.id=s.observed_id
    WHERE o.item_id=? AND s.state IN ('supported','attached') ORDER BY 1,2,3 LIMIT 3`,
    row.item
  );
  return {
    url: driver.url(row.path),
    seconds: row.seconds,
    kind: row.kind,
    ...(row.kind === "image" ? { box: row.box } : {}),
    sources,
  };
});
