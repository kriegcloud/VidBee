import { beforeEach, expect, layer } from "@effect/vitest";
import * as A from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { MaxOpsBeforeYield } from "effect/Scheduler";
import { LegacyTiming } from "../src/LegacyTiming.service.js";
import { OutputProbe } from "../src/OutputProbe.service.js";
import { ProcessControl } from "../src/ProcessControl.service.js";
import { ProcessRegistry } from "../src/process/ProcessRegistry.service.js";
import { Watchdog } from "../src/process/Watchdog.service.js";
import { QueueRandom } from "../src/QueueRandom.service.js";
import { QueueTimers } from "../src/QueueTimers.service.js";
import { layer as admissionLayer } from "../src/SourceAdmission.layer.js";
import { RetryScheduler } from "../src/scheduler/RetryScheduler.service.js";
import { layerFromHooks } from "../src/scheduler/Scheduler.layer.js";
import { layer as eventLayer } from "../src/TaskEvents.layer.js";
import { TaskExecutor } from "../src/TaskExecutor.service.js";
import { layerMemory } from "../src/TaskPersistence.layer.js";
import { TaskPersistence } from "../src/TaskPersistence.service.js";
import { HostFailure } from "../src/TaskQueue.errors.js";
import { layer as queueLayer } from "../src/TaskQueue.layer.js";
import { TaskQueue, TaskQueueHooks } from "../src/TaskQueue.service.js";
import { layer as storeLayer } from "../src/TaskStore.layer.js";
import type { ExecutorContext } from "../src/Executor.model.js";
import type { ExecutorSink } from "../src/TaskExecutor.service.js";
import type { PersistenceError } from "../src/TaskPersistence.service.js";

const calls: string[] = [];
const record = (name: string) =>
  Effect.sync(() => {
    calls.push(name);
  });
const scheduler = layerFromHooks({ maxConcurrency: 1 });
const retry = Layer.succeed(RetryScheduler, {
  enqueue: Effect.fn("fakeRetry.enqueue")((id, at) => record(`retry:${id}:${at}`)),
  remove: Effect.fn("fakeRetry.remove")(() => Effect.succeed(true)),
  tick: record("retry-tick"),
  stop: record("retry-stop"),
  size: Effect.succeed(0),
});
const watchdog = Layer.succeed(Watchdog, {
  arm: Effect.fn("fakeWatchdog.arm")((id, status) => record(`arm:${id}:${status}`)),
  promoteToProcessing: Effect.fn("fakeWatchdog.processing")((id) => record(`processing:${id}`)),
  bump: Effect.fn("fakeWatchdog.bump")((id) => record(`bump:${id}`)),
  disarm: Effect.fn("fakeWatchdog.disarm")((id) => record(`disarm:${id}`)),
  size: Effect.succeed(0),
});
const registry = Layer.succeed(ProcessRegistry, {
  reconcile: record("reconcile").pipe(Effect.as([])),
  recordSpawn: Effect.fn("fakeRegistry.spawn")((input) => record(`spawn:${input.taskId}:${input.pid}`)),
  recordClose: Effect.fn("fakeRegistry.close")((id) => record(`close:${id}`)),
  cancel: Effect.fn("fakeRegistry.cancel")((id) => record(`registry-cancel:${id}`)),
  size: Effect.succeed(0),
});
let gate: Deferred.Deferred<void> | undefined;
let entered: Deferred.Deferred<void> | undefined;
let duringStart: Effect.Effect<void> | undefined;
const executor = Layer.succeed(TaskExecutor, {
  run: Effect.fnUntraced(function* (context: ExecutorContext, nextSink: ExecutorSink) {
    if (duringStart !== undefined) yield* duringStart;
    if (entered !== undefined) yield* Deferred.succeed(entered, undefined);
    if (gate !== undefined) yield* Deferred.await(gate);
    const finish = nextSink.emit({
      type: "finish",
      taskId: context.taskId,
      attemptId: context.attemptId,
      closedAt: 1001,
      stdoutTail: "",
      stderrTail: "",
      result: { type: "cancelled" },
    });
    return {
      cancel: Effect.fnUntraced(function* () {
        yield* record("cancel");
        yield* finish;
      }),
      pause: record("pause").pipe(Effect.andThen(finish)),
    };
  }),
});
let duringWrite: Effect.Effect<void, PersistenceError> | undefined;
const persistence = Layer.effect(
  TaskPersistence,
  Effect.gen(function* () {
    const memory = yield* TaskPersistence;
    return TaskPersistence.of({
      ...memory,
      insertTask: Effect.fnUntraced(function* (task) {
        if (duringWrite !== undefined) yield* duringWrite;
        yield* memory.insertTask(task);
      }),
    });
  })
).pipe(Layer.provide(layerMemory));
const edges = Layer.mergeAll(
  eventLayer,
  persistence,
  executor,
  watchdog,
  registry,
  retry,
  Layer.succeed(QueueTimers, {
    now: Effect.succeed(1000),
    sleep: Effect.fn("fakeTimer.sleep")(() => Effect.void),
    after: Effect.fn("fakeTimer.after")(() => Effect.succeed(Effect.void)),
  }),
  Layer.succeed(QueueRandom, { next: Effect.succeed(0), uuid: Effect.succeed("injection-attempt") }),
  Layer.succeed(OutputProbe, { filePresent: Effect.fn("fakeProbe")(() => Effect.succeed(true)) }),
  Layer.succeed(ProcessControl, {
    kill: Effect.fn("fakeKill")(() => Effect.void),
    isAlive: Effect.fn("fakeAlive")(() => Effect.succeed(false)),
    startTime: Effect.fn("fakeStart")(() => Effect.succeed(null)),
  }),
  scheduler
).pipe(Layer.provideMerge(Layer.mergeAll(storeLayer, admissionLayer, LegacyTiming.layer, TaskQueueHooks.layer)));
const testLayer = queueLayer({ idleQueueKickMs: 0 }).pipe(Layer.provideMerge(edges));

beforeEach(() => {
  calls.length = 0;
  gate = undefined;
  entered = undefined;
  duringStart = undefined;
  duringWrite = undefined;
});

layer(testLayer, { buildPerTest: true })((it) => {
  it.effect("U1: a native synchronous start drops its re-entrant pause too", () =>
    Effect.gen(function* () {
      const queue = yield* TaskQueue;
      duringStart = queue.pause("sync").pipe(Effect.orDie);
      yield* queue.start;
      yield* queue.add({ id: "sync", input: { kind: "video", url: "https://example.com/sync" } });
      duringStart = undefined;
      expect((yield* queue.get("sync"))?.status).toBe("running");
      expect(calls).not.toContain("pause");
      yield* queue.cancel("sync");
      yield* queue.stop;
    })
  );
  it.effect("row 49: synchronous native acquisition delivers its reentrant cancellation once", () =>
    Effect.gen(function* () {
      const queue = yield* TaskQueue;
      duringStart = queue.cancel("sync-cancel").pipe(Effect.orDie);
      yield* queue.start;
      yield* queue.add({ id: "sync-cancel", input: { kind: "video", url: "https://example.com/sync-cancel" } });
      duringStart = undefined;
      yield* Effect.yieldNow;
      expect(A.filter(calls, (call) => call === "cancel")).toEqual(["cancel"]);
      expect((yield* queue.get("sync-cancel"))?.status).toBe("cancelled");
      yield* queue.removeFromHistory("sync-cancel");
      expect((yield* queue.stats).running).toBe(0);
      yield* queue.stop;
    })
  );
  it.effect("row 49: foreign native pause before the first acquisition suspension reaches the handle", () =>
    Effect.gen(function* () {
      gate = yield* Deferred.make<void>();
      entered = yield* Deferred.make<void>();
      const queue = yield* TaskQueue;
      duringStart = queue
        .pause("foreign")
        .pipe(Effect.orDie, Effect.forkChild({ startImmediately: true }), Effect.flatMap(Fiber.join));
      yield* queue.start;
      const dispatch = yield* queue
        .add({ id: "foreign", input: { kind: "video", url: "https://example.com/foreign" } })
        .pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      duringStart = undefined;
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(dispatch);
      yield* Effect.yieldNow;
      expect(A.filter(calls, (call) => call === "pause")).toEqual(["pause"]);
      expect((yield* queue.get("foreign"))?.status).toBe("paused");
      yield* queue.cancel("foreign");
      yield* queue.removeFromHistory("foreign");
      expect((yield* queue.stats).running).toBe(0);
      yield* queue.stop;
    })
  );
  it.effect("a task that could not be saved does not stay in line", () =>
    Effect.gen(function* () {
      const queue = yield* TaskQueue;
      yield* queue.start;
      yield* queue.add({ id: "busy", input: { kind: "video", url: "https://example.com/busy" } });
      // The regular check runs while the task is being saved, and then saving fails.
      duringWrite = Effect.gen(function* () {
        yield* queue.reconcileQueue.pipe(Effect.orDie);
        return yield* HostFailure.make({ original: "disk full", legacyMessage: "disk full" });
      });
      const failed = yield* queue
        .add({ id: "unsaved", input: { kind: "video", url: "https://example.com/unsaved" } })
        .pipe(Effect.flip);
      duringWrite = undefined;
      expect(failed).toMatchObject({ legacyMessage: "disk full" });
      const stats = yield* queue.stats;
      expect(stats).toMatchObject({ running: 1, queued: 0 });
      yield* queue.cancel("busy");
      yield* queue.stop;
    })
  );
  it.effect("a task does not start before it is saved", () =>
    Effect.gen(function* () {
      const queue = yield* TaskQueue;
      const started: string[] = [];
      yield* queue.start;
      yield* queue.setMaxPerGroup("shop", 1);
      duringStart = Effect.sync(() => {
        started.push("start");
      });
      // A place is free, so the regular check could start the task while it is being saved.
      duringWrite = Effect.gen(function* () {
        yield* queue.reconcileQueue.pipe(Effect.orDie);
        return yield* HostFailure.make({ original: "disk full", legacyMessage: "disk full" });
      });
      yield* queue
        .add({ id: "unsaved", groupKey: "shop", input: { kind: "video", url: "https://example.com/unsaved" } })
        .pipe(Effect.flip);
      expect(started).toEqual([]);
      const lost = yield* queue.get("unsaved");
      expect(lost).toBeUndefined();
      const stats = yield* queue.stats;
      expect(stats).toMatchObject({ running: 0, queued: 0, perGroup: {} });
      // The same check during a save that works: the task starts once, after the save.
      duringWrite = Effect.gen(function* () {
        yield* queue.reconcileQueue.pipe(Effect.orDie);
        expect(started).toEqual([]);
      });
      yield* queue.add({ id: "saved", groupKey: "shop", input: { kind: "video", url: "https://example.com/saved" } });
      duringWrite = undefined;
      duringStart = undefined;
      expect(started).toEqual(["start"]);
      expect((yield* queue.get("saved"))?.status).toBe("running");
      yield* queue.cancel("saved");
      yield* queue.stop;
    })
  );
  it.effect("the regular check starts a saved task whose request was interrupted", () =>
    Effect.gen(function* () {
      const queue = yield* TaskQueue;
      yield* queue.start;
      const saving = yield* Deferred.make<void>();
      const mayFinish = yield* Deferred.make<void>();
      duringWrite = Deferred.succeed(saving, undefined).pipe(Effect.andThen(Deferred.await(mayFinish)));
      const adding = yield* queue
        .add({ id: "left", input: { kind: "video", url: "https://example.com/left" } })
        .pipe(Effect.forkChild);
      yield* Deferred.await(saving);
      yield* Fiber.interrupt(adding);
      duringWrite = undefined;
      yield* queue.reconcileQueue;
      expect((yield* queue.get("left"))?.status).toBe("queued");
      yield* Deferred.succeed(mayFinish, undefined);
      yield* Effect.yieldNow;
      yield* queue.reconcileQueue;
      expect((yield* queue.get("left"))?.status).toBe("running");
      yield* queue.cancel("left");
      yield* queue.stop;
    })
  );
  for (const [stopped, again] of [
    ["pause", "resume"],
    ["cancel", "retryManual"],
  ] as const) {
    it.effect(`${stopped} and ${again} during a save do not put the task in line before it is saved`, () =>
      Effect.gen(function* () {
        const queue = yield* TaskQueue;
        const started: string[] = [];
        yield* queue.start;
        duringStart = Effect.sync(() => {
          started.push("start");
        });
        const stopAndGoOn = (id: string) => queue[stopped](id).pipe(Effect.andThen(queue[again](id)), Effect.orDie);
        // A place is free, and saving fails: nothing starts and nothing stays behind.
        duringWrite = stopAndGoOn("free").pipe(
          Effect.andThen(HostFailure.make({ original: "disk full", legacyMessage: "disk full" }))
        );
        yield* queue.add({ id: "free", input: { kind: "video", url: "https://example.com/free" } }).pipe(Effect.flip);
        expect(started).toEqual([]);
        const unsaved = yield* queue.stats;
        expect(unsaved).toMatchObject({ running: 0, queued: 0, perGroup: {} });
        // Saving works: the task starts once, after the save.
        duringWrite = stopAndGoOn("saved").pipe(
          Effect.andThen(
            Effect.sync(() => {
              expect(started).toEqual([]);
            })
          )
        );
        yield* queue.add({ id: "saved", input: { kind: "video", url: "https://example.com/saved" } });
        expect(started).toEqual(["start"]);
        expect((yield* queue.get("saved"))?.status).toBe("running");
        // No place is free, and saving fails: the task does not wait for one.
        duringWrite = stopAndGoOn("full").pipe(
          Effect.andThen(HostFailure.make({ original: "disk full", legacyMessage: "disk full" }))
        );
        yield* queue.add({ id: "full", input: { kind: "video", url: "https://example.com/full" } }).pipe(Effect.flip);
        const waiting = yield* queue.stats;
        expect(waiting).toMatchObject({ running: 1, queued: 0 });
        duringWrite = undefined;
        duringStart = undefined;
        yield* queue.cancel("saved");
        yield* queue.stop;
      })
    );
    it.effect(`a task stays out of line after a ${stopped} during its save`, () =>
      Effect.gen(function* () {
        const queue = yield* TaskQueue;
        yield* queue.start;
        yield* queue.add({ id: "busy", input: { kind: "video", url: "https://example.com/busy" } });
        duringWrite = queue[stopped]("stopped").pipe(Effect.orDie);
        yield* queue.add({ id: "stopped", input: { kind: "video", url: "https://example.com/stopped" } });
        duringWrite = undefined;
        const stats = yield* queue.stats;
        expect(stats).toMatchObject({ running: 1, queued: 0 });
        yield* queue.cancel("busy");
        expect((yield* queue.get("stopped"))?.status).toBe(stopped === "pause" ? "paused" : "cancelled");
        yield* queue[again]("stopped");
        expect((yield* queue.get("stopped"))?.status).toBe("running");
        yield* queue.cancel("stopped");
        yield* queue.stop;
      })
    );
  }
  it.effect("a second caller hears of a failed save after the first caller has gone", () =>
    Effect.gen(function* () {
      const queue = yield* TaskQueue;
      yield* queue.start;
      const saving = yield* Deferred.make<void>();
      const mayFinish = yield* Deferred.make<void>();
      duringWrite = Deferred.succeed(saving, undefined).pipe(
        Effect.andThen(Deferred.await(mayFinish)),
        Effect.andThen(HostFailure.make({ original: "disk full", legacyMessage: "disk full" }))
      );
      const request = { id: "left", input: { kind: "video", url: "https://example.com/left" } } as const;
      const first = yield* queue.add(request).pipe(Effect.forkChild);
      yield* Deferred.await(saving);
      yield* Fiber.interrupt(first);
      const second = yield* queue.add(request).pipe(Effect.flip, Effect.forkChild({ startImmediately: true }));
      yield* Effect.yieldNow;
      expect(second.pollUnsafe()).toBeUndefined();
      yield* Deferred.succeed(mayFinish, undefined);
      const failed = yield* Fiber.join(second);
      expect(failed).toMatchObject({ legacyMessage: "disk full" });
      const gone = yield* queue.get("left");
      expect(gone).toBeUndefined();
      // The id is free again, and nothing of the failed save holds the new task back.
      duringWrite = undefined;
      yield* queue.add(request);
      expect((yield* queue.get("left"))?.status).toBe("running");
      yield* queue.cancel("left");
      yield* queue.stop;
    })
  );
  it.effect("a request that is interrupted at any moment leaves no task that can not start", () =>
    Effect.gen(function* () {
      const queue = yield* TaskQueue;
      yield* queue.start;
      let kept = 0;
      for (const turns of A.range(0, 80)) {
        const id = `turn-${turns}`;
        const adding = yield* queue
          .add({ id, input: { kind: "video", url: `https://example.com/${id}` } })
          .pipe(Effect.provideService(MaxOpsBeforeYield, 1), Effect.forkChild({ startImmediately: true }));
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: turns }));
        yield* Fiber.interrupt(adding);
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 80 }));
        yield* queue.reconcileQueue;
        const task = yield* queue.get(id);
        if (task === undefined) continue;
        kept++;
        expect(task).toMatchObject({ id, status: "running" });
        yield* queue.cancel(id);
      }
      expect(kept).toBeGreaterThan(40);
      yield* queue.stop;
    })
  );
  it.effect("a save that breaks down leaves nothing behind and tells every caller", () =>
    Effect.gen(function* () {
      const queue = yield* TaskQueue;
      yield* queue.start;
      const saving = yield* Deferred.make<void>();
      const mayFinish = yield* Deferred.make<void>();
      duringWrite = Deferred.succeed(saving, undefined).pipe(
        Effect.andThen(Deferred.await(mayFinish)),
        Effect.andThen(Effect.die("broken driver"))
      );
      const request = { id: "broken", input: { kind: "video", url: "https://example.com/broken" } } as const;
      const first = yield* queue.add(request).pipe(Effect.exit, Effect.forkChild);
      yield* Deferred.await(saving);
      // Deferred completion resumes waiters inline; yield so the save reaches its gated await.
      yield* Effect.yieldNow;
      const second = yield* queue.add(request).pipe(Effect.exit, Effect.forkChild({ startImmediately: true }));
      yield* Deferred.succeed(mayFinish, undefined);
      const exits = yield* Fiber.joinAll([first, second]);
      expect(exits).toEqual([Exit.die("broken driver"), Exit.die("broken driver")]);
      duringWrite = undefined;
      const gone = yield* queue.get("broken");
      expect(gone).toBeUndefined();
      yield* queue.reconcileQueue;
      const stats = yield* queue.stats;
      expect(stats).toMatchObject({ running: 0, queued: 0 });
      yield* queue.stop;
    })
  );
  for (const operation of ["cancel", "pause"] as const) {
    it.effect(`M7: ${operation} during executor startup reaches the eventual handle and retains capacity`, () =>
      Effect.gen(function* () {
        gate = yield* Deferred.make<void>();
        entered = yield* Deferred.make<void>();
        const queue = yield* TaskQueue;
        yield* queue.start;
        const dispatch = yield* queue
          .add({ id: "starting", input: { kind: "video", url: "https://example.com/start" } })
          .pipe(Effect.forkChild);
        yield* Deferred.await(entered);
        // Deferred completion resumes waiters inline; yield so run reaches its gated await.
        yield* Effect.yieldNow;
        yield* queue[operation]("starting");
        yield* queue[operation]("starting");
        const pending = yield* queue.stats;
        expect(pending.running).toBe(1);
        yield* Deferred.succeed(gate, undefined);
        yield* Fiber.join(dispatch);
        yield* Effect.yieldNow;
        expect(calls).toContain(operation);
        const task = yield* queue.get("starting");
        expect(task?.status).toBe(operation === "cancel" ? "cancelled" : "paused");
        const stats = yield* queue.stats;
        expect(stats.running).toBe(0);
        if (operation === "pause") yield* queue.cancel("starting");
        yield* queue.removeFromHistory("starting");
        yield* queue.stop;
      })
    );
  }
  it.effect("M6: interrupted executor startup completes attempt cleanup and releases the reservation", () =>
    Effect.gen(function* () {
      gate = yield* Deferred.make<void>();
      entered = yield* Deferred.make<void>();
      const queue = yield* TaskQueue;
      yield* queue.start;
      const dispatch = yield* queue
        .add({ id: "interrupted", input: { kind: "video", url: "https://example.com/start" } })
        .pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      // Deferred completion resumes waiters inline; yield so run reaches its gated await.
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(dispatch);
      const stats = yield* queue.stats;
      expect(stats.running).toBe(0);
      yield* queue.cancel("interrupted");
      yield* queue.removeFromHistory("interrupted");
      const removed = yield* queue.get("interrupted");
      expect(removed).toBeUndefined();
      yield* queue.stop;
    })
  );
});
