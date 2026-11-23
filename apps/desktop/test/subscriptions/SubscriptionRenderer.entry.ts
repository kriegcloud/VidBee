import * as Effect from "effect/Effect";

/** Run one Effect to a native promise for the happy-dom presentation flow.
 *
 * **Example** (Run a sleep)
 *
 * ```ts
 * import { runEffect } from "./SubscriptionRenderer.entry.js"
 * import * as Effect from "effect/Effect"
 * export const pause = runEffect(Effect.void)
 * ```
 *
 * @category runtime
 * @since 0.0.0
 */
export const runEffect = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect);
