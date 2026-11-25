import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as O from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import { KeyedCoalescer, type KeyedCoalescerHandle } from "./KeyedCoalescer.service.js";

type Command<T> =
  | { readonly _tag: "Push"; readonly key: string; readonly value: T }
  | { readonly _tag: "Flush"; readonly key: string }
  | { readonly _tag: "Clear"; readonly key: string }
  | { readonly _tag: "Dispose" };

const makeKeyedCoalescer = Effect.fn("KeyedCoalescer.make")(function* <T>(options: {
  readonly intervalMs: number;
  readonly merge: (pending: T | undefined, next: T) => T;
  readonly emit: (key: string, value: T) => void;
}) {
  const pending = MutableHashMap.empty<string, T>();
  const timers = MutableHashMap.empty<string, Fiber.Fiber<void, never>>();
  const commands = yield* Queue.unbounded<Command<T>>();
  const scope = yield* Scope.Scope;

  const emitPending = (key: string) => {
    const value = MutableHashMap.get(pending, key);
    if (O.isSome(value)) {
      MutableHashMap.remove(pending, key);
      options.emit(key, value.value);
    }
  };

  const flushKey = Effect.fn("KeyedCoalescer.flushKey")(function* (key: string, fromTimer = false) {
    const fiber = MutableHashMap.get(timers, key);
    if (O.isSome(fiber)) {
      MutableHashMap.remove(timers, key);
      if (fromTimer === false) {
        yield* Fiber.interrupt(fiber.value);
      }
    }
    emitPending(key);
  });

  const clearKey = Effect.fn("KeyedCoalescer.clearKey")(function* (key: string) {
    const fiber = MutableHashMap.get(timers, key);
    if (O.isSome(fiber)) {
      yield* Fiber.interrupt(fiber.value);
    }
    MutableHashMap.remove(timers, key);
    MutableHashMap.remove(pending, key);
  });

  const disposeAll = Effect.fn("KeyedCoalescer.disposeAll")(function* () {
    for (const [key] of timers) {
      yield* clearKey(key);
    }
    for (const [key] of pending) {
      yield* clearKey(key);
    }
  });

  yield* Effect.gen(function* () {
    const command = yield* Queue.take(commands);
    if (command._tag === "Push") {
      const prior = O.getOrUndefined(MutableHashMap.get(pending, command.key));
      MutableHashMap.set(pending, command.key, options.merge(prior, command.value));
      if (!MutableHashMap.has(timers, command.key)) {
        const fiber = yield* Effect.forkIn(
          Effect.gen(function* () {
            yield* Effect.sleep(Duration.millis(options.intervalMs));
            yield* flushKey(command.key, true);
          }),
          scope,
          { startImmediately: true }
        );
        MutableHashMap.set(timers, command.key, fiber);
      }
    } else if (command._tag === "Flush") {
      yield* flushKey(command.key);
    } else if (command._tag === "Clear") {
      yield* clearKey(command.key);
    } else if (command._tag === "Dispose") {
      yield* disposeAll();
    }
  }).pipe(Effect.asVoid, Effect.forever, Effect.forkScoped);

  const handle: KeyedCoalescerHandle<T> = {
    push: (key, value) => {
      Queue.offerUnsafe(commands, { _tag: "Push", key, value });
    },
    flush: (key) => {
      Queue.offerUnsafe(commands, { _tag: "Flush", key });
    },
    clear: (key) => {
      Queue.offerUnsafe(commands, { _tag: "Clear", key });
    },
    dispose: () => {
      Queue.offerUnsafe(commands, { _tag: "Dispose" });
    },
  };
  yield* Effect.addFinalizer(() => Effect.sync(() => handle.dispose()));
  return handle;
});

/**
 * Construct a keyed coalescer handle backed by Effect timers and sync push.
 *
 * **Example** (Confirm the factory is a function)
 *
 * ```ts
 * import { makeKeyedCoalescer } from "./KeyedCoalescer.layer.js";
 * typeof makeKeyedCoalescer === "function";
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export { makeKeyedCoalescer };

/**
 * Effect-timer keyed coalescer layer for download watch progress and logs.
 *
 * **Example** (Provide the layer)
 *
 * ```ts
 * import { KeyedCoalescerLive } from "./KeyedCoalescer.layer.js";
 * void KeyedCoalescerLive;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const KeyedCoalescerLive = Layer.succeed(KeyedCoalescer, { make: makeKeyedCoalescer });