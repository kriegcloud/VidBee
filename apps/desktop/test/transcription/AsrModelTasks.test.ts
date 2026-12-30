import { expect, it } from "@effect/vitest";
import { Task } from "@vidbee/task-queue/Task.model";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { makeAsrModelExecutor } from "../../src/main/lib/AsrModelTasks.executor.js";
import { asrModelTasksLayer } from "../../src/main/lib/AsrModelTasks.layer.js";
import { DesktopQueueHost } from "../../src/main/lib/DesktopQueueHost.service.js";
import { AsrModelTasks } from "../../src/main/lib/DesktopTranscript.service.js";
import type { ExecutorEvent } from "@vidbee/task-queue/TaskExecutor.service";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type { ModelStatus } from "@vidbee/transcription/Model.model";
import type { Models } from "@vidbee/transcription/Models.service";

const unused = Effect.die("Unexpected ASR fixture operation");
const unexpected = () => unused;
const nativeTask = Task.make({
  id: "model",
  kind: "model-download",
  parentId: null,
  input: { kind: "model-download", url: "asr:whisper-base", options: { asrTier: "whisper-base" } },
  priority: 10,
  groupKey: "model-download",
  status: "queued",
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 0,
  attempt: 0,
  maxAttempts: 1,
  nextRetryAt: null,
  progress: EMPTY_PROGRESS,
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const rawProfileStops: DesktopQueueHost["Service"]["rawProfileStops"] = {
  fansly: () => undefined,
  instagram: () => undefined,
  onlyFans: () => undefined,
};
/** A queue without tasks. A test replaces the operations that it needs. */
const idleQueue: TaskQueueShape = {
  add: unexpected,
  get: unexpected,
  list: () => Effect.succeed({ tasks: [], nextCursor: null }),
  subscribe: unexpected,
  cancel: unexpected,
  findDuplicateDownload: unexpected,
  getRecentAttempts: unexpected,
  getTaskLog: unexpected,
  hasTask: unexpected,
  importCompleted: unexpected,
  on: unexpected,
  pause: unexpected,
  reconcileQueue: unused,
  relocateFileReferences: unexpected,
  removeFromHistory: unexpected,
  rename: unexpected,
  resume: unexpected,
  retryManual: unexpected,
  setMaxConcurrency: unexpected,
  setMaxConcurrentDownloads: unexpected,
  setMaxPerGroup: unexpected,
  start: unused,
  stats: unused,
  stop: unused,
};

it.effect("keeps ASR package progress and emits one cancellation after removing its model subscription", () =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const entered = Deferred.makeUnsafe<void>();
    const cancelled = Deferred.makeUnsafe<void>();
    let unsubscribed = false;
    const observed: ExecutorEvent[] = [];
    const status: ModelStatus = {
      ready: false,
      version: "fixture",
      bytes: 20,
      files: [],
      tiers: [],
      downloading: null,
      downloads: [{ tier: "whisper-base", url: "fixture", received: 7, total: 13 }],
    };
    const executor = makeAsrModelExecutor({
      scope,
      now: Effect.succeed(100),
      loadModels: Effect.succeed({
        status: () => unused,
        ensureReady: () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(cancelled)), Effect.as(status)),
        cancelDownload: () => Deferred.succeed(cancelled, undefined).pipe(Effect.as(status)),
        subscribe: (sink) =>
          sink.emit(status).pipe(
            Effect.as(
              Effect.sync(() => {
                unsubscribed = true;
              })
            )
          ),
      }),
    });
    const handle = yield* executor.run(
      {
        taskId: nativeTask.id,
        attemptId: "attempt",
        attemptNumber: 1,
        input: nativeTask.input,
      },
      {
        emit: (event) =>
          Effect.sync(() => {
            if (event.type === "finish") expect(unsubscribed).toBe(true);
            observed.push(event);
          }),
      }
    );
    yield* Deferred.await(entered);
    yield* handle.pause;
    expect(observed).toMatchObject([
      { type: "std", line: "Downloading ASR package whisper-base" },
      { type: "progress", progress: { bytesDownloaded: 7, bytesTotal: 13, ticks: 100 } },
      { type: "finish", result: { type: "cancelled" }, closedAt: 100 },
    ]);
  })
);

it.effect(
  "shares pending same-tier admission, preserves the first creation, and unsubscribes an immediate waiter",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let persisted: Task | undefined;
      let subscriptions = 0;
      let removals = 0;
      let adds = 0;
      const queue: TaskQueueShape = {
        ...idleQueue,
        add: Effect.fnUntraced(function* (request) {
          adds++;
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(release);
          persisted = { ...nativeTask, input: request.input };
          return { id: nativeTask.id };
        }),
        get: () => Effect.sync(() => persisted),
        list: () => Effect.sync(() => ({ tasks: persisted === undefined ? [] : [persisted], nextCursor: null })),
        subscribe: () =>
          Effect.sync(() => {
            subscriptions++;
            return () => {
              removals++;
            };
          }),
      };
      const queueLayer = Layer.succeed(DesktopQueueHost, {
        queue: Effect.succeed(queue),
        admission: unused,
        downloadDir: unused,
        fanslyProfiles: unused,
        onlyFansProfiles: unused,
        instagramProfiles: unused,
        prepareStop: unused,
        stop: unused,
        sealStart: Effect.succeed(false),
        stopAfterStart: unused,
        waitReady: unexpected,
        persistent: unused,
        dbPath: unused,
        applyConcurrency: unused,
        rawProfileStops,
        stopProfileMappings: unused,
        dispose: unused,
        start: unused,
      });
      const lifetime = yield* Scope.make();
      const context = yield* Layer.buildWithScope(
        asrModelTasksLayer({
          models: unused,
          queueExists: Effect.succeed(true),
          readQueueSnapshot: () => persisted,
          randomId: Effect.succeed(nativeTask.id),
          machine: unused,
          language: unused,
          activeTier: unused,
          announceModels: unexpected,
          providerIsCloud: unused,
          selectTier: unexpected,
          broadcastModelPrep: unused,
        }).pipe(Layer.provide(queueLayer)),
        lifetime
      );
      const owner = Context.get(context, AsrModelTasks);
      const provenance = { threadId: "thread", promptId: "prompt", downloadId: "download" };
      const first = yield* owner
        .enqueueAsrModelDownload("whisper-base", { origin: "agent", agentConversation: provenance })
        .pipe(Effect.forkScoped({ startImmediately: true }));
      yield* Deferred.await(entered);
      const second = yield* owner
        .enqueueAsrModelDownload("whisper-base")
        .pipe(Effect.forkScoped({ startImmediately: true }));
      yield* Deferred.succeed(release, undefined);
      const initial = yield* Fiber.join(first);
      const duplicate = yield* Fiber.join(second);
      expect(duplicate).toEqual({ created: false, task: initial.task });
      expect(initial.created).toBe(true);
      expect(initial.task.input.options?.agentConversation).toBe(provenance);
      expect(adds).toBe(1);
      persisted = { ...initial.task, status: "completed" };
      yield* owner.waitForAsrModelTask(nativeTask.id);
      expect([subscriptions, removals]).toEqual([1, 1]);
      persisted = initial.task;
      const waiting = yield* owner
        .waitForAsrModelTask(nativeTask.id)
        .pipe(Effect.flip, Effect.forkScoped({ startImmediately: true }));
      expect([subscriptions, removals]).toEqual([2, 1]);
      yield* Scope.close(lifetime, Exit.void);
      const stopped = yield* Fiber.join(waiting);
      expect(stopped.original).toMatchObject({ name: "AbortError" });
      expect([subscriptions, removals]).toEqual([2, 2]);
      expect(persisted.status).toBe("queued");
    })
);

it.effect("announces the models that are left after one is deleted, and selects only a ready model", () =>
  Effect.gen(function* () {
    const calls: unknown[] = [];
    const left: ModelStatus = {
      ready: true,
      version: "fixture",
      bytes: 20,
      files: [],
      tiers: [{ id: "minimal", family: "sense-voice", bytes: 1, qualityRank: 1, ready: true }],
      downloading: null,
      downloads: [],
    };
    const models: Models["Service"] = {
      modelsDir: "/fixture",
      cancelDownload: unexpected,
      ensureReady: unexpected,
      ensureReadyAllowCancel: unexpected,
      incompleteModelIssue: unexpected,
      pathById: unexpected,
      pathByRole: unexpected,
      pathFor: unexpected,
      redownload: unused,
      removeTier: (tier) =>
        Effect.sync(() => {
          calls.push(["remove", tier]);
          return left;
        }),
      status: () => Effect.succeed(left),
      subscribe: unexpected,
    };
    const context = yield* Layer.build(
      asrModelTasksLayer({
        models: Effect.succeed(models),
        queueExists: Effect.succeed(true),
        readQueueSnapshot: () => undefined,
        randomId: unused,
        machine: Effect.succeed({
          arch: "x64",
          class: "mid",
          cpuCount: 8,
          gpu: "unknown",
          gpuName: null,
          os: "linux",
          ramBytes: 16,
        }),
        language: Effect.succeed("en"),
        activeTier: Effect.succeed("minimal"),
        announceModels: (status) => Effect.sync(() => void calls.push(["announce", status])),
        providerIsCloud: Effect.succeed(false),
        selectTier: (tier) => Effect.sync(() => void calls.push(["select", tier])),
        broadcastModelPrep: Effect.sync(() => void calls.push(["broadcast"])),
      }).pipe(Layer.provide(Layer.mock(DesktopQueueHost, { queue: Effect.succeed(idleQueue), rawProfileStops })))
    );
    const owner = Context.get(context, AsrModelTasks);
    const status = yield* owner.deleteAsrTier("whisper-base");
    expect(status).toMatchObject(left);
    expect(calls).toEqual([["remove", "whisper-base"], ["broadcast"], ["announce", status]]);
    calls.length = 0;
    yield* owner.setActiveAsrTier("minimal");
    expect(calls).toEqual([["select", "minimal"], ["broadcast"]]);
  })
);
