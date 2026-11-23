import { DownloadProcess } from "@vidbee/downloader-core/DownloadProcess.service";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { createBoundedTextBuffer } from "./bounded-output-buffer.js";
import { KernelFailure } from "./Kernel.errors.js";
import { KernelProcess, KernelRuntime } from "./KernelRuntime.service.js";
import { OriginalFailure } from "./OriginalFailure.errors.js";
import type { KernelCommandResultInput } from "./Kernel.model.js";
import type { KernelCommandOptions } from "./KernelRuntime.service.js";

/** Executes one bounded command over the shared qualified raw process vocabulary.
 * **Example** (Describe command execution)
 * ```ts
 * import { runKernelCommand } from "./ytdlp-kernel-command.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(runKernelCommand("node", ["--version"], { timeoutMs: 1000 })) // => true
 * ```
 * @category utilities
 * @since 0.0.0
 */
const makeCommand = Effect.fnUntraced(function* () {
  const process = yield* DownloadProcess;
  const host = yield* KernelRuntime;
  return Effect.fnUntraced(function* (executable: string, args: ReadonlyArray<string>, options: KernelCommandOptions) {
    const stdout = createBoundedTextBuffer();
    const stderr = createBoundedTextBuffer();
    const done = yield* Deferred.make<KernelCommandResultInput, OriginalFailure | KernelFailure>();
    let aborted = false;
    let timedOut = false;
    let clear: Effect.Effect<void> = Effect.void;
    let abort: () => void = () => undefined;
    const cleanup = Effect.suspend(() =>
      clear.pipe(Effect.andThen(Effect.sync(() => options.signal?.removeEventListener("abort", abort))))
    );
    const acquired = yield* process
      .start(
        {
          command: executable,
          argv: args,
          env: { NO_COLOR: "1" },
          extendEnv: true,
          cwd: undefined,
          detached: false,
          windowsHide: true,
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
          stdoutConsumption: "deliver",
          stderrConsumption: "deliver",
          rawLifecycle: true,
          rawObservationStart: "on-demand",
          rawErrorObservation: "on-demand",
          rawSpawnObservation: "omit",
          rawExitObservation: "omit",
          rawCloseObservation: "on-demand",
          observeOutputEnd: false,
        },
        {
          abort: Effect.void,
          emit: Effect.fnUntraced(function* (event) {
            if (event._tag === "stdout") {
              stdout.append(new TextDecoder("utf-8", { ignoreBOM: true }).decode(event.chunk));
              return;
            }
            if (event._tag === "stderr") {
              stderr.append(new TextDecoder("utf-8", { ignoreBOM: true }).decode(event.chunk));
              return;
            }
            if (event._tag === "rawError") {
              yield* cleanup;
              yield* Deferred.fail(
                done,
                OriginalFailure.make({
                  original: event.error,
                  operation: "command",
                  legacyMessage: host.format(event.error, false),
                })
              );
            }
            if (event._tag === "complete" && event.outcome._tag === "Raw") {
              yield* cleanup;
              const code = event.outcome.code;
              if (aborted)
                yield* Deferred.fail(
                  done,
                  KernelFailure.make({ legacyMessage: `Kernel command aborted: ${executable}` })
                );
              else if (timedOut)
                yield* Deferred.fail(
                  done,
                  KernelFailure.make({
                    legacyMessage: `Kernel command timed out after ${options.timeoutMs}ms: ${executable}`,
                  })
                );
              else if (code !== 0)
                yield* Deferred.fail(
                  done,
                  KernelFailure.make({
                    legacyMessage: Str.trim(
                      `Kernel command exited with code ${code === null ? "null" : code.toString()}: ${executable} ${stderr.get()}`
                    ),
                  })
                );
              else yield* Deferred.succeed(done, { stderr: stderr.get(), stdout: stdout.get() });
            }
          }),
        }
      )
      .pipe(
        Effect.mapError((error) =>
          OriginalFailure.make({
            original: error.cause ?? error,
            operation: "spawn",
            legacyMessage: error.legacyMessage,
          })
        )
      );
    if (acquired._tag !== "Acquired")
      return yield* OriginalFailure.make({
        original: acquired.error,
        operation: "spawn",
        legacyMessage: acquired.error.message,
      });
    const run = acquired.run;
    // The qualified acquisition primitive owns priority adjustment immediately after spawn.
    clear = yield* host.after(
      options.timeoutMs,
      Effect.sync(() => {
        timedOut = true;
        host.deliver(run.signalChild("SIGKILL").pipe(Effect.orDie));
      }),
      true
    );
    if (run.activateObservations !== undefined) yield* run.activateObservations;
    abort = () => {
      aborted = true;
      host.deliver(run.signalChild("SIGKILL").pipe(Effect.orDie));
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted === true) abort();
    if (run.observeErrors !== undefined)
      yield* run.observeErrors.pipe(
        Effect.mapError((error) =>
          OriginalFailure.make({
            original: error.cause ?? error,
            operation: "observe",
            legacyMessage: error.legacyMessage,
          })
        )
      );
    yield* run.observeClose.pipe(
      Effect.mapError((error) =>
        OriginalFailure.make({
          original: error.cause ?? error,
          operation: "observe",
          legacyMessage: error.legacyMessage,
        })
      )
    );
    return yield* Deferred.await(done).pipe(
      Effect.onInterrupt(() =>
        cleanup.pipe(
          Effect.andThen(run.signalChild("SIGKILL").pipe(Effect.ignore)),
          Effect.andThen(Deferred.await(done).pipe(Effect.ignore))
        )
      )
    );
  });
});
/** Runs a bounded command, retaining raw chunk decoding, close precedence and original spawn failures.
 * Callers provide KernelRuntime and the qualified DownloadProcess primitive. Interruption kills the
 * acquired child and waits for its close before releasing the command's timer and abort listener.
 * **Example** (Describe a version probe)
 * ```ts
 * import { runKernelCommand } from "./ytdlp-kernel-command.js"
 * import * as Effect from "effect/Effect"
 * const probe = runKernelCommand("node", ["--version"], { timeoutMs: 30000 })
 * Effect.isEffect(probe) // => true
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const runKernelCommand = Effect.fnUntraced(function* (
  executable: string,
  args: ReadonlyArray<string>,
  options: KernelCommandOptions
) {
  const run = yield* makeCommand();
  return yield* run(executable, args, options);
});

/** Provides strict kernel command orchestration over the acquired process primitive.
 * **Example** (Inspect the command layer)
 * ```ts
 * import { kernelCommandLayer } from "./ytdlp-kernel-command.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(kernelCommandLayer) // => true
 * ```
 * @category layers
 * @since 0.0.0
 */
export const kernelCommandLayer = Layer.effect(
  KernelProcess,
  Effect.map(makeCommand(), (run) => KernelProcess.of({ run }))
);
