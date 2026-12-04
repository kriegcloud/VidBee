import * as Effect from "effect/Effect";
import { carry } from "../src/main/lib/MediaFiles.driver.js";

/**
 * Observes the actual immutable history Promise at the test I/O boundary.
 *
 * **Example** (Observe a base history operation)
 *
 * ```ts
 * import { observeBaseHistory } from "./HistoryOracle.driver.js"
 * export const observation = observeBaseHistory(() => Promise.resolve(1))
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const observeBaseHistory = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => carry("history.base", error) });
