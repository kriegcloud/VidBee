import { emptyStreak, streakAfterFailure } from "@vidbee/downloader-core/DownloadFailure.model";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as M from "../../../shared/Parties.model.js";
import { checkCandidate } from "./PartyDownloadCandidates.js";
import { checkDownloads } from "./PartyDownloadChecks.js";
import { confirmPlan, finishBatch, nextTurn, reserved, SavedCandidate, stagePlan } from "./PartyDownloadPlan.js";
import { listBatches, readBatch } from "./PartyDownloadSummary.js";
import { encodePartyJson, fail, key, logFailure, TextId } from "./PartyStore.js";
import { partyUpdateFiles } from "./PartyUpdateFiles.js";
import type { FailureStreak } from "@vidbee/downloader-core/DownloadFailure.model";
import type { DownloadPort, Outcome } from "./PartyDownloadPort.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { PartyServices } from "./PartyServices.js";
import type { Store } from "./PartyStore.js";

/**
 * A queue adapter that can give every preview its own reader of inventories, volumes and settings.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadSource extends DownloadPort {
  /** Open the reader of one preview. It keeps what it has read only for that preview. */
  readonly begin?: () => DownloadPort["prepare"];
}

const windowSize = 4;
const Active = S.Struct({ batch: S.String, task: S.String });
const Running = S.Struct({ ...Active.fields, site: S.String });
const SourcePart = S.Struct({ listing: S.String, profile: S.String, site: S.String });
const Item = S.Struct({
  ...Active.fields,
  retry: S.Int,
  files: S.NullOr(S.Int),
  gallery: S.Int,
  fixed: S.Int,
  candidate: SavedCandidate,
  target: S.fromJsonString(S.Struct({ path: S.String, free: S.NullOr(S.Int), volume: S.String })),
});

const change = Effect.fnUntraced(function* (db: Store, { id, action, partyId }: M.Request<"ControlDownloads">) {
  const batch = yield* readBatch(db, id);
  if (partyId !== undefined) {
    if (!A.some(batch.parties, (party) => party.partyId === partyId)) return yield* fail("missing");
    // An action always covers the whole batch, so one party cannot decide it for the others.
    if (batch.shared) return yield* fail("conflict");
  }
  let changed = true;
  if (action === "cancel" && (batch.phase === "paused" || batch.phase === "running")) {
    yield* db.exec("UPDATE download_batch SET phase='cancelled',reason=NULL WHERE id=?", id);
    yield* db.exec("UPDATE download_item SET state='skipped',reason='cancelled' WHERE batch=? AND state='pending'", id);
  } else if (action === "pause" && batch.phase === "running") {
    yield* db.exec("UPDATE download_batch SET phase='paused',reason=NULL WHERE id=?", id);
  } else if (
    (action === "resume" && batch.phase === "paused") ||
    (action === "retry" && batch.failed > 0 && batch.phase !== "cancelled")
  ) {
    if (action === "retry")
      yield* db.exec(
        `UPDATE download_item SET retry=1,state=CASE WHEN ${reserved} THEN 'skipped' ELSE 'pending' END,
        reason=CASE WHEN ${reserved} THEN 'duplicate' END
      WHERE batch=? AND state='failed'`,
        id
      );
    yield* db.exec(`UPDATE download_batch SET phase='running',reason=NULL,turn=${nextTurn} WHERE id=?`, id);
    yield* finishBatch(db, id);
  } else changed = false;
  const result: M.DownloadBatch = { ...(yield* readBatch(db, id)), changed };
  return result;
});

/** A cancelled batch never goes on. An item that still waited in it would keep its post from every later batch. */
const skipCancelled = (db: Store) =>
  db.exec(
    `UPDATE download_item SET state='skipped',reason='cancelled' WHERE state='pending' AND batch IN (
    SELECT id FROM download_batch WHERE phase='cancelled')`
  );

const settle = Effect.fnUntraced(function* (
  db: Store,
  { task, batch }: typeof Active.Type,
  outcome: Outcome,
  polled: boolean,
  repeated: boolean
) {
  if (outcome === "queued") return;
  const settled = outcome === "completed" || outcome === "failed" || outcome === "skipped";
  // A vanished queue task may already have written files. Only explicit retry can re-admit it. One that waits after
  // repeated failures is still in the queue, so the batch goes on with it.
  const state = settled ? outcome : polled && outcome !== "repeated" ? "failed" : "pending";
  yield* db.exec(
    "UPDATE download_item SET state=?,reason=?,checked=? WHERE task=?",
    state,
    outcome === "skipped" ? "stopped" : null,
    outcome === "completed" ? "waiting" : null,
    task
  );
  yield* skipCancelled(db);
  if (!settled || repeated)
    yield* db.exec(
      "UPDATE download_batch SET phase='paused',reason=? WHERE id=? AND phase='running'",
      repeated ? "repeated" : polled && outcome === "unavailable" ? "interrupted" : outcome,
      batch
    );
  yield* finishBatch(db, batch);
});

/** Leave a download out of its batch and say why. The other downloads go on. */
const leaveOut = Effect.fnUntraced(function* (
  db: Store,
  { task, batch }: typeof Active.Type,
  reason: "present" | M.DownloadReason
) {
  yield* db.exec("UPDATE download_item SET state='skipped',reason=? WHERE task=?", reason, task);
  yield* finishBatch(db, batch);
});
const isReason = S.is(S.Union([S.Literal("present"), M.DownloadReason]));

/** Failures of each site in a batch since its last finished download. They live in memory, as the queue's own do. */
type Streaks = MutableHashMap.MutableHashMap<string, HashMap.HashMap<string, FailureStreak>>;

/** Count one more result of a site. True when so many failed for one reason that the batch has to wait. */
const countResult = (
  streaks: Streaks,
  { batch, site, task }: typeof Running.Type,
  outcome: Outcome,
  port: DownloadPort
): boolean => {
  const cause = outcome === "failed" ? port.cause(task) : Option.none();
  if (outcome !== "completed" && Option.isNone(cause)) return false;
  const sites = Option.getOrElse(MutableHashMap.get(streaks, batch), () => HashMap.empty<string, FailureStreak>());
  const previous = Option.getOrElse(HashMap.get(sites, site), () => emptyStreak);
  const streak = Option.match(cause, {
    onNone: () => emptyStreak,
    onSome: (latest) => streakAfterFailure(previous, latest),
  });
  MutableHashMap.set(streaks, batch, HashMap.set(sites, site, streak));
  return streak.tripped !== null;
};

const reconcile = Effect.fnUntraced(function* (db: Store, port: DownloadPort, streaks: Streaks) {
  let active = 0;
  const running = yield* db.rows(
    Running,
    "SELECT task,batch,candidate->>'$.site' site FROM download_item WHERE state='active' ORDER BY rowid"
  );
  for (const row of running) {
    const outcome = port.status(row.task);
    if (outcome === "queued") active++;
    else yield* db.write(settle(db, row, outcome, true, countResult(streaks, row, outcome, port)));
  }
  return active;
});

const claim = Effect.fnUntraced(function* (db: Store) {
  const batch = yield* db.first(
    TextId,
    `SELECT id FROM download_batch b WHERE phase='running' AND EXISTS(
    SELECT 1 FROM download_item WHERE batch=b.id AND state='pending') ORDER BY turn,created,id LIMIT 1`
  );
  if (batch === undefined) return;
  const item = yield* db.one(
    Item,
    // A new approval covers the exact previewed folder. Only legacy batches followed party folder edits.
    `SELECT batch,task,candidate,target,retry,files,gallery,
      (SELECT tracked FROM download_batch WHERE id=batch) fixed FROM download_item
    WHERE batch=? AND state='pending' ORDER BY round,rowid LIMIT 1`,
    batch.id
  );
  yield* db.exec(`UPDATE download_batch SET turn=${nextTurn} WHERE id=?`, batch.id);
  yield* db.exec("UPDATE download_item SET state='active' WHERE task=?", item.task);
  return item;
});

/**
 * Persist reviewed selections and rotate between running batches and accounts.
 * Commands and ticks run one at a time. A preview joins them only to save its result, so a slow drive holds up
 * neither running batches nor their controls. Commit the task identity before calling the queue.
 *
 * **Example** (Discard approvals when a store closes)
 * ```ts
 * import { makeDownloadBatches } from "./PartyDownloadBatches.js"
 * export const close = (port: Parameters<typeof makeDownloadBatches>[0]) => makeDownloadBatches(port).clear
 * ```
 * @category services
 * @since 0.0.0
 */
export const makeDownloadBatches = (port: DownloadSource) => {
  const admissions = Semaphore.makeUnsafe(1);
  let session = key();
  let known = HashMap.empty<string, M.DownloadBatch["phase"]>();
  const phases = Effect.fnUntraced(function* (db: Store) {
    const rows: ReadonlyArray<Pick<M.DownloadBatch, "id" | "phase">> = yield* db.rows(
      S.Struct({ id: S.String, phase: M.DownloadBatch.fields.phase }),
      "SELECT id,phase FROM download_batch WHERE phase<>'preview'"
    );
    return HashMap.fromIterable(
      A.map(rows, ({ id, phase }): readonly [string, M.DownloadBatch["phase"]] => [id, phase])
    );
  });
  // Phases change in several statements, so compare them afterwards. A failed look must not fail the command.
  const announce = (db: Store) =>
    phases(db).pipe(
      Effect.map((now) => {
        const before = known;
        known = now;
        for (const [id, phase] of now)
          if (Option.getOrNull(HashMap.get(before, id)) !== phase) port.changed?.(id, phase);
      }),
      Effect.ignore
    );
  const streaks: Streaks = MutableHashMap.empty();
  const clear = () => {
    MutableHashMap.clear(streaks);
    session = key();
  };
  const preview = (
    app: PartyServices,
    scope: M.DownloadScope,
    client: number
  ): Effect.Effect<M.DownloadPreview, M.PartyFailure> =>
    Effect.suspend(() =>
      stagePlan({ app, scope, client, session, inspect: port.begin?.() ?? port.prepare, admissions })
    );
  const start = (app: PartyServices, input: M.Request<"StartDownloads">, client: number) =>
    app.db.write(confirmPlan(app.db, input, client, session)).pipe(
      Effect.tap(() => announce(app.db)),
      admissions.withPermit
    );
  const control = Effect.fnUntraced(function* (app: PartyServices, input: M.Request<"ControlDownloads">) {
    const batch = yield* app.db.write(change(app.db, input));
    yield* announce(app.db);
    // Whoever goes on with a batch gives its sites a new count, here and in the queue.
    MutableHashMap.remove(streaks, input.id);
    if (port.startOver !== undefined && batch.changed === true && batch.phase === "running") {
      // The queue counts by the posts it holds. After a stop those are often only the failed ones.
      const open = yield* app.db.rows(
        TextId,
        "SELECT task id FROM download_item WHERE batch=? AND state IN ('pending','active','failed')",
        input.id
      );
      yield* port.startOver(A.map(open, (item) => item.id));
    }
    return batch;
  }, admissions.withPermit);
  const interrupt = Effect.fnUntraced(function* ({ db }: PartyServices) {
    clear();
    // The store was just opened. What it holds is not news, only what this step changes.
    known = yield* Effect.orElseSucceed(phases(db), () => known);
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec("DELETE FROM download_batch WHERE phase='preview'");
        yield* db.exec("UPDATE download_batch SET phase='paused',reason='interrupted' WHERE phase='running'");
        yield* skipCancelled(db);
      })
    );
    yield* reconcile(db, port, streaks);
    yield* announce(db);
  });
  // Look at the post again, because its files, its account or its folder can have changed since the approval.
  const handOff = Effect.fnUntraced(function* (app: PartyServices, item: typeof Item.Type) {
    const { candidate, target, task } = item;
    // A group pause gives up a batch slot, but the original task is still in Downloads.
    const live = yield* port.continueExisting?.(task) ?? Effect.void;
    if (live !== undefined) return live;
    const checked = yield* checkCandidate(app, candidate);
    if (checked.state === "present") return checked.state;
    // A drive that is away or full stops the batch. It must not turn into an exception of each download.
    if (checked.state === "review") return (yield* port.blocked?.(candidate, target) ?? Effect.void) ?? checked.reason;
    return yield* port.admit(app, checked.row, target, task, item.retry === 1, {
      files: item.files,
      gallery: item.gallery === 1,
      fixed: item.fixed === 1,
    });
  });
  const admit = Effect.fnUntraced(function* (app: PartyServices) {
    const { db } = app;
    const active = yield* reconcile(db, port, streaks);
    for (let slot = active; slot < windowSize; slot++) {
      const item = yield* db.write(claim(db));
      if (item === undefined) return;
      // It can have finished in Home after the batch gave its place away.
      if (port.status(item.task) === "completed") {
        yield* db.write(settle(db, item, "completed", false, false));
        continue;
      }
      const outcome = yield* handOff(app, item).pipe(
        Effect.tapCause(logFailure("A download batch could not hand over a post")),
        Effect.orElseSucceed(() => "unavailable" as const)
      );
      if (typeof outcome === "object") {
        const target = yield* encodePartyJson(outcome);
        yield* db.exec("UPDATE download_item SET target=?,path=? WHERE task=?", target, outcome.path, item.task);
      } else if (isReason(outcome)) {
        yield* db.write(leaveOut(db, item, outcome));
        continue;
      } else if (outcome !== "queued") {
        yield* db.write(settle(db, item, outcome, false, false));
        continue;
      }
      if (port.started === undefined) continue;
      const parts = yield* db.rows(
        SourcePart,
        "SELECT listing,profile,site FROM download_part WHERE task=? ORDER BY rowid",
        item.task
      );
      const started = parts.length > 0 ? parts : A.prepend(item.candidate.also ?? [], item.candidate);
      yield* Effect.forEach(started, port.started, { concurrency: 1, discard: true });
    }
  });
  const step = (app: PartyServices) => admit(app).pipe(Effect.ensuring(announce(app.db)), admissions.withPermit);
  return {
    preview,
    start,
    list: (app: PartyServices, input: M.Request<"DownloadBatches">) =>
      admissions.withPermit(listBatches(app.db, input, port)),
    control,
    updateFiles: (app: PartyServices, partyUpdateId: string) => partyUpdateFiles(app, partyUpdateId, port.status),
    step,
    /** Look for the files of finished downloads. It waits for no permit, so a slow drive holds up no batch. */
    verify: (app: PartyServices, files: PartyFiles) => checkDownloads(app, files, port),
    interrupt,
    clear,
  };
};
