import { expect, it } from "@effect/vitest";
import { InstagramProfileInspector } from "@vidbee/downloader-core/instagram-profile";
import { OutputProbe } from "@vidbee/task-queue/OutputProbe.service";
import { ProcessControl } from "@vidbee/task-queue/ProcessControl.service";
import { RegistryInspection } from "@vidbee/task-queue/RegistryInspection.service";
import { layer as admissionLayer } from "@vidbee/task-queue/SourceAdmission.layer";
import { SourceAdmission } from "@vidbee/task-queue/SourceAdmission.service";
import { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import { makeMemory } from "@vidbee/task-queue/TaskPersistence.layer";
import { TaskPersistence } from "@vidbee/task-queue/TaskPersistence.service";
import { HostFailure } from "@vidbee/task-queue/TaskQueue.errors";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { DesktopPowerSave } from "../src/main/lib/DesktopPowerSave.service.js";
import { base, liveCaps } from "../src/main/lib/DesktopQueueHost.layer.js";
import {
  DesktopQueueBlocker,
  DesktopQueueCaps,
  DesktopQueueDatabase,
  DesktopQueueLifecycle,
  DesktopQueueLog,
  DesktopQueueMemory,
  DesktopQueueObservation,
  DesktopQueuePaths,
  DesktopQueuePolicy,
  DesktopQueueProfiles,
  DesktopQueuePublication,
  DesktopQueueSettings,
  DesktopQueueView,
} from "../src/main/lib/DesktopQueueHost.model.js";
import { DesktopQueueHost } from "../src/main/lib/DesktopQueueHost.service.js";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import { ProfileLease, profileLeaseLayer } from "../src/main/lib/ProfileLease.layer.js";
import type { RegistryCounts } from "@vidbee/task-queue/RegistryInspection.service";
import type { QueueTraceEvent } from "../src/main/lib/DesktopQueueHost.model.js";

interface SpawnResult {
  readonly exitCode: number;
  readonly stderr: Uint8Array;
  readonly stdout: Uint8Array;
}
interface BunSpawn {
  readonly spawnSync: (options: {
    readonly cmd: ReadonlyArray<string>;
    readonly cwd: string;
    readonly env?: { readonly [key: string]: string };
    readonly stdout: "pipe";
    readonly stderr: "pipe";
  }) => SpawnResult;
}
declare const Bun: BunSpawn;

type TraceEvent = QueueTraceEvent | readonly [string, { readonly queues: number; readonly borrowed: number }];

const LegacyErrorSchema = Schema.Struct({
  name: Schema.String,
  message: Schema.String,
  code: Schema.optionalKey(Schema.Unknown),
});
const OutcomeSchema = Schema.Struct({
  error: Schema.optionalKey(LegacyErrorSchema),
  value: Schema.optionalKey(Schema.Unknown),
});
const JsonTrace = Schema.Unknown.pipe(Schema.Array, Schema.Array);
const LegacyReportSchema = Schema.Struct({
  blankDir: Schema.String,
  cap: Schema.Finite.pipe(Schema.NullOr),
  constructor: Schema.String,
  immediate: OutcomeSchema,
  rows: Schema.Array(
    Schema.Struct({
      counts: Schema.Struct({
        queues: Schema.Finite,
        borrowed: Schema.Finite,
      }),
      mode: Schema.String,
      path: Schema.String.pipe(Schema.NullOr),
      persistent: Schema.Boolean,
      result: OutcomeSchema,
      trace: JsonTrace,
    })
  ),
  spacedDir: Schema.String,
  whitespaceDir: Schema.String,
  tabDir: Schema.String,
  powerCycle: JsonTrace,
  applyConcurrency: Schema.Struct({
    value: Schema.Literal(true),
    rejected: Schema.Array(LegacyErrorSchema),
  }),
  starts: JsonTrace,
  stops: JsonTrace,
  waiting: OutcomeSchema,
});
const ClientReportSchema = Schema.Struct({
  client: Schema.String,
  handles: Schema.Finite,
  beginImmediate: Schema.Boolean,
  plainBegin: Schema.Boolean,
});
const decodeLegacy = Schema.decodeUnknownEffect(Schema.fromJsonString(LegacyReportSchema));
const decodeClient = Schema.decodeUnknownEffect(Schema.fromJsonString(ClientReportSchema));

const optionalString = (name: string) => Config.option(Config.String(name));
const spawnEnvironment = Effect.fn("DesktopQueueHost.spawnEnvironment")(function* (client?: "borrowed" | "node") {
  const path = yield* Config.String("PATH");
  const home = yield* optionalString("HOME");
  const user = yield* optionalString("USER");
  const lang = yield* optionalString("LANG");
  const env: { [key: string]: string } = {
    PATH: path,
    TMPDIR: ".cache/9.1-I1w/H-tmp",
    BUN_TMPDIR: ".cache/9.1-I1w/H-tmp",
  };
  if (Option.isSome(home)) env.HOME = home.value;
  if (Option.isSome(user)) env.USER = user.value;
  if (Option.isSome(lang)) env.LANG = lang.value;
  if (client !== undefined) env.QUEUE_SQL_CLIENT = client;
  return env;
});

const freshController = (): AbortController => new AbortController();

// Acquire the git-loaded subprocess graph during collection. The decoded report
// contains observations only; each test still builds its own fresh native host.
const legacySource = Bun.spawnSync({
  cmd: [
    "env",
    "TMPDIR=.cache/9.1-I1w/H-tmp",
    "BUN_TMPDIR=.cache/9.1-I1w/H-tmp",
    "node",
    "--import",
    "tsx",
    "apps/desktop/test/desktop-queue-host-legacy.mjs",
  ],
  cwd: process.cwd(),
  stdout: "pipe",
  stderr: "pipe",
});
const readLegacy = Effect.fnUntraced(function* () {
  if (legacySource.exitCode !== 0) {
    return yield* Effect.die(new TextDecoder().decode(legacySource.stderr));
  }
  return yield* decodeLegacy(new TextDecoder().decode(legacySource.stdout));
});

const failure = (operation: string, original: unknown) =>
  MainFailure.make({
    operation,
    legacyMessage: original instanceof Error ? original.message : "queue host failed",
    original,
  });

const squashed = (exit: Exit.Exit<void, MainFailure>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined);

const originalOf = (error: unknown) =>
  typeof error === "object" && error !== null && "original" in error ? error.original : undefined;

const sameError = (legacy: typeof LegacyErrorSchema.Type | undefined, error: unknown) => {
  const original = originalOf(error);
  expect(original).toBeInstanceOf(Error);
  if (!(original instanceof Error)) return;
  expect(original.name).toBe(legacy?.name);
  expect(original.message).toBe(legacy?.message);
};

interface HarnessExtra {
  readonly dispose?: boolean;
  readonly downloadPath?: string;
  readonly exclusion?: boolean;
  readonly immediate?: boolean;
  readonly powerCycle?: boolean;
  readonly restart?: boolean;
  readonly stops?: boolean;
  readonly waiting?: boolean;
}

const errorFields = (error: unknown) => {
  const original = originalOf(error);
  const target = original instanceof Error ? original : error;
  if (!(target instanceof Error)) return undefined;
  const code = "code" in target ? target.code : undefined;
  return { name: target.name, message: target.message, code };
};

const harness = Effect.fn("DesktopQueueHost.harness")(function* (
  mode: "persistent" | "memory" | "retry",
  downloads: number,
  caps: Layer.Layer<DesktopQueueCaps>,
  extra?: HarnessExtra
) {
  const trace: Array<TraceEvent> = [];
  const gate = yield* Deferred.make<void>();
  const entered = yield* Deferred.make<void>();
  const owners: string[] = [];
  const gated = Layer.effect(
    TaskPersistence,
    Effect.sync(() => {
      const memory = makeMemory().service;
      let loads = 0;
      return TaskPersistence.of({
        ...memory,
        loadAllTasks: Effect.suspend(() =>
          Effect.gen(function* () {
            if (loads === 0) yield* Deferred.succeed(entered, undefined);
            yield* Deferred.await(gate);
            loads += 1;
            if (mode === "retry" && loads === 1) {
              const original = new Error("startup sentinel");
              return yield* HostFailure.make({ original, legacyMessage: original.message });
            }
            return yield* memory.loadAllTasks;
          })
        ),
      });
    })
  );
  const connection = {
    path: "/fixture/db",
    exec: (sql: string) =>
      Effect.sync(() => {
        void sql;
        trace.push(["ddl"]);
      }),
    merge: Effect.succeed({ merged: false, tasksCopied: 0 }),
    borrow: Effect.sync(() => {
      trace.push(["borrowed", true, false]);
      return gated;
    }),
  };
  const inspectionLayer = Layer.succeed(RegistryInspection, {
    register: (owner: string, snapshot: () => RegistryCounts) => {
      owners.push(owner);
      void snapshot;
    },
  });
  const ports = Layer.mergeAll(
    Layer.succeed(DesktopQueueSettings, {
      get: Effect.fn("DesktopQueueHost.testSettings")(function* (key: string) {
        if (key === "downloadPath") return extra?.downloadPath ?? " /fixture/downloads ";
        if (key === "maxConcurrentDownloads") return downloads;
        if (key === "maxConcurrentTranscriptions") return 2;
        return undefined;
      }),
    }),
    Layer.succeed(DesktopQueuePaths, {
      downloads: Effect.succeed("/fixture/downloads"),
      userData: Effect.succeed("/fixture/userData"),
    }),
    Layer.succeed(DesktopQueueDatabase, {
      open: Effect.sync(() => {
        trace.push(["database"]);
        if (mode === "memory") throw failure("open", new Error("database sentinel"));
        return connection;
      }),
      countTasks: Effect.gen(function* () {
        trace.push(["database"]);
        if (mode === "memory") return yield* failure("count", new Error("database sentinel"));
        return { count: 7, path: "/fixture/db" };
      }),
    }),
    Layer.succeed(DesktopQueueLog, {
      info: Effect.fn("DesktopQueueHost.testInfo")(function* (message: string) {
        yield* Effect.sync(() => {
          trace.push(["info", message]);
        });
      }),
      warn: Effect.fn("DesktopQueueHost.testWarn")(function* (message: string) {
        yield* Effect.sync(() => {
          trace.push(["warn", message]);
        });
      }),
    }),
    Layer.succeed(DesktopQueuePublication, {
      publish: Effect.fn("DesktopQueueHost.testPublish")(function* () {
        yield* Effect.sync(() => {
          trace.push(["queue-ref", true]);
        });
      }),
    }),
    Layer.succeed(DesktopQueueLifecycle, {
      stopAutoTranscription: Effect.sync(() => {
        trace.push(["auto-stop"]);
      }),
    }),
    Layer.succeed(DesktopQueueProfiles, {
      rawStops: { instagram: () => undefined, onlyFans: () => undefined, fansly: () => undefined },
      onlyFans: Effect.sync(() => {
        trace.push(["profile-construct"]);
        return {
          stop: Effect.sync(() => {
            trace.push(["profile-stop"]);
          }),
        };
      }),
      fansly: Effect.sync(() => {
        trace.push(["profile-construct"]);
        return {
          stop: Effect.sync(() => {
            trace.push(["profile-stop"]);
          }),
        };
      }),
      instagram: Effect.sync(() => {
        trace.push(["instagram-construct"]);
        return InstagramProfileInspector.of({
          get: Effect.fn("DesktopQueueHost.testInstagramGet")(function* () {
            return yield* Effect.die("unused");
          }),
          list: Effect.die("unused"),
          inspect: Effect.fn("DesktopQueueHost.testInstagramInspect")(function* () {
            return yield* Effect.die("unused");
          }),
          request: Effect.fn("DesktopQueueHost.testInstagramRequest")(function* () {
            return yield* Effect.die("unused");
          }),
          cancel: Effect.fn("DesktopQueueHost.testInstagramCancel")(function* () {
            return false;
          }),
          cancelJob: Effect.fn("DesktopQueueHost.testInstagramCancelJob")(function* () {
            return false;
          }),
          jobs: Effect.succeed([]),
          stop: Effect.sync(() => {
            trace.push(["instagram-stop"]);
          }),
        });
      }),
    }),
    Layer.succeed(DesktopQueuePolicy, { idleQueueKickMs: 0 }),
    Layer.succeed(DesktopQueueObservation, {
      event: Effect.fn("DesktopQueueHost.testEvent")(function* (event: QueueTraceEvent) {
        yield* Effect.sync(() => {
          trace.push(event);
        });
      }),
    }),
    caps,
    Layer.succeed(DesktopQueueMemory, { persistence: gated }),
    Layer.succeed(DesktopPowerSave, {
      readActive: Effect.fn("DesktopQueueHost.testReadActive")(function* () {
        return yield* Effect.die("unused");
      }),
      startGuard: Effect.fn("DesktopQueueHost.testGuard")(function* () {
        yield* Effect.sync(() => {
          trace.push(["power-start"]);
        });
        return () => {
          trace.push(["power-stop"]);
        };
      }),
    }),
    Layer.succeed(DesktopQueueBlocker, {
      isStarted: Effect.fn("DesktopQueueHost.testBlockerStarted")(function* () {
        return false;
      }),
      start: Effect.fn("DesktopQueueHost.testBlockerStart")(function* () {
        return 1;
      }),
      stop: Effect.fn("DesktopQueueHost.testBlockerStop")(function* () {
        return true;
      }),
    }),
    Layer.succeed(OutputProbe, {
      filePresent: Effect.fnUntraced(function* () {
        return true;
      }),
    }),
    Layer.succeed(ProcessControl, {
      kill: Effect.fnUntraced(function* () {}),
      isAlive: Effect.fnUntraced(function* () {
        return false;
      }),
      startTime: Effect.fnUntraced(function* () {
        return null;
      }),
    }),
    Layer.succeed(TaskExecutor, {
      run: Effect.fn("DesktopQueueHost.testExecutor")(function* (context, sink) {
        yield* Effect.sync(() => {
          void context;
          void sink;
        });
        return {
          cancel: Effect.fn("DesktopQueueHost.testCancel")(function* () {}),
          pause: Effect.void,
        };
      }),
    }),
    inspectionLayer,
    admissionLayer.pipe(Layer.provide(inspectionLayer))
  );
  const body = Effect.gen(function* () {
    const host = yield* DesktopQueueHost;
    if (extra?.powerCycle === true) {
      const startFiber = yield* Effect.forkChild(host.start);
      let spins = 0;
      let enteredNow = yield* Deferred.isDone(entered);
      while (spins < 40 && !enteredNow) {
        yield* Effect.yieldNow;
        spins += 1;
        enteredNow = yield* Deferred.isDone(entered);
      }
      expect(enteredNow).toBe(true);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(startFiber);
      yield* host.stop;
      yield* host.start;
      yield* host.stop;
      const persistent = yield* host.persistent;
      const path = yield* host.dbPath;
      const first = yield* host.queue;
      const dir = yield* host.downloadDir;
      const power = Arr.filter(trace, (event) => event[0] === "power-start" || event[0] === "power-stop");
      yield* host.dispose;
      expect(Arr.filter(trace, (event) => event[0] === "power-start" || event[0] === "power-stop")).toEqual(power);
      return {
        trace: trace.slice(),
        host,
        persistent,
        path,
        first,
        dir,
        stops: [],
        starts: [],
        immediate: undefined,
        waiting: undefined,
        disposedUseFailed: false,
        exclusion: [],
        owners: owners.slice(),
        power,
      };
    }
    const view = yield* DesktopQueueView;
    const first = yield* host.queue;
    const second = yield* host.queue;
    expect(first).toBe(second);
    const viewed = yield* view.queue;
    const repeatedView = yield* view.queue;
    expect(viewed).toBe(repeatedView);
    expect(viewed).toBe(first);
    let ready = false;
    const signal = freshController().signal;
    const waiting = yield* Effect.forkChild(
      host.waitReady(signal).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            ready = true;
          })
        )
      )
    );
    const startFiber = yield* Effect.forkChild(host.start);
    const overlapFiber = yield* Effect.forkChild(host.start);
    let spins = 0;
    let enteredNow = yield* Deferred.isDone(entered);
    while (spins < 40 && !enteredNow) {
      yield* Effect.yieldNow;
      spins += 1;
      enteredNow = yield* Deferred.isDone(entered);
    }
    expect(enteredNow).toBe(true);
    let drain = 0;
    while (drain < 40) {
      yield* Effect.yieldNow;
      drain += 1;
    }
    const starts = Arr.filter(trace, (event) => event[0] === "start").length;
    trace.push(["shared-start", starts === 1, ready]);
    yield* Deferred.succeed(gate, undefined);
    const startExit = yield* Fiber.join(startFiber).pipe(Effect.exit);
    const overlapExit = yield* Fiber.join(overlapFiber).pipe(Effect.exit);
    if (mode === "retry") {
      trace.push(["failed-ready", ready]);
      expect(startExit.pipe(Exit.isFailure)).toBe(true);
      expect(overlapExit.pipe(Exit.isFailure)).toBe(true);
      expect(startExit.pipe(squashed, originalOf)).toBe(overlapExit.pipe(squashed, originalOf));
      sameError({ name: "Error", message: "startup sentinel" }, squashed(startExit));
      yield* host.start;
    } else {
      expect(Exit.isSuccess(startExit)).toBe(true);
      expect(Exit.isSuccess(overlapExit)).toBe(true);
    }
    yield* Fiber.join(waiting);
    yield* host.stop;
    const retained = yield* host.queue;
    trace.push(["retained-after-stop", retained === first]);
    yield* host.stop;
    expect(Arr.filter(owners, (owner) => owner === "queue").length).toBe(1);
    expect(Arr.filter(owners, (owner) => owner === "admission").length).toBe(1);
    const comparable = trace.slice();
    const dir = yield* host.downloadDir;
    let stops: ReadonlyArray<TraceEvent> = [];
    if (extra?.stops === true) {
      yield* host.instagramProfiles;
      const mark = trace.length;
      yield* host.stopProfileMappings;
      stops = trace.slice(mark);
    }
    if (extra?.restart === true) yield* host.start;
    const startEvents = Arr.filter(trace, (event) => event[0] === "start");
    let immediate: ReturnType<typeof errorFields> | undefined;
    if (extra?.immediate === true) {
      const controller = freshController();
      controller.abort();
      const exit = yield* host.waitReady(controller.signal).pipe(Effect.exit);
      immediate = exit.pipe(squashed, errorFields);
    }
    let waitingAbortFields: ReturnType<typeof errorFields> | undefined;
    if (extra?.waiting === true) {
      const controller = freshController();
      const fiber = yield* Effect.forkChild(host.waitReady(controller.signal));
      let turns = 0;
      while (turns < 8) {
        yield* Effect.yieldNow;
        turns += 1;
      }
      controller.abort(new Error("waiting sentinel"));
      const exit = yield* Fiber.join(fiber).pipe(Effect.exit);
      waitingAbortFields = exit.pipe(squashed, errorFields);
    }
    let exclusion: ReadonlyArray<string> = [];
    if (extra?.exclusion === true) {
      const lease = yield* ProfileLease;
      const owner = yield* host.admission;
      const direct = yield* SourceAdmission;
      expect(owner).toBe(direct);
      const order: string[] = [];
      const hold = yield* Deferred.make<void>();
      const profile = yield* Effect.forkChild(
        lease.run(
          "https://x.com/a",
          Effect.gen(function* () {
            order.push("profile-holds");
            yield* Deferred.await(hold);
          })
        )
      );
      let turns = 0;
      while (turns < 20 && order.length === 0) {
        yield* Effect.yieldNow;
        turns += 1;
      }
      const blocked = yield* owner.tryAcquire("https://www.x.com/held");
      expect(Option.isNone(blocked)).toBe(true);
      const queued = yield* Effect.forkChild(
        Effect.gen(function* () {
          const release = yield* owner.acquire("https://www.X.com/b");
          order.push("queue-granted");
          yield* release;
          order.push("queue-releases");
        })
      );
      yield* Deferred.succeed(hold, undefined);
      yield* Fiber.join(profile);
      yield* Fiber.join(queued);
      exclusion = order;
      const before = Arr.filter(owners, (name) => name === "queue").length;
      yield* view.queue;
      expect(Arr.filter(owners, (name) => name === "queue").length).toBe(before);
      expect(Arr.filter(owners, (name) => name === "admission").length).toBe(1);
    }
    let disposedUseFailed = false;
    if (extra?.dispose === true) {
      const controller = freshController();
      const pending = yield* Effect.forkChild(host.waitReady(controller.signal));
      let turns = 0;
      while (turns < 8) {
        yield* Effect.yieldNow;
        turns += 1;
      }
      yield* host.dispose;
      const pendingExit = yield* Fiber.join(pending).pipe(Effect.exit);
      expect(Exit.isFailure(pendingExit)).toBe(true);
      yield* host.dispose;
      const again = yield* host.queue.pipe(Effect.exit);
      disposedUseFailed = Exit.isFailure(again);
      expect(Arr.filter(trace, (event) => event[0] === "owned-closed").length).toBe(1);
    }
    const persistent = yield* host.persistent;
    const path = yield* host.dbPath;
    return {
      trace: comparable,
      host,
      persistent,
      path,
      first,
      dir,
      stops,
      starts: startEvents,
      immediate,
      waiting: waitingAbortFields,
      disposedUseFailed,
      exclusion,
      owners: owners.slice(),
    };
  });
  const stack = Layer.mergeAll(profileLeaseLayer).pipe(Layer.provideMerge(base), Layer.provideMerge(ports));
  trace.push(["before-queue", { queues: 0, borrowed: 0 }]);
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const context = yield* Layer.buildWithScope(stack, scope);
      return yield* body.pipe(Effect.provideContext(context));
    })
  );
});

it.effect(
  "differential startup, shared start, retry, stop, and one owner",
  () =>
    Effect.gen(function* () {
      const legacy = yield* readLegacy();
      const noopCaps = Layer.succeed(DesktopQueueCaps, {
        construction: Effect.fn("DesktopQueueHost.noopConstruction")(function* (queue, downloads, transcriptions) {
          yield* Effect.sync(() => {
            void queue;
            void downloads;
            void transcriptions;
          });
        }),
        restore: Effect.fn("DesktopQueueHost.noopRestore")(function* (queue) {
          yield* Effect.sync(() => {
            void queue;
          });
        }),
      });
      for (const row of legacy.rows) {
        const mode = row.mode === "memory" || row.mode === "retry" ? row.mode : "persistent";
        const actual = yield* harness(mode, 3, noopCaps);
        expect(actual.trace).toEqual(row.trace);
        expect(actual.persistent).toBe(row.persistent);
        expect(actual.path).toBe(row.path);
        const queues = Arr.filter(actual.trace, (event) => event[0] === "queue-construct").length;
        const borrowed = Arr.filter(actual.trace, (event) => event[0] === "borrowed").length;
        expect({ queues, borrowed }).toEqual(row.counts);
        if (row.result.error !== undefined) {
          expect(row.result.error.message).toBe("startup sentinel");
        }
      }
    }),
  20000
);

it.effect("cap zero falls back to 4 and download directories keep today's strings", () =>
  Effect.gen(function* () {
    const legacy = yield* readLegacy();
    const caps = Layer.succeed(DesktopQueueCaps, {
      construction: Effect.fn("DesktopQueueHost.noopConstruction")(function* () {}),
      restore: Effect.fn("DesktopQueueHost.noopRestore")(function* () {}),
    });
    const zero = yield* harness("persistent", 0, caps);
    const constructed = Option.getOrUndefined(Arr.findFirst(zero.trace, (event) => event[0] === "queue-construct"));
    expect(constructed?.[1]).toBe(legacy.cap);
    expect(constructed?.[1]).toBe(4);
    expect(zero.dir).toBe(legacy.spacedDir);
    const blank = yield* harness("persistent", 3, caps, { downloadPath: "" });
    expect(blank.dir).toBe(legacy.blankDir);
    const whitespace = yield* harness("persistent", 3, caps, { downloadPath: "   " });
    expect(whitespace.dir).toBe(legacy.whitespaceDir);
    const tab = yield* harness("persistent", 3, caps, { downloadPath: "\t\n" });
    expect(tab.dir).toBe(legacy.tabDir);
  })
);

it.effect("power save guard runs once per stop cycle", () =>
  Effect.gen(function* () {
    const legacy = yield* readLegacy();
    const noop = Layer.succeed(DesktopQueueCaps, {
      construction: Effect.fn("DesktopQueueHost.noopConstruction")(function* () {}),
      restore: Effect.fn("DesktopQueueHost.noopRestore")(function* () {}),
    });
    const actual = yield* harness("persistent", 3, noop, { powerCycle: true });
    expect(actual.power).toEqual(legacy.powerCycle);
  })
);

const noopCaps = Layer.succeed(DesktopQueueCaps, {
  construction: Effect.fn("DesktopQueueHost.noopConstruction")(function* () {}),
  restore: Effect.fn("DesktopQueueHost.noopRestore")(function* () {}),
});

it.effect(
  "profile mapping stop order, restart, aborts, and dispose",
  () =>
    Effect.gen(function* () {
      const legacy = yield* readLegacy();
      const stopped = yield* harness("persistent", 3, noopCaps, { stops: true });
      expect(stopped.stops).toEqual(legacy.stops);
      const restarted = yield* harness("persistent", 3, noopCaps, { restart: true });
      expect(restarted.starts).toEqual(legacy.starts);
      const aborted = yield* harness("memory", 3, noopCaps, { immediate: true, waiting: true });
      expect(aborted.immediate).toEqual(legacy.immediate.error);
      expect(aborted.waiting).toEqual(legacy.waiting.error);
      const disposed = yield* harness("memory", 3, noopCaps, { dispose: true });
      expect(disposed.disposedUseFailed).toBe(true);
    }),
  20000
);

it.effect(
  "profile and queue work share one source admission",
  () =>
    Effect.gen(function* () {
      const actual = yield* harness("memory", 3, noopCaps, { exclusion: true });
      expect(actual.exclusion).toEqual(["profile-holds", "queue-granted", "queue-releases"]);
      expect(Arr.filter(actual.owners, (owner) => owner === "queue").length).toBe(1);
      expect(Arr.filter(actual.owners, (owner) => owner === "admission").length).toBe(1);
    }),
  20000
);

it.effect(
  "live caps start the same persisted trace",
  () =>
    Effect.gen(function* () {
      const legacy = yield* readLegacy();
      const row = legacy.rows[0];
      if (row === undefined) return yield* Effect.die("missing persistent oracle row");
      const actual = yield* harness("persistent", 3, liveCaps);
      expect(actual.trace).toEqual(row.trace);
    }),
  20000
);

const readClients = Effect.fn("DesktopQueueHost.readClients")(function* (client: "borrowed" | "node") {
  const env = yield* spawnEnvironment(client);
  const result = Bun.spawnSync({
    cmd: ["node", "--import", "tsx", "apps/desktop/test/desktop-queue-host-clients.mjs"],
    cwd: process.cwd(),
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) return yield* Effect.die(new TextDecoder().decode(result.stderr));
  return yield* decodeClient(new TextDecoder().decode(result.stdout));
});

it.effect(
  "borrowed and node clients keep one handle and BEGIN IMMEDIATE",
  () =>
    Effect.gen(function* () {
      const borrowed = yield* readClients("borrowed");
      const node = yield* readClients("node");
      expect(borrowed).toEqual({ client: "borrowed", handles: 1, beginImmediate: true, plainBegin: false });
      expect(node.client).toBe("node");
      expect(node.handles).toBe(1);
      expect(node.beginImmediate).toBe(true);
      expect(node.plainBegin).toBe(false);
    }),
  20000
);

it.effect("applyConcurrency swallows cap failures like legacy void", () =>
  Effect.gen(function* () {
    const legacy = yield* readLegacy();
    let constructionCalls = 0;
    const failingCaps = Layer.succeed(DesktopQueueCaps, {
      construction: Effect.fn("DesktopQueueHost.failConstruction")(function* () {
        constructionCalls += 1;
        if (constructionCalls > 1) {
          const original = new Error("setMaxPerGroup sentinel");
          return yield* failure("group", original);
        }
      }),
      restore: Effect.fn("DesktopQueueHost.noopRestore")(function* () {}),
    });
    const actual = yield* harness("memory", 3, failingCaps);
    const exit = yield* actual.host.applyConcurrency.pipe(Effect.exit);
    expect(legacy.applyConcurrency.value).toBe(true);
    expect(Exit.isSuccess(exit)).toBe(true);
    const rejected = legacy.applyConcurrency.rejected[0];
    expect(rejected?.message).toBe("setMaxPerGroup sentinel");
  })
);

it.effect("it.effect executes the generator body", () => Effect.sync(() => expect(1).toBe(1)));
