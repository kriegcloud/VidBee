import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/**
 * Runs one power-save step on the calling turn.
 *
 * The frozen guard returns a synchronous cleanup and listens through a synchronous queue callback, while blocker start and stop are Effects. Those later turns cannot yield. This entry is the runtime boundary for that pair. A failed exit throws `Cause.squash`, the same value `Effect.runSync` throws.
 *
 * **Example** (Confirm the step runner is a function)
 *
 * ```ts
 * import { runPowerSaveStep } from "./DesktopPowerSave.entry.js"
 * typeof runPowerSaveStep === "function"
 * ```
 *
 * @category runtime
 * @since 0.0.0
 */
export const runPowerSaveStep = <A, E>(effect: Effect.Effect<A, E>): A => {
  const exit = Effect.runSyncExit(effect);
  if (Exit.isSuccess(exit)) return exit.value;
  throw Cause.squash(exit.cause);
};
