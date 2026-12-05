import { classify, sanitizeOutput, virtualError } from "@vidbee/task-queue/classifier";
import { HostFailure } from "@vidbee/task-queue/TaskQueue.errors";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import { isAsrTierId } from "@vidbee/transcription/asr";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import { messageOf } from "./MediaFiles.driver.js";
import type { ExecutorFinishEvent } from "@vidbee/task-queue/Executor.model";
import type { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import type { Models } from "@vidbee/transcription/Models.service";
import type { TranscriptionError } from "@vidbee/transcription/Transcription.errors";
import type * as Scope from "effect/Scope";

type Provider = Pick<Models["Service"], "status" | "subscribe" | "ensureReady" | "cancelDownload">;
const queueFailure = (original: unknown) => HostFailure.make({ original, legacyMessage: messageOf(original) });
const modelQueueFailure = (error: TranscriptionError) => {
  const original = error.cause ?? error;
  return queueFailure(original);
};

/** Downloads one ASR package and publishes the durable queue attempt's progress and outcome.
 * **Example** (Select the native package executor)
 * ```ts
 * import { makeAsrModelExecutor } from "./AsrModelTasks.executor.js"
 * void makeAsrModelExecutor
 * ```
 * @category services
 * @since 0.0.0
 */
export const makeAsrModelExecutor = ({
  loadModels,
  scope,
  now,
}: {
  readonly loadModels: Effect.Effect<Provider, TranscriptionError>;
  readonly scope: Scope.Scope;
  readonly now: Effect.Effect<number>;
}): TaskExecutor["Service"] => ({
  run: Effect.fn("AsrModelTasks.execute")(function* (context, sink) {
    const identity = { taskId: context.taskId, attemptId: context.attemptId };
    const tier = context.input.options?.asrTier;
    let manager: Provider | undefined;
    let cancelled = false;
    let unsubscribe = Effect.void;
    let log = "";

    const report = (line: string) =>
      Effect.suspend(() => {
        log = Str.slice(-8000)(`${log}${line}\n`);
        return sink.emit({ ...identity, type: "std", stream: "stdout", line });
      });
    const finish = (result: ExecutorFinishEvent["result"], stderrTail = "") =>
      now.pipe(
        Effect.flatMap((closedAt) =>
          sink.emit({ ...identity, type: "finish", result, closedAt, stdoutTail: log, stderrTail })
        )
      );

    const work = Effect.gen(function* () {
      if (!isAsrTierId(tier)) return yield* queueFailure(new Error("Unknown ASR tier"));
      const models = yield* loadModels.pipe(Effect.mapError(modelQueueFailure));
      manager = models;
      if (cancelled) return;
      yield* report(`Downloading ASR package ${tier}`);
      unsubscribe = yield* models
        .subscribe({
          emit: (status) => {
            const transfers = A.filter(status.downloads, (item) => item.tier === tier);
            return now.pipe(
              Effect.flatMap((ticks) =>
                sink.emit({
                  ...identity,
                  type: "progress",
                  enteredProcessing: false,
                  progress: {
                    ...EMPTY_PROGRESS,
                    bytesDownloaded: A.reduce(transfers, 0, (sum, item) => sum + item.received),
                    bytesTotal:
                      transfers.length > 0 && A.every(transfers, (item) => item.total !== null)
                        ? A.reduce(transfers, 0, (sum, item) => sum + (item.total ?? 0))
                        : null,
                    ticks,
                  },
                })
              )
            );
          },
        })
        .pipe(Effect.mapError(modelQueueFailure));

      yield* models.ensureReady({ groups: ["asr"], tiers: [tier] }).pipe(Effect.mapError(modelQueueFailure));
      if (cancelled) return;
      const status = yield* models.status(["asr"], [tier]).pipe(Effect.mapError(modelQueueFailure));
      const file = A.head(status.files);
      if (!status.ready || file._tag === "None" || !file.value.present || file.value.bytes <= 0) {
        return yield* queueFailure(
          Object.assign(new Error("ASR package is not ready after download"), {
            code: "ASR_OUTPUT_MISSING",
          })
        );
      }
      yield* report(`ASR package ${tier} is ready`);
      yield* finish({
        type: "success",
        output: { filePath: file.value.path, size: status.bytes, durationMs: null, sha256: null },
      });
    });

    const done = yield* Effect.forkIn(
      work.pipe(
        Effect.catchCause((cause) => {
          if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
          if (cancelled) return Effect.void;
          const failure = Cause.squash(cause);
          const error = P.hasProperty(failure, "original") ? failure.original : failure;
          const message = sanitizeOutput(messageOf(error));
          return now.pipe(
            Effect.flatMap((time) => {
              const classified =
                P.hasProperty(error, "code") && error.code === "ASR_OUTPUT_MISSING"
                  ? virtualError("output-missing", message)
                  : classify({ stderr: message, exitCode: 1 }, time);
              return finish(
                {
                  type: "error",
                  error: { ...classified, retryable: isAsrTierId(tier) && classified.retryable },
                  exitCode: 1,
                },
                message
              );
            })
          );
        }),
        Effect.ensuring(
          Effect.suspend(() =>
            unsubscribe.pipe(Effect.andThen(() => (cancelled ? finish({ type: "cancelled" }) : Effect.void)))
          )
        )
      ),
      scope,
      { startImmediately: true }
    );

    const cancel = Effect.fnUntraced(function* () {
      cancelled = true;
      if (isAsrTierId(tier) && manager !== undefined)
        yield* manager.cancelDownload(tier).pipe(Effect.mapError(modelQueueFailure));
      yield* Fiber.join(done);
    });
    return { cancel, pause: cancel() };
  }),
});
