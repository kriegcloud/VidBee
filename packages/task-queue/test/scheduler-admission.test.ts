import { expect, layer } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { LegacyTiming } from "../src/LegacyTiming.service.js";
import { layer as admissionLayer } from "../src/SourceAdmission.layer.js";
import { SourceAdmission } from "../src/SourceAdmission.service.js";
import { layer as storeLayer } from "../src/TaskStore.layer.js";
import { TaskStore } from "../src/TaskStore.service.js";

const timingLayer = LegacyTiming.layer;

import { make } from "../src/scheduler/Scheduler.layer.js";
import { task } from "./persistence-support.js";

const dependencies = Layer.mergeAll(storeLayer, admissionLayer, timingLayer);
layer(dependencies, { buildPerTest: true })((it) => {
  it.effect("a map blocks same-platform downloads without consuming unrelated download slots", () =>
    Effect.gen(function* () {
      const admission = yield* SourceAdmission;
      const store = yield* TaskStore;
      const releaseMap = yield* admission.acquire("https://instagram.com/profile/");
      expect(releaseMap).toBeDefined();
      yield* store.insert({ ...task("first"), input: { kind: "video", url: "https://www.instagram.com/p/one/" } });
      yield* store.insert({ ...task("second"), input: { kind: "video", url: "https://instagram.com/reel/two/" } });
      yield* store.insert({ ...task("other"), input: { kind: "video", url: "https://www.youtube.com/watch?v=three" } });
      const started: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 2,
        dispatch: Effect.fn("test.dispatch")((id) =>
          Effect.sync(() => {
            started.push(id);
            return true;
          })
        ),
        demote: () => Effect.void,
      });
      yield* scheduler.enqueue("first", 0);
      yield* scheduler.enqueue("second", 0);
      yield* scheduler.enqueue("other", 0);
      expect(started).toEqual(["other"]);
      yield* releaseMap;
      yield* Effect.yieldNow;
      expect(started).toEqual(["other", "first"]);
      yield* scheduler.releaseSlot("first");
      expect(started).toEqual(["other", "first", "second"]);
      yield* scheduler.releaseSlot("second");
      yield* scheduler.releaseSlot("other");
    })
  );
  it.effect("failed dispatch releases platform admission for following work", () =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      yield* store.insert(task("failed"));
      yield* store.insert(task("next"));
      const started: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 2,
        dispatch: Effect.fn("test.dispatch")((id) =>
          Effect.sync(() => {
            started.push(id);
            return id !== "failed";
          })
        ),
        demote: () => Effect.void,
      });
      yield* scheduler.enqueue("failed", 0);
      yield* scheduler.enqueue("next", 0);
      expect(started).toEqual(["failed", "next"]);
      yield* scheduler.releaseSlot("next");
    })
  );
  it.effect("sweeping dead slots releases platform admission and preserves live group counts", () =>
    Effect.gen(function* () {
      const admission = yield* SourceAdmission;
      const store = yield* TaskStore;
      yield* store.insert({
        ...task("dead"),
        groupKey: "instagram",
        input: { kind: "video", url: "https://instagram.com/p/one/" },
      });
      yield* store.insert({
        ...task("live"),
        groupKey: "youtube",
        input: { kind: "video", url: "https://youtu.be/two" },
      });
      const scheduler = yield* make({
        maxConcurrency: 2,
        dispatch: () => Effect.succeed(true),
        demote: () => Effect.void,
      });
      yield* scheduler.enqueue("dead", 0);
      yield* scheduler.enqueue("live", 0);
      const unavailable = yield* admission.tryAcquire("https://instagram.com/p/three/");
      expect(Option.isNone(unavailable)).toBe(true);
      yield* store.remove("dead");
      yield* scheduler.sweepDeadSlots((id) => id === "live");
      const stats = yield* scheduler.stats;
      expect(stats.perGroup).toEqual({ youtube: 1 });
      const release = yield* admission.tryAcquire("https://instagram.com/p/three/");
      expect(Option.isSome(release)).toBe(true);
      if (Option.isSome(release)) yield* release.value;
      yield* scheduler.releaseSlot("live");
    })
  );
  it.effect("ASR waits for download capacity while source admission still serializes downloads", () =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      yield* store.insert({ ...task("first"), input: { kind: "video", url: "https://instagram.com/p/one/" } });
      yield* store.insert({ ...task("second"), input: { kind: "video", url: "https://instagram.com/p/two/" } });
      yield* store.insert({ ...task("asr"), kind: "transcription", groupKey: "transcription" });
      const dispatched: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 3,
        dispatch: Effect.fn("test.dispatch")((id) =>
          Effect.sync(() => {
            dispatched.push(id);
            return true;
          })
        ),
        demote: () => Effect.void,
      });
      yield* scheduler.setMaxConcurrentDownloads(1);
      yield* scheduler.enqueue("first", 0);
      yield* scheduler.enqueue("second", 0);
      yield* scheduler.enqueue("asr", 1);
      expect(dispatched).toEqual(["first"]);
      yield* scheduler.releaseSlot("first");
      expect(dispatched).toEqual(["first", "second"]);
      yield* scheduler.releaseSlot("second");
      expect(dispatched).toEqual(["first", "second", "asr"]);
      yield* scheduler.releaseSlot("asr");
    })
  );
  it.effect("waiting tasks are not looked at again for every other task", () =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      let looks = 0;
      const counted = TaskStore.of({
        ...store,
        get: Effect.fnUntraced(function* (id) {
          looks += 1;
          return yield* store.get(id);
        }),
      });
      const ids = A.makeBy(200, (index) => `task-${index}`);
      const run = Effect.fnUntraced(function* (name: string, url: string, cap: number | null) {
        looks = 0;
        const scheduler = yield* make({
          maxConcurrency: 4,
          dispatch: () => Effect.succeed(true),
          demote: () => Effect.void,
        }).pipe(Effect.provideService(TaskStore, counted));
        for (const id of ids) {
          yield* store.insert({ ...task(`${name}-${id}`), groupKey: name, input: { kind: "video", url } });
          // Some callers set the same limit again before each download.
          yield* scheduler.setMaxPerGroup(name, cap);
          yield* scheduler.enqueue(`${name}-${id}`, 0);
        }
        const before = yield* scheduler.stats;
        // The queue checks its waiting tasks regularly, one by one.
        for (const id of ids) yield* scheduler.ensureEnqueued(`${name}-${id}`, 0);
        const after = yield* scheduler.stats;
        expect([before, after]).toMatchObject(A.makeBy(2, () => ({ running: 1, queued: 199 })));
        expect(looks).toBeLessThan(3 * ids.length);
      });
      yield* run("full-group", "not an address", 1);
      yield* run("busy-source", "https://example.com/video", null);
    })
  );
  it.effect("tasks of a full group start in order when it has room again", () =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      const started: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 4,
        admissionEnabled: false,
        dispatch: (id) => Effect.sync(() => started.push(id) > 0),
        demote: () => Effect.void,
      });
      yield* scheduler.setMaxPerGroup("one", 1);
      const add = Effect.fnUntraced(function* (id: string, groupKey: string, priority: number) {
        yield* store.insert({ ...task(id), groupKey });
        yield* scheduler.enqueue(id, priority);
      });
      yield* add("running", "one", 5);
      yield* add("late", "one", 5);
      yield* add("later", "one", 5);
      yield* add("urgent", "one", 0);
      yield* add("cancelled", "one", 0);
      yield* add("other", "two", 5);
      expect(started).toEqual(["running", "other"]);
      const removed = yield* scheduler.dequeue("cancelled");
      const removedAgain = yield* scheduler.dequeue("cancelled");
      expect([removed, removedAgain]).toEqual([true, false]);
      const waiting = yield* scheduler.stats;
      expect(waiting).toMatchObject({ running: 2, queued: 3 });
      yield* scheduler.releaseSlot("running");
      expect(started).toEqual(["running", "other", "urgent"]);
      // A slot whose task has died is found by the regular check.
      yield* scheduler.sweepDeadSlots((id) => id !== "urgent");
      expect(started).toEqual(["running", "other", "urgent", "late"]);
      yield* scheduler.setMaxPerGroup("one", 2);
      yield* Effect.yieldNow;
      expect(started).toEqual(["running", "other", "urgent", "late", "later"]);
      const done = yield* scheduler.stats;
      expect(done).toMatchObject({ running: 3, queued: 0 });
    })
  );
  it.effect("a group without a name has room again when its task ends", () =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      const started: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 4,
        defaultMaxPerGroup: 1,
        admissionEnabled: false,
        dispatch: (id) => Effect.sync(() => started.push(id) > 0),
        demote: () => Effect.void,
      });
      for (const id of ["first", "second"]) {
        yield* store.insert({ ...task(id), groupKey: "" });
        yield* scheduler.enqueue(id, 0);
      }
      expect(started).toEqual(["first"]);
      yield* scheduler.releaseSlot("first");
      expect(started).toEqual(["first", "second"]);
    })
  );
  it.effect("tasks of a busy source start in order when the source is free again", () =>
    Effect.gen(function* () {
      const admission = yield* SourceAdmission;
      const store = yield* TaskStore;
      const started: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 2,
        dispatch: (id) => Effect.sync(() => started.push(id) > 0),
        demote: () => Effect.void,
      });
      const add = Effect.fnUntraced(function* (id: string, url: string, priority: number) {
        yield* store.insert({ ...task(id), groupKey: id, input: { kind: "video", url } });
        yield* scheduler.enqueue(id, priority);
      });
      // Someone else, for example an account check, uses the source.
      const other = yield* admission.tryAcquire("https://example.com/account");
      yield* add("late", "https://example.com/1", 5);
      yield* add("urgent", "https://example.com/2", 0);
      yield* add("elsewhere", "https://example.org/1", 5);
      expect(started).toEqual(["elsewhere"]);
      if (Option.isSome(other)) yield* other.value;
      yield* Effect.yieldNow;
      expect(started).toEqual(["elsewhere", "urgent"]);
      // All slots are in use now. The task that waited longer still goes first.
      yield* add("last", "https://example.net/1", 5);
      yield* scheduler.releaseSlot("urgent");
      expect(started).toEqual(["elsewhere", "urgent", "late"]);
      yield* scheduler.releaseSlot("elsewhere");
      expect(started).toEqual(["elsewhere", "urgent", "late", "last"]);
    })
  );
  it.effect("a transcription starts when the download limit is raised", () =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      const started: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 4,
        admissionEnabled: false,
        dispatch: (id) => Effect.sync(() => started.push(id) > 0),
        demote: () => Effect.void,
      });
      yield* scheduler.setMaxConcurrentDownloads(1);
      yield* store.insert(task("download"));
      yield* scheduler.enqueue("download", 0);
      yield* store.insert({ ...task("asr"), kind: "transcription", groupKey: "transcription" });
      yield* scheduler.enqueue("asr", 0);
      expect(started).toEqual(["download"]);
      yield* scheduler.setMaxConcurrentDownloads(2);
      expect(started).toEqual(["download", "asr"]);
    })
  );
  it.effect("reducing capacity demotes lower priority tasks in start order for ties", () =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      const demoted: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 3,
        admissionEnabled: false,
        dispatch: () => Effect.succeed(true),
        demote: (id) =>
          Effect.sync(() => {
            demoted.push(id);
          }),
      });
      for (const id of ["urgent", "z", "a"]) {
        const priority = id === "urgent" ? 0 : 20;
        yield* store.insert({ ...task(id), priority, groupKey: id === "urgent" ? "keep" : "bulk" });
        yield* scheduler.enqueue(id, priority);
      }
      yield* scheduler.setMaxConcurrency(1);
      expect(demoted).toEqual(["z", "a"]);
      const stats = yield* scheduler.stats;
      expect(stats).toEqual({ capacity: 1, running: 1, queued: 0, perGroup: { keep: 1 } });
    })
  );
  it.effect("invalid limits leave the group blocked until its cap is removed", () =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      const started: string[] = [];
      const scheduler = yield* make({
        maxConcurrency: 2,
        admissionEnabled: false,
        dispatch: (id) => Effect.sync(() => started.push(id) > 0),
        demote: () => Effect.void,
      });
      yield* scheduler.setMaxPerGroup("g", 1);
      for (const n of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        for (const change of [
          scheduler.setMaxConcurrency(n),
          scheduler.setMaxConcurrentDownloads(n),
          scheduler.setMaxPerGroup("g", n),
        ]) {
          expect((yield* Effect.flip(change))._tag).toBe("InvalidConcurrency");
        }
      }
      for (const id of ["first", "second"]) {
        yield* store.insert(task(id));
        yield* scheduler.enqueue(id, 0);
      }
      expect(started).toEqual(["first"]);
      expect((yield* scheduler.stats).capacity).toBe(2);
      yield* scheduler.setMaxPerGroup("g", null);
      yield* Effect.yieldNow;
      expect(started).toEqual(["first", "second"]);
    })
  );
});
