import { expect, layer } from "@effect/vitest";
import { BetterSqliteClient } from "@vidbee/db";
import { TASK_QUEUE_DDL_V1 } from "@vidbee/db/task-queue";
import Database from "better-sqlite3";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { cleanJournal } from "../src/JournalCleanup.js";
import { LegacyTiming } from "../src/LegacyTiming.service.js";
import { ProcessControl } from "../src/ProcessControl.service.js";
import { layer as registryLayer } from "../src/process/ProcessRegistry.layer.js";
import { ProcessRegistry } from "../src/process/ProcessRegistry.service.js";
import { QueueTimers } from "../src/QueueTimers.service.js";
import { layerSql } from "../src/TaskPersistence.layer.js";
import { TaskPersistence } from "../src/TaskPersistence.service.js";
import type { ProcessJournalOp } from "../src/Task.model.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;
const OLD = NOW - 40 * DAY;
const YOUNG = NOW - DAY;

// The open-process query of the previous build, which knows no mark.
const PREVIOUS_OPEN_SPAWNS = `
SELECT s.attempt_id AS attempt FROM process_journal s
WHERE s.op = 'spawn' AND NOT EXISTS (
  SELECT 1 FROM process_journal c
  WHERE c.task_id = s.task_id AND IFNULL(c.attempt_id, '') = IFNULL(s.attempt_id, '')
    AND c.pid = s.pid AND c.op IN ('close', 'killed') AND c.seq > s.seq
) ORDER BY s.seq ASC`;

let slept = 0;
let endsAfter = 0;
const signals: string[] = [];
const dependencies = Layer.mergeAll(
  layerSql,
  LegacyTiming.layer,
  Layer.succeed(ProcessControl)({
    kill: Effect.fn("test.kill")((pid, signal) =>
      Effect.sync(() => {
        signals.push(`${pid}:${signal}`);
      })
    ),
    isAlive: Effect.fn("test.isAlive")(() => Effect.sync(() => slept < endsAfter)),
    startTime: Effect.fn("test.startTime")(() => Effect.succeed(1)),
  }),
  Layer.succeed(QueueTimers)({
    now: Effect.succeed(NOW),
    sleep: Effect.fn("test.sleep")((ms) =>
      Effect.sync(() => {
        slept += ms;
      })
    ),
    after: Effect.fn("test.after")(() => Effect.succeed(Effect.void)),
  })
).pipe(
  Layer.provideMerge(
    Layer.unwrap(
      Effect.acquireRelease(
        Effect.sync(() => {
          const db = new Database(":memory:");
          db.exec(TASK_QUEUE_DDL_V1);
          return db;
        }),
        (db) =>
          Effect.sync(() => {
            db.close();
          })
      ).pipe(Effect.map((db) => BetterSqliteClient.layerFromHandle(db)))
    )
  )
);

const write = Effect.fnUntraced(function* (attemptId: string | null, op: ProcessJournalOp, ts: number, pid = 7) {
  const persist = yield* TaskPersistence;
  yield* persist.appendJournal({
    ts,
    op,
    taskId: "task",
    attemptId,
    pid,
    pidStartedAt: 1,
    exitCode: null,
    signal: null,
  });
});
const attempts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql.unsafe<{ readonly row: string }>(
    "SELECT attempt_id || ':' || op AS row FROM process_journal ORDER BY seq"
  );
  return A.map(rows, (row) => row.row);
});
const meta = Effect.fnUntraced(function* (key: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql.unsafe<{ readonly value: string }>("SELECT value FROM schema_meta WHERE key = ?", [key]);
  return rows[0]?.value;
});
const openForPreviousBuild = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql.unsafe<{ readonly attempt: string }>(PREVIOUS_OPEN_SPAWNS);
  return A.map(rows, (row) => row.attempt);
});
const attemptIds = <E, R>(rows: Effect.Effect<ReadonlyArray<{ readonly attemptId: string | null }>, E, R>) =>
  Effect.map(
    rows,
    A.map((row) => row.attemptId)
  );
const expectEqual = <T, E, R>(actual: Effect.Effect<T, E, R>, expected: T) =>
  Effect.map(actual, (value) => {
    expect(value).toEqual(expected);
  });
/** Run the clean-up with the test clock at `now`, through all its pauses. */
const clean = Effect.fnUntraced(function* (now: number, batchRows?: number) {
  yield* TestClock.setTime(now);
  const fiber = yield* Effect.forkChild(cleanJournal(batchRows));
  yield* TestClock.adjust("1 minute");
  return yield* Fiber.join(fiber);
});

layer(registryLayer.pipe(Layer.provideMerge(dependencies)), { buildPerTest: true })((it) => {
  it.effect("without a mark every open process is found, and afterwards only the rows above the mark count", () =>
    Effect.gen(function* () {
      const persist = yield* TaskPersistence;
      const registry = yield* ProcessRegistry;
      slept = 0;
      endsAfter = 0;
      yield* write("closed", "spawn", 1);
      yield* write("closed", "close", 2);
      yield* write("first", "spawn", 3);
      yield* write(null, "spawn", 4);
      yield* expectEqual(attemptIds(persist.findOpenSpawns), ["first", null]);
      yield* expectEqual(attemptIds(registry.reconcile), ["first", null]);
      yield* expectEqual(meta("journal_reconciled_seq"), "4");
      yield* expectEqual(openForPreviousBuild, []);
      // The app crashes after this start: the mark must not hide the process.
      yield* write("crash", "spawn", 5);
      yield* expectEqual(attemptIds(persist.findOpenSpawns), ["crash"]);
      yield* expectEqual(attemptIds(registry.reconcile), ["crash"]);
      yield* expectEqual(persist.findOpenSpawns, []);
    })
  );

  it.effect("a recovery that fails before its last row leaves the mark alone", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const persist = yield* TaskPersistence;
      const registry = yield* ProcessRegistry;
      slept = 0;
      endsAfter = 0;
      yield* write("one", "spawn", 1);
      yield* write("two", "spawn", 2);
      yield* sql.unsafe(`CREATE TRIGGER refuse BEFORE INSERT ON process_journal
        WHEN NEW.op = 'killed' AND NEW.attempt_id = 'two' BEGIN SELECT RAISE(ABORT, 'full'); END`);
      yield* Effect.flip(registry.reconcile);
      yield* expectEqual(meta("journal_reconciled_seq"), undefined);
      yield* expectEqual(attemptIds(persist.findOpenSpawns), ["two"]);
    })
  );

  it.effect("recovery stops waiting when the process has ended and keeps the order of the journal", () =>
    Effect.gen(function* () {
      const registry = yield* ProcessRegistry;
      slept = 0;
      endsAfter = 300;
      signals.length = 0;
      yield* write("a", "spawn", 1, 11);
      const [row] = yield* registry.reconcile;
      expect(row?.killed).toBe(true);
      expect(slept).toBe(500);
      expect(signals).toEqual(["11:SIGTERM"]);
      slept = 0;
      endsAfter = Number.POSITIVE_INFINITY;
      signals.length = 0;
      yield* write("b", "spawn", 1, 12);
      yield* registry.reconcile;
      expect(slept).toBe(10_000);
      expect(signals).toEqual(["12:SIGTERM", "12:SIGKILL"]);
      for (const pid of [21, 22, 23, 24, 25, 26]) yield* write(`c${pid}`, "spawn", 1, pid);
      const ended = yield* registry.reconcile;
      expect(A.map(ended, (entry) => entry.pid)).toEqual([21, 22, 23, 24, 25, 26]);
      const written = yield* attempts;
      expect(written.slice(-6)).toEqual(A.map([21, 22, 23, 24, 25, 26], (pid) => `c${pid}:killed`));
    })
  );

  it.effect("the clean-up deletes only old processes that have ended", () =>
    Effect.gen(function* () {
      const persist = yield* TaskPersistence;
      yield* write("old", "spawn", OLD);
      yield* write("lost-start", "close", OLD);
      yield* write("panic", "panic", OLD);
      yield* write("long", "spawn", OLD);
      yield* write("open", "spawn", OLD);
      yield* write("other-pid", "spawn", OLD, 1);
      yield* write("other-pid", "close", OLD, -1);
      yield* write("old", "close", OLD);
      yield* write("long", "close", YOUNG);
      yield* write("young", "spawn", YOUNG);
      yield* write("young", "close", YOUNG);
      const latest = yield* persist.latestJournalSeq;
      yield* persist.markJournalReconciled(latest);
      yield* write("above", "spawn", OLD);
      yield* write("above", "close", OLD);
      const before = yield* openForPreviousBuild;
      yield* expectEqual(clean(NOW, 2), DAY);
      yield* expectEqual(attempts, [
        "long:spawn",
        "open:spawn",
        "other-pid:spawn",
        "other-pid:close",
        "long:close",
        "young:spawn",
        "young:close",
        "above:spawn",
        "above:close",
      ]);
      expect(before).toEqual(["open", "other-pid"]);
      yield* expectEqual(openForPreviousBuild, before);
    })
  );

  it.effect("the clean-up runs once a day and never without a reconciled start", () =>
    Effect.gen(function* () {
      const persist = yield* TaskPersistence;
      yield* write("old", "spawn", OLD);
      yield* write("old", "close", OLD);
      yield* clean(NOW);
      yield* expectEqual(Effect.map(attempts, A.length), 2);
      yield* persist.markJournalReconciled(2);
      yield* expectEqual(clean(NOW + DAY / 4), (DAY * 3) / 4);
      yield* expectEqual(Effect.map(attempts, A.length), 2);
      yield* clean(NOW + DAY);
      yield* expectEqual(attempts, []);
    })
  );

  it.effect("a clean-up that ends between two batches leaves whole processes and continues next time", () =>
    Effect.gen(function* () {
      const persist = yield* TaskPersistence;
      for (let index = 0; index < 6; index++) yield* write(`p${index}`, "spawn", OLD);
      for (let index = 0; index < 6; index++) yield* write(`p${index}`, "close", OLD);
      yield* persist.markJournalReconciled(12);
      yield* TestClock.setTime(NOW);
      const fiber = yield* Effect.forkChild(cleanJournal(2));
      yield* TestClock.adjust(150);
      yield* Fiber.interrupt(fiber);
      yield* expectEqual(attempts, ["p4:spawn", "p5:spawn", "p4:close", "p5:close"]);
      yield* expectEqual(openForPreviousBuild, []);
      yield* expectEqual(meta("journal_cleaned_at"), undefined);
      yield* clean(NOW, 2);
      yield* expectEqual(attempts, []);
      yield* expectEqual(meta("journal_cleaned_at"), String(NOW));
    })
  );
});
