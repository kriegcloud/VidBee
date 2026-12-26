import { TERMINAL_STATUSES } from "@vidbee/task-queue/types";
import { isAsrTierId, MINIMAL_MODEL_GROUPS, recommendAsrModels, toModelPrepStatus } from "@vidbee/transcription";
import * as A from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import { DesktopQueueHost } from "./DesktopQueueHost.service.js";
import { AsrModelTasks } from "./DesktopTranscript.service.js";
import { messageOf } from "./MediaFiles.driver.js";
import { originalFailure } from "./OriginalFailure.errors.js";
import type { Task, TaskCreationMetadata } from "@vidbee/task-queue/Task.model";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type { AsrTierId } from "@vidbee/transcription/Literal.model";
import type { MachineProfileStatus, ModelPrepStatus, ModelStatus } from "@vidbee/transcription/Model.model";
import type { Models } from "@vidbee/transcription/Models.service";
import type { MainFailure } from "./DesktopTranscript.errors.js";

type Operation<A> = Effect.Effect<A, MainFailure>;
type Admission = { readonly created: boolean; readonly task: Readonly<Task> };

/** Existing settings, hardware, model owner and queue host observations for ASR tasks.
 * @category type-level
 * @since 0.0.0
 */
export interface AsrModelHost {
  readonly activeTier: Operation<AsrTierId>;
  readonly announceModels: (status: ModelStatus) => Operation<void>;
  readonly broadcastModelPrep: Operation<void>;
  readonly language: Operation<string>;
  readonly machine: Operation<MachineProfileStatus>;
  readonly models: Operation<Models["Service"]>;
  readonly providerIsCloud: Operation<boolean>;
  readonly queueExists: Operation<boolean>;
  readonly randomId: Operation<string>;
  readonly readQueueSnapshot: (effect: Effect.Effect<Readonly<Task> | undefined>) => Readonly<Task> | undefined;
  readonly selectTier: (tier: AsrTierId) => Operation<void>;
}

const cancelled = () => Object.assign(new Error("ASR model download cancelled or paused"), { name: "AbortError" });
const modelFailure = (operation: string, original: Error) =>
  originalFailure({ operation, original, legacyMessage: original.message });
const forwardFailure = (operation: string) => (error: unknown) =>
  originalFailure({
    operation,
    original: P.hasProperty(error, "original") ? error.original : P.hasProperty(error, "cause") ? error.cause : error,
    legacyMessage:
      P.hasProperty(error, "legacyMessage") && P.isString(error.legacyMessage) ? error.legacyMessage : messageOf(error),
  });
const activeTask = (task: Readonly<Task>) => !HashSet.has(TERMINAL_STATUSES, task.status);

/** Owns model admission, readiness and cancellation under the acquired desktop queue and model managers.
 * **Example** (Select the model-task layer)
 * ```ts
 * import { asrModelTasksLayer } from "./AsrModelTasks.layer.js"
 * void asrModelTasksLayer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const asrModelTasksLayer = (host: AsrModelHost) =>
  Layer.effect(AsrModelTasks)(
    Effect.gen(function* () {
      const queueHost = yield* DesktopQueueHost;
      const admissions = MutableHashMap.empty<AsrTierId, Deferred.Deferred<Admission, MainFailure>>();
      let waiting = HashSet.empty<Deferred.Deferred<void, MainFailure>>();
      let closing = false;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          closing = true;
          for (const waiter of waiting)
            Deferred.doneUnsafe(waiter, Exit.fail(modelFailure("waitForAsrModelTask", cancelled())));
        })
      );
      const queue = Effect.gen(function* () {
        if (!(yield* host.queueExists))
          return yield* modelFailure("AsrModelTasks.queue", new Error("desktop task queue is not initialized"));
        return yield* queueHost.queue.pipe(Effect.mapError(forwardFailure("AsrModelTasks.queue")));
      });
      const listAsrModelTasks = Effect.fnUntraced(function* (tier?: AsrTierId) {
        const owner = yield* queue;
        let cursor: string | null = null;
        let tasks: Readonly<Task>[] = [];
        do {
          const page: Effect.Success<ReturnType<TaskQueueShape["list"]>> = yield* owner.list({
            kind: "model-download",
            limit: 500,
            cursor,
          });
          tasks = A.appendAll(
            tasks,
            tier === undefined ? page.tasks : A.filter(page.tasks, (task) => task.input.options?.asrTier === tier)
          );
          cursor = page.nextCursor;
        } while (cursor !== null && cursor.length > 0);
        return tasks;
      });

      const admit = Effect.fnUntraced(function* (tier: AsrTierId, creation: TaskCreationMetadata) {
        const tasks = yield* listAsrModelTasks(tier);
        const existing = O.getOrUndefined(A.findFirst(tasks, activeTask));
        if (existing !== undefined) return { created: false, task: existing };
        const owner = yield* queue;
        const id = yield* host.randomId;
        yield* owner
          .add({
            id,
            groupKey: "model-download",
            input: {
              kind: "model-download",
              url: `asr:${tier}`,
              title: `ASR: ${tier}`,
              options: { asrTier: tier, ...creation },
            },
          })
          .pipe(Effect.mapError(forwardFailure("enqueueAsrModelDownload")));
        const task = yield* owner.get(id);
        if (task === undefined)
          return yield* modelFailure("enqueueAsrModelDownload", new Error("ASR download task was not persisted"));
        return { created: true, task };
      });

      const enqueueAsrModelDownload = Effect.fn("AsrModelTasks.enqueue")(function* (
        tier: string,
        creation: TaskCreationMetadata = { origin: "manual" }
      ) {
        if (!isAsrTierId(tier)) return yield* modelFailure("enqueueAsrModelDownload", new Error("Unknown ASR tier"));
        const found = O.getOrUndefined(MutableHashMap.get(admissions, tier));
        if (found !== undefined) {
          const result = yield* Deferred.await(found);
          yield* Effect.yieldNow;
          return { ...result, created: false };
        }
        const pending = Deferred.makeUnsafe<Admission, MainFailure>();
        return yield* Effect.uninterruptible(
          Effect.gen(function* () {
            // Queue callbacks can reenter admission during its synchronous prefix.
            const fiber = yield* Effect.forkChild(admit(tier, creation), { startImmediately: true });
            MutableHashMap.set(admissions, tier, pending);
            const exit = yield* Fiber.await(fiber);
            MutableHashMap.remove(admissions, tier);
            Deferred.doneUnsafe(pending, exit);
            return yield* Deferred.await(pending);
          })
        );
      });

      const waitForAsrModelTask = Effect.fn("AsrModelTasks.wait")(function* (id: string) {
        if (closing) return yield* modelFailure("waitForAsrModelTask", cancelled());
        const owner = yield* queue;
        const result = Deferred.makeUnsafe<void, MainFailure>();
        let release: (() => void) | undefined;
        const unsubscribe = () => {
          const current = release;
          release = undefined;
          current?.();
        };
        const check = () => {
          const task = host.readQueueSnapshot(owner.get(id));
          if (task !== undefined && activeTask(task) && task.status !== "paused") return;
          unsubscribe();
          if (task?.status === "failed")
            Deferred.doneUnsafe(
              result,
              Exit.fail(
                modelFailure(
                  "waitForAsrModelTask",
                  new Error(task.lastError?.rawMessage ?? "ASR model download failed")
                )
              )
            );
          else if (task?.status === "completed") Deferred.doneUnsafe(result, Exit.void);
          else Deferred.doneUnsafe(result, Exit.fail(modelFailure("waitForAsrModelTask", cancelled())));
        };
        yield* Effect.acquireUseRelease(
          owner.subscribe(check),
          (stop) =>
            Effect.sync(() => {
              release = stop;
              if (closing) Deferred.doneUnsafe(result, Exit.fail(modelFailure("waitForAsrModelTask", cancelled())));
              else {
                waiting = HashSet.add(waiting, result);
                check();
              }
            }).pipe(Effect.andThen(Deferred.await(result))),
          () =>
            Effect.sync(() => {
              waiting = HashSet.remove(waiting, result);
              unsubscribe();
            })
        );
      });

      const readTranscriptionModelPrep = Effect.gen(function* (): Effect.fn.Return<ModelPrepStatus, MainFailure> {
        if (yield* host.providerIsCloud) return { ready: true, downloading: false, percent: 100 };
        const owner = yield* host.models;
        const tier = yield* host.activeTier;
        return yield* owner
          .status(MINIMAL_MODEL_GROUPS, [tier])
          .pipe(Effect.mapBoth({ onSuccess: toModelPrepStatus, onFailure: forwardFailure("GetModelPrepStatus") }));
      });

      const getTranscriptionModelStatus = Effect.gen(function* () {
        const owner = yield* host.models;
        const status = yield* owner.status().pipe(Effect.mapError(forwardFailure("GetModelStatus")));
        const machine = yield* host.machine;
        const language = yield* host.language;
        const prep = yield* readTranscriptionModelPrep;
        const pending = (yield* host.queueExists) ? yield* listAsrModelTasks() : [];
        return {
          ...status,
          ready: prep.ready,
          pendingTiers: A.flatMap(pending, (task) => {
            const tier = task.input.options?.asrTier;
            return isAsrTierId(tier) &&
              (task.status === "queued" ||
                task.status === "running" ||
                task.status === "processing" ||
                task.status === "retry-scheduled")
              ? [tier]
              : [];
          }),
          language,
          machine,
          recommended: recommendAsrModels({
            arch: machine.arch,
            cpuCount: machine.cpuCount,
            gpu: machine.gpu,
            language,
            os: machine.os,
            ramBytes: machine.ramBytes,
          }),
        };
      });

      const statusForTier = (tier: AsrTierId) =>
        host.models.pipe(
          Effect.flatMap((owner) => owner.status(["asr"], [tier]).pipe(Effect.mapError(forwardFailure("EnsureTier"))))
        );
      const ensureAsrTier = Effect.fn("AsrModelTasks.ensure")(function* (tier: AsrTierId) {
        const ready = yield* statusForTier(tier);
        if (ready.ready) return ready;
        const { task } = yield* enqueueAsrModelDownload(tier);
        if (task.status === "paused") {
          const owner = yield* queue;
          yield* owner.resume(task.id).pipe(Effect.mapError(forwardFailure("EnsureTier")));
        }
        yield* waitForAsrModelTask(task.id);
        return yield* statusForTier(tier);
      });

      return {
        listAsrModelTasks,
        enqueueAsrModelDownload,
        waitForAsrModelTask,
        readTranscriptionModelPrep,
        getTranscriptionModelStatus,
        ensureAsrTier,
        redownloadTranscriptionModels: host.models.pipe(
          Effect.flatMap((owner) => owner.redownload.pipe(Effect.mapError(forwardFailure("RedownloadModels"))))
        ),
        setActiveAsrTier: Effect.fn("AsrModelTasks.select")(function* (tier) {
          const status = yield* ensureAsrTier(tier);
          if (!A.some(status.tiers, (item) => item.id === tier && item.ready))
            return yield* modelFailure("SetTier", cancelled());
          yield* host.selectTier(tier);
          yield* host.broadcastModelPrep;
          const owner = yield* host.models;
          return yield* owner.status(undefined, [tier]).pipe(Effect.mapError(forwardFailure("SetTier")));
        }),
        cancelAsrTier: Effect.fn("AsrModelTasks.cancel")(function* (tier) {
          const tasks = yield* listAsrModelTasks(tier);
          if (A.some(tasks, activeTask)) {
            const owner = yield* queue;
            for (const task of A.filter(tasks, activeTask))
              yield* owner.cancel(task.id, "user").pipe(Effect.mapError(forwardFailure("CancelTier")));
          }
          const owner = yield* host.models;
          yield* owner.cancelDownload(tier).pipe(Effect.mapError(forwardFailure("CancelTier")));
          return yield* getTranscriptionModelStatus;
        }),
        deleteAsrTier: Effect.fn("AsrModelTasks.delete")(function* (tier) {
          if ((yield* host.activeTier) === tier)
            return yield* modelFailure("DeleteTier", new Error("cannot delete the active ASR model"));
          const tasks = yield* listAsrModelTasks(tier);
          if (A.some(tasks, activeTask))
            return yield* modelFailure(
              "DeleteTier",
              new Error("Cancel the queued ASR download before deleting its model")
            );
          const owner = yield* host.models;
          yield* owner.removeTier(tier).pipe(Effect.mapError(forwardFailure("DeleteTier")));
          yield* host.broadcastModelPrep;
          const status = yield* getTranscriptionModelStatus;
          yield* host.announceModels(status);
          return status;
        }),
      } satisfies AsrModelTasks["Service"];
    })
  );
