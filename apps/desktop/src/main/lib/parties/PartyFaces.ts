import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import { FaceRow } from "../../../shared/PartyFaces.model.js";
import { fail, key, TextId } from "./PartyStore.js";
import type { PartyFailure } from "../../../shared/Parties.model.js";
import type { FaceCommand, FacePage } from "../../../shared/PartyFaces.model.js";
import type { Store } from "./PartyStore.js";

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
 * Only the desktop host can supply a worker or turn a verified path into a media URL.
 *
 * @category services
 * @since 0.0.0
 */
export interface FaceDriver {
  readonly detect: (job: typeof Job.Type) => Stream.Stream<typeof Detection.Type, PartyFailure>;
  readonly url: (path: string) => string;
}
const Settings = S.Struct({ enabled: bit, paused: bit, revision: S.Int });
const Entry = S.Struct({ ...FaceRow.fields, reference: bit, confirmed: bit, suggested: bit });
const current = "o.available=1 AND o.current=1";
// Keep weak comparisons only as evidence of ambiguity. A competing person or a
// second plausible face in the same frame makes the observation manual-only.
const candidates = `WITH candidates AS (
  SELECT face_id, min(party_id) party_id FROM face_suggestion
  GROUP BY face_id HAVING min(party_id)=max(party_id) AND max(similarity)>=0.60
), suggestions AS (
  SELECT c.face_id,c.party_id FROM candidates c JOIN face_sample sample ON sample.id=c.face_id
  WHERE sample.staging IS NULL AND NOT EXISTS (
    SELECT 1 FROM face_sample peer
    WHERE peer.item_id=sample.item_id AND peer.seconds=sample.seconds AND peer.id<>sample.id
      AND peer.staging IS NULL AND (peer.party_id=c.party_id OR EXISTS(
        SELECT 1 FROM face_suggestion other WHERE other.face_id=peer.id AND other.party_id=c.party_id))
  )
)`;
const available = `FROM face_sample f JOIN content i ON i.id=f.item_id
  LEFT JOIN suggestions s ON s.face_id=f.id
  WHERE f.staging IS NULL AND f.dismissed=0 AND EXISTS(SELECT 1 FROM occurrence o WHERE o.item_id=f.item_id AND ${current})`;
const ignored = "EXISTS(SELECT 1 FROM face_ignore g WHERE g.face_id=f.id)";
const visible = `${available} AND NOT ${ignored}`;
const unnamed = `${visible} AND f.party_id IS NULL AND s.party_id IS NULL`;
const confirmed =
  "EXISTS(SELECT 1 FROM appearance a WHERE a.party_id=f.party_id AND a.item_id=f.item_id AND a.verdict='appears')";
const byParty = "AND (? IS NULL OR coalesce(f.party_id,s.party_id)=?)";
const queues = {
  unassigned: `${visible} AND f.party_id IS NULL`,
  // A group recurs when two or more of its faces are still unnamed and in review.
  groups: `${unnamed} AND f.cluster IN (SELECT f.cluster ${unnamed} GROUP BY f.cluster HAVING count(*)>1)`,
  suggestions: `${visible} AND f.party_id IS NULL AND s.party_id IS NOT NULL ${byParty}`,
  ignored: `${available} AND ${ignored} ${byParty}`,
  confirmed: `${visible} AND ${confirmed} ${byParty}`,
  references: `${visible} AND f.approved=1 ${byParty}`,
};
const select = (input: FaceCommand) => {
  const party = input.partyId ?? null;
  const { queue } = input;
  if (queue === "unassigned" || queue === "groups") return { source: queues[queue], filter: [] };
  if (queue !== undefined) return { source: queues[queue], filter: [party, party] };
  if (input.unnamedOnly === true) return { source: unnamed, filter: [] };
  return { source: `${visible} ${byParty}`, filter: [party, party] };
};
const changed = "UPDATE face_settings SET revision=revision+1";
const settings = (db: Store) => db.one(Settings, "SELECT enabled,paused,revision FROM face_settings");

const page = Effect.fnUntraced(function* (db: Store, input: FaceCommand): Effect.fn.Return<FacePage, PartyFailure> {
  const state = yield* settings(db);
  const { source, filter } = select(input);
  const counts = yield* db.one(
    S.Struct({ completed: S.Int, pending: S.Int, failed: S.Int }),
    "SELECT count(*) FILTER(WHERE state='complete') completed,count(*) FILTER(WHERE state='pending') pending,count(*) FILTER(WHERE state='failed') failed FROM face_job"
  );
  const rows = yield* db.rows(
    Entry,
    `${candidates} SELECT f.id,f.item_id itemId,f.cluster groupId,
    coalesce(f.party_id,s.party_id) partyId,i.kind,f.seconds,
    f.score,f.crop,f.approved reference,
    ${confirmed} confirmed,
    (f.party_id IS NULL AND s.party_id IS NOT NULL) suggested
    ${source} ORDER BY f.cluster,f.item_id,f.seconds,f.id LIMIT ? OFFSET ?`,
    ...filter,
    input.limit ?? 48,
    input.offset ?? 0
  );
  const totals = yield* db.one(
    S.Struct({ total: S.Int, totalFiles: S.Int }),
    `${candidates} SELECT count(*) total,count(DISTINCT f.item_id) totalFiles ${source}`,
    ...filter
  );
  return { ...state, ...counts, ...totals, rows, error: counts.failed > 0 ? "inference" : null };
});

const Subject = S.Struct({
  id: S.String,
  item: S.String,
  party: S.NullOr(S.String),
  version: S.NullOr(S.Int),
  ignored: bit,
});
const withdraw = Effect.fnUntraced(function* (db: Store, face: typeof Subject.Type, input: FaceCommand) {
  yield* db.exec("DELETE FROM face_suggestion WHERE source_id=? OR face_id=?", face.id, face.id);
  yield* db.exec("DELETE FROM face_support WHERE face_id=?", face.id);
  if (face.version === null || face.party === null) return;
  const args = [face.party, face.item, face.version];
  if (
    (yield* db.number(
      `SELECT EXISTS(SELECT 1 FROM face_support s JOIN face_sample f ON f.id=s.face_id
    WHERE s.party_id=? AND f.item_id=? AND s.answer_version=?) n`,
      ...args
    )) === 1
  )
    return;
  if (
    (yield* db.number(
      "SELECT EXISTS(SELECT 1 FROM answer_version WHERE party_id=? AND item_id=? AND version=?) n",
      ...args
    )) === 0
  )
    return;
  if (input.decision === undefined) return yield* fail("conflict");
  if (input.decision === "review") {
    yield* db.exec("DELETE FROM appearance WHERE party_id=? AND item_id=?", face.party, face.item);
    yield* db.exec("UPDATE answer_version SET version=version+1 WHERE party_id=? AND item_id=?", face.party, face.item);
    yield* db.advance();
  }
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

// Compare unit vectors in SQLite so a library scan never sends embeddings to the renderer.
const similarity = `(SELECT sum(x.value*json_extract(b.vector,'$['||x.key||']')) FROM json_each(a.vector) x)`;
const match = (db: Store, id: string, reference: boolean) =>
  db.exec(
    `INSERT OR REPLACE INTO face_suggestion
  SELECT a.id,b.id,b.party_id,${similarity} AS cosine FROM face_sample a JOIN face_sample b ON b.approved=1
  WHERE ${reference ? "b.id" : "a.id"}=? AND a.party_id IS NULL AND a.dismissed=0 AND b.party_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM face_rejection r WHERE r.face_id=a.id AND r.party_id=b.party_id)
    AND cosine>=0.45`,
    id
  );

const review = Effect.fnUntraced(function* (db: Store, input: FaceCommand) {
  if (input.action === "deep" && input.itemId !== undefined) {
    const video = yield* db.one(
      TextId,
      `SELECT i.id FROM content i JOIN occurrence o ON o.item_id=i.id
      WHERE i.id=? AND i.kind='video' AND i.sha IS NOT NULL AND ${current}
      AND NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha) LIMIT 1`,
      input.itemId
    );
    yield* db.exec(
      `INSERT INTO face_job(item_id,state,deep,ticket) VALUES(?,'pending',1,?)
      ON CONFLICT(item_id) DO UPDATE SET state='pending',deep=1,ticket=excluded.ticket`,
      video.id,
      key()
    );
    return;
  }
  const ids = A.dedupe(input.ids ?? []);
  if (ids.length === 0) return yield* fail("invalid");
  const target = input.partyId;
  if (target !== undefined) yield* db.one(TextId, "SELECT id FROM party WHERE id=? AND kind='person'", target);
  for (const id of ids) {
    const face = yield* db.one(
      Subject,
      `SELECT f.id,f.item_id item,f.party_id party,s.answer_version version,${ignored} ignored
      FROM face_sample f LEFT JOIN face_support s ON s.face_id=f.id WHERE f.id=? AND f.staging IS NULL AND f.dismissed=0
      AND EXISTS(SELECT 1 FROM occurrence o WHERE o.item_id=f.item_id AND ${current})`,
      id
    );
    if (input.action === "deep") {
      yield* db.exec("UPDATE face_job SET deep=1,state='pending',ticket=? WHERE item_id=?", key(), face.item);
      continue;
    }
    if (input.action === "ignore" || input.action === "restore") {
      // Only review visibility changes. The group, suggestions and rejections stay for a later restore.
      if (face.party !== null || face.ignored !== (input.action === "restore")) return yield* fail("invalid");
      yield* db.exec(
        face.ignored ? "DELETE FROM face_ignore WHERE face_id=?" : "INSERT INTO face_ignore VALUES(?)",
        id
      );
      continue;
    }
    if (face.ignored) return yield* fail("invalid");
    if (input.action === "reject") {
      if (target === undefined || face.party !== null) return yield* fail("invalid");
      // A lookalike may still match a different party. Preserve the unnamed face.
      yield* db.exec("DELETE FROM face_suggestion WHERE face_id=? AND party_id=?", id, target);
      yield* db.exec("INSERT OR IGNORE INTO face_rejection VALUES(?,?)", id, target);
      yield* db.exec("UPDATE face_sample SET cluster=? WHERE id=?", id, id);
      continue;
    }
    if (input.action === "correct") {
      yield* withdraw(db, face, input);
      yield* db.exec(
        "UPDATE face_sample SET party_id=?,approved=0,dismissed=?,cluster=? WHERE id=?",
        target ?? null,
        0,
        id,
        id
      );
      continue;
    }
    const party = target ?? face.party;
    if (party === null || (face.party !== null && face.party !== party)) return yield* fail("invalid");
    yield* db.exec("DELETE FROM face_rejection WHERE face_id=? AND party_id=?", id, party);
    yield* db.exec("UPDATE face_sample SET party_id=? WHERE id=?", party, id);
    yield* db.exec("DELETE FROM face_suggestion WHERE face_id=?", id);
    if (input.action === "approve") {
      yield* db.exec("UPDATE face_sample SET approved=1 WHERE id=?", id);
      yield* match(db, id, true);
    }
    if (input.action === "confirm") yield* confirm(db, id, face.item, party);
  }
  if (input.action === "confirm") yield* db.advance();
});

/**
 * Apply one review atomically, including any dependent library verdicts.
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
  if (input.action === "list") return yield* db.read(page(db, input));
  return yield* db.write(
    Effect.gen(function* () {
      const before = yield* settings(db);
      if (input.revision !== before.revision) return yield* fail("changed");
      if (!before.enabled && input.action !== "enable" && input.action !== "delete") return yield* fail("invalid");
      if (input.action === "enable") {
        const now = yield* Clock.currentTimeMillis;
        yield* db.exec("UPDATE face_settings SET enabled=1,paused=0,since=coalesce(since,?)", now);
      } else if (input.action === "disable") {
        yield* db.exec("UPDATE face_settings SET enabled=0");
      } else if (input.action === "delete") {
        if (input.confirmed !== true) return yield* fail("invalid");
        yield* db.exec("DELETE FROM face_job");
        yield* db.exec("UPDATE face_settings SET enabled=0,paused=0,since=NULL");
      } else if (input.action === "pause" || input.action === "resume") {
        yield* db.exec("UPDATE face_settings SET paused=?", input.action === "pause" ? 1 : 0);
      } else if (input.action === "scan") {
        if (!before.enabled) return yield* fail("invalid");
        yield* db.exec("UPDATE face_settings SET since=0");
        yield* db.exec("UPDATE face_job SET state='pending',ticket=hex(randomblob(16)) WHERE state='failed'");
      } else {
        yield* review(db, input);
      }
      yield* db.exec(changed);
      return yield* page(db, input);
    })
  );
});

const encodeVector = S.encodeEffect(S.fromJsonString(vector));
const encodeBox = S.encodeEffect(S.fromJsonString(Detection.fields.box));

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
  yield* db.exec(
    `INSERT OR IGNORE INTO face_sample(id,item_id,seconds,box,score,crop,vector,cluster,staging)
    VALUES(?,?,?,?,?,?,?,?,?)`,
    id,
    job.id,
    face.seconds,
    box,
    face.score,
    face.crop,
    embedding,
    id,
    job.ticket
  );
  if ((yield* db.number("SELECT changes() n")) === 0) return;
  // Only a group representative participates. Grouping never assigns a named identity.
  const group = yield* db.first(
    TextId,
    `SELECT b.cluster id,${similarity} cosine FROM face_sample a
    JOIN face_sample b ON b.id=b.cluster AND (b.staging IS NULL OR b.staging=a.staging) AND b.dismissed=0 AND b.id<>a.id
    WHERE a.id=? AND cosine>=0.60 AND NOT EXISTS(
      SELECT 1 FROM face_sample peer WHERE peer.item_id=a.item_id AND peer.seconds=a.seconds AND peer.cluster=b.cluster
    ) ORDER BY cosine DESC LIMIT 1`,
    id
  );
  if (group !== undefined) yield* db.exec("UPDATE face_sample SET cluster=? WHERE id=?", group.id, id);
  yield* match(db, id, false);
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
        yield* db.exec("UPDATE face_sample SET staging=NULL WHERE staging=?", job.ticket);
        yield* db.exec("UPDATE face_job SET state='complete' WHERE ticket=?", job.ticket);
        yield* db.exec(changed);
      })
    );
  });
  yield* run.pipe(
    Effect.onError(() => discard.pipe(Effect.ignore)),
    Effect.catch((e) =>
      e.code === "cancelled" ? Effect.void : db.exec("UPDATE face_job SET state='failed' WHERE ticket=?", job.ticket)
    )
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
    S.Struct({ path: S.String, stamp: S.String, seconds: S.Finite, kind: Job.fields.kind }),
    `SELECT o.path,o.stamp,f.seconds,i.kind FROM face_sample f JOIN content i ON i.id=f.item_id
    JOIN occurrence o ON o.item_id=i.id WHERE f.id=? AND f.staging IS NULL AND ${current} LIMIT 1`,
    id
  );
  if ((yield* inspect(row.path)) !== row.stamp) return yield* fail("changed");
  return { url: driver.url(row.path), seconds: row.seconds, kind: row.kind };
});
