import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import { IpcCoalescerTimers } from "./IpcCoalescer.service.js";
import type { IpcCoalescer } from "./IpcCoalescer.service.js";

/**
 * Creates a coalescer with a timer measured from the first pending push. Values
 * and timers are removed before emission so recursive pushes survive the flush.
 * Disposal cancels all timers without publishing pending values.
 *
 * **Example** (Acquire an append coalescer)
 *
 * ```ts
 * import { makeIpcCoalescer } from "./IpcCoalescer.layer.js"
 * import * as Effect from "effect/Effect"
 * export const program = Effect.gen(function* () {
 *   const coalescer = yield* makeIpcCoalescer({
 *     intervalMs: 200,
 *     merge: (pending: string | undefined, next: string) => (pending ?? "") + next,
 *     emit: (_key, _value) => Effect.void
 *   })
 *   yield* coalescer.push("task", "line")
 *   yield* coalescer.flush("task")
 * })
 * ```
 *
 * @category factories
 * @since 0.0.0
 */
export const makeIpcCoalescer = Effect.fn("IpcCoalescer.make")(function* <Value>(options: {
  readonly intervalMs: number;
  readonly merge: (pending: Value | undefined, next: Value) => Value;
  readonly emit: (key: string, value: Value) => Effect.Effect<void>;
}): Effect.fn.Return<IpcCoalescer<Value>, never, IpcCoalescerTimers> {
  const host = yield* IpcCoalescerTimers;
  let pending = HashMap.empty<string, Value>();
  let timers = HashMap.empty<string, Effect.Effect<void>>();
  // HashMap traversal is deliberately not used for observable timer cancellation.
  let orderedKeys: ReadonlyArray<string> = [];

  const flush = Effect.fnUntraced(function* (key: string) {
    const timer = HashMap.get(timers, key);
    if (O.isSome(timer)) {
      yield* timer.value;
      timers = HashMap.remove(timers, key);
      orderedKeys = A.filter(orderedKeys, (entry) => entry !== key);
    }
    const value = HashMap.get(pending, key);
    if (O.isNone(value)) return;
    pending = HashMap.remove(pending, key);
    yield* options.emit(key, value.value);
  });

  const clear = Effect.fnUntraced(function* (key: string) {
    const timer = HashMap.get(timers, key);
    if (O.isSome(timer)) yield* timer.value;
    timers = HashMap.remove(timers, key);
    orderedKeys = A.filter(orderedKeys, (entry) => entry !== key);
    pending = HashMap.remove(pending, key);
  });

  const dispose = Effect.fnUntraced(function* () {
    for (const key of orderedKeys) yield* clear(key);
    orderedKeys = [];
  });

  return {
    push: Effect.fnUntraced(function* (key: string, value: Value) {
      const merge = options.merge;
      const previous = HashMap.get(pending, key);
      const merged = yield* Effect.sync(() => merge.call(options, O.getOrUndefined(previous), value));
      pending = HashMap.set(pending, key, merged);
      if (HashMap.has(timers, key)) return;
      orderedKeys = [...orderedKeys, key];
      const cancel = yield* host.after(
        options.intervalMs,
        Effect.suspend(() => {
          timers = HashMap.remove(timers, key);
          orderedKeys = A.filter(orderedKeys, (entry) => entry !== key);
          return flush(key);
        })
      );
      timers = HashMap.set(timers, key, cancel);
    }),
    flush,
    clear,
    dispose: dispose(),
  };
});

/**
 * Owns a coalescer until the surrounding scope closes. Native interruption drops
 * pending payloads and cancels timers; explicit flush remains the only early send.
 *
 * **Example** (Own pending IPC until scope release)
 *
 * ```ts
 * import { makeScopedIpcCoalescer } from "./IpcCoalescer.layer.js"
 * import * as Effect from "effect/Effect"
 * export const program = Effect.scoped(makeScopedIpcCoalescer({
 *   intervalMs: 250,
 *   merge: (_pending: number | undefined, next: number) => next,
 *   emit: (_key, _value) => Effect.void
 * }))
 * ```
 *
 * @category factories
 * @since 0.0.0
 */
export const makeScopedIpcCoalescer = <Value>(options: {
  readonly intervalMs: number;
  readonly merge: (pending: Value | undefined, next: Value) => Value;
  readonly emit: (key: string, value: Value) => Effect.Effect<void>;
}) => Effect.acquireRelease(makeIpcCoalescer(options), (owner) => owner.dispose);
