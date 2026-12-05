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
        cancel: unexpected,
        findDuplicateDownload: unexpected,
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
        rawProfileStops: { fansly: () => {}, instagram: () => {}, onlyFans: () => {} },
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
