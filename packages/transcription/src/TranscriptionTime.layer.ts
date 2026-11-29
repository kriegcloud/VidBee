import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { TranscriptionTime } from "./TranscriptionTime.service.js";
import type { HostFailure } from "./Transcription.errors.js";
import type { TimerOptions } from "./TranscriptionTime.service.js";
// Native Clock sleeps remain referenced. The compatibility layer supplies actual
// Node timer reference semantics; native process-exit parity is a cutover blocker.
export const TranscriptionTimeLive = Layer.effect(
  TranscriptionTime,
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const clock = yield* Clock.Clock;
    const readMonotonicMillis = () => Number(clock.monotonicTimeNanosUnsafe()) / 1_000_000;
    return TranscriptionTime.of({
      now: clock.currentTimeMillis,
      monotonicMillis: Effect.sync(readMonotonicMillis),
      readMonotonicMillis,
      sleep: Effect.fn("TranscriptionTime.sleep")((ms) => Effect.sleep(ms)),
      after: Effect.fn("TranscriptionTime.after")((ms, action) =>
        Effect.sleep(ms).pipe(
          Effect.andThen(action),
          Effect.tapCause(Effect.logError),
          Effect.forkIn(scope),
          Effect.map((fiber) => Fiber.interrupt(fiber).pipe(Effect.asVoid))
        )
      ),
      every: Effect.fn("TranscriptionTime.every")((ms, action) =>
        Effect.sleep(ms).pipe(
          Effect.andThen(action),
          Effect.catchCause(Effect.logError),
          Effect.forever,
          Effect.forkIn(scope),
          Effect.map((fiber) => Fiber.interrupt(fiber).pipe(Effect.asVoid))
        )
      ),
      microtask: Effect.fn("TranscriptionTime.microtask")((action) =>
        Effect.yieldNow.pipe(Effect.andThen(action), Effect.forkIn(scope), Effect.asVoid)
      ),
    });
  })
);

/**
 * Timer acquisition must preserve interval cadence, reference policy, and
 * synchronous sink entry. The platform owner supplies that primitive.
 */
export const makeOwnedTranscriptionTimeLayer = (host: {
  readonly arm: (ms: number, callback: () => void, options: TimerOptions, repeat: boolean) => () => void;
  readonly runSink: (action: Effect.Effect<void, HostFailure>) => void;
}) =>
  Layer.effect(
    TranscriptionTime,
    Effect.gen(function* () {
      const owner = yield* Effect.scope;
      const clock = yield* Clock.Clock;
      const readMonotonicMillis = () => Number(clock.monotonicTimeNanosUnsafe()) / 1_000_000;
      const schedule = Effect.fnUntraced(
        function* (ms: number, action: Effect.Effect<void, HostFailure>, options: TimerOptions, repeat: boolean) {
          const timerScope = yield* Scope.fork(owner);
          const cancel = Scope.close(timerScope, Exit.void);
          const callback = () => host.runSink(repeat ? action : action.pipe(Effect.ensuring(cancel)));
          const clear = host.arm(ms, callback, options, repeat);
          yield* Scope.addFinalizer(timerScope, Effect.sync(clear));
          return { cancel };
        },
        Effect.uninterruptible,
        Effect.map(({ cancel }) => cancel)
      );
      return TranscriptionTime.of({
        now: clock.currentTimeMillis,
        monotonicMillis: Effect.sync(readMonotonicMillis),
        readMonotonicMillis,
        sleep: Effect.fnUntraced(function* (ms) {
          yield* Effect.callback<void>((resume) =>
            Effect.sync(host.arm(ms, () => resume(Effect.void), { keepAlive: true }, false))
          );
        }),
        after: Effect.fnUntraced(function* (ms, action, options) {
          return yield* schedule(ms, action, options, false);
        }),
        every: Effect.fnUntraced(function* (ms, action, options) {
          return yield* schedule(ms, action, options, true);
        }),
        microtask: Effect.fnUntraced(function* (action) {
          yield* Effect.sync(() => queueMicrotask(() => host.runSink(action)));
        }),
      });
    })
  );
