import * as Effect from "effect/Effect";
import { carry } from "../src/main/lib/MediaFiles.driver.js";

/**
 * A controlled provider wait shared by the immutable Promise algorithm and the
 * native Layer. Entering marks acquisition; release resolves the same wait.
 *
 * **Example** (Hold a provider until the test releases it)
 *
 * ```ts
 * import { makeImportGate } from "./LocalImportOracle.driver.js"
 * export const gate = makeImportGate()
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const makeImportGate = Effect.fn("LocalImportOracle.makeGate")(() =>
  Effect.sync(() => {
    const entered = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    return {
      enter: () => entered.resolve(),
      awaitEntered: Effect.promise(() => entered.promise),
      promise: held.promise,
      after: <Value>(value: Value) => held.promise.then(() => value),
      wait: Effect.tryPromise({ try: () => held.promise, catch: (error) => carry("localImport.heldProvider", error) }),
      release: Effect.sync(() => held.resolve()),
      fail: Effect.fn("LocalImportOracle.fail")((original: unknown) => Effect.sync(() => held.reject(original))),
    };
  })
);
