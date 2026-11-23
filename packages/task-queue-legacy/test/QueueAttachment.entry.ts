import { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import { OutputProbe } from "@vidbee/task-queue/OutputProbe.service";
import { ProcessControl } from "@vidbee/task-queue/ProcessControl.service";
import { QueueRandom } from "@vidbee/task-queue/QueueRandom.service";
import { QueueTimers } from "@vidbee/task-queue/QueueTimers.service";
import { layer as admissionLayer } from "@vidbee/task-queue/SourceAdmission.layer";
import { layer as eventsLayer } from "@vidbee/task-queue/TaskEvents.layer";
import { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import { layerMemory } from "@vidbee/task-queue/TaskPersistence.layer";
import { internalLayers, layer as queueLayer } from "@vidbee/task-queue/TaskQueue.layer";
import { TaskQueue } from "@vidbee/task-queue/TaskQueue.service";
import { layer as storeLayer } from "@vidbee/task-queue/TaskStore.layer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { legacyError } from "../src/bridge/errors.js";
import { runLegacyPromise, runLegacySync } from "../src/bridge/runtime.js";
import { layer as attachmentLayer } from "../src/QueueAttachment.layer.js";
import { QueueAttachment } from "../src/QueueAttachment.service.js";
import type { ExecutorContext } from "@vidbee/task-queue/Executor.model";
import type { ExecutorSink } from "@vidbee/task-queue/TaskExecutor.service";
import type { TaskQueueOptions } from "@vidbee/task-queue/TaskQueue.layer";
import type { LegacyQueueRunners } from "../src/bridge/runtime.js";

/**
 * Owns a real strict queue runtime for the allocation and shared-state oracle.
 *
 * **Example** (Inspect the fixture factory)
 *
 * ```ts
 * import { makeOwner } from "./QueueAttachment.entry.js"
 * makeOwner.name // => "makeOwner"
 * ```
 *
 * @category testing
 * @since 0.0.0
 */
export const makeOwner = (options: TaskQueueOptions = { idleQueueKickMs: 0 }) => {
  let constructed = 0;
  let released = 0;
  let timers = 0;
  const pauseCalls: string[] = [];
  let duringStart: ((context: ExecutorContext) => Effect.Effect<void>) | undefined;
  const queueOptions = { idleQueueKickMs: 0, ...options };
  const dependencies = Layer.mergeAll(
    storeLayer,
    eventsLayer,
    layerMemory,
    admissionLayer,
    LegacyTiming.layer,
    Layer.succeed(QueueTimers, {
      now: Effect.succeed(1000),
      sleep: Effect.fn("AttachmentFixture")(() => Effect.never),
      after: Effect.fn("AttachmentFixture")(() =>
        Effect.sync(() => {
          timers++;
          return Effect.void;
        })
      ),
    }),
    Layer.succeed(QueueRandom, { next: Effect.succeed(0), uuid: Effect.succeed("attempt") }),
    Layer.succeed(OutputProbe, { filePresent: Effect.fn("AttachmentFixture")(() => Effect.succeed(true)) }),
    Layer.succeed(ProcessControl, {
      kill: Effect.fn("AttachmentFixture")(() => Effect.void),
      isAlive: Effect.fn("AttachmentFixture")(() => Effect.succeed(false)),
      startTime: Effect.fn("AttachmentFixture")(() => Effect.succeed(null)),
    }),
    Layer.succeed(TaskExecutor, {
      run: Effect.fn("AttachmentFixture")(function* (context: ExecutorContext, sink: ExecutorSink) {
        if (duringStart !== undefined) yield* duringStart(context);
        const finish = sink.emit({
          type: "finish",
          taskId: context.taskId,
          attemptId: context.attemptId,
          closedAt: 1001,
          stdoutTail: "",
          stderrTail: "",
          result: { type: "cancelled" },
        });
        return {
          cancel: Effect.fn("AttachmentFixture.cancel")(() => finish),
          pause: Effect.sync(() => {
            pauseCalls.push("pause");
          }).pipe(Effect.andThen(finish)),
        };
      }),
    })
  );
  const queue = queueLayer(queueOptions).pipe(
    Layer.provideMerge(internalLayers(queueOptions).pipe(Layer.provideMerge(dependencies)))
  );
  const counted = Layer.effect(
    TaskQueue,
    Effect.acquireRelease(
      Effect.flatMap(TaskQueue, (service) =>
        Effect.sync(() => {
          constructed++;
          return service;
        })
      ),
      () =>
        Effect.sync(() => {
          released++;
        })
    )
  ).pipe(Layer.provideMerge(queue));
  const runtime = ManagedRuntime.make(counted);
  const service = runtime.runSync(TaskQueue);
  const runners: LegacyQueueRunners = {
    sync: (effect) => runLegacySync(runtime, effect, legacyError),
    promise: (effect) => runLegacyPromise(runtime, effect, legacyError),
  };
  const attach = () =>
    runtime.runSync(
      Effect.scoped(
        Layer.build(attachmentLayer(runners).pipe(Layer.provide(Layer.succeed(TaskQueue, service)))).pipe(
          Effect.map((context) => Context.get(context, QueueAttachment).api)
        )
      )
    );
  return {
    service,
    runners,
    attach,
    counts: () => ({ constructed, released, timers }),
    pauseCalls: () => pauseCalls.slice(),
    during(effect: (context: ExecutorContext) => Effect.Effect<void>) {
      duringStart = effect;
    },
    dispose: Effect.callback<void>((resume) => {
      runtime.dispose().then(
        () => resume(Effect.void),
        (cause) => resume(Effect.die(cause))
      );
    }),
    promise: <A>(run: () => Promise<A>) =>
      Effect.callback<A>((resume) => {
        run().then(
          (value) => resume(Effect.succeed(value)),
          (cause) => resume(Effect.die(cause))
        );
      }),
  };
};
