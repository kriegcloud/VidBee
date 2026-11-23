import * as Effect from "effect/Effect";

/** Adopt one native promise into an Effect. The resolve oracle and document close use it.
 *
 * **Example** (Wait for one resolved promise)
 *
 * ```ts
 * import { fromPromise } from "./SubscriptionRenderer.driver.js"
 * export const settled = fromPromise(Promise.resolve("legacy"))
 * ```
 *
 * @category adapters
 * @since 0.0.0
 */
export const fromPromise = <A>(promise: Promise<A>): Effect.Effect<A> => Effect.promise(() => promise);
