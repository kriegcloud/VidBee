import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

const $I = $DesktopId.create("main/lib/IpcCoalescer.service");

/**
 * Schedules the coalescer's one-shot timer and returns its cancellation action.
 * Host composition supplies the same timer liveness and synchronous callback runner
 * as the compatibility surface; this service allocates no second coalescer.
 *
 * **Example** (Supply a controlled timer)
 *
 * ```ts
 * import { IpcCoalescerTimers } from "./IpcCoalescer.service.js"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * const timers = Layer.succeed(IpcCoalescerTimers, {
 *   after: Effect.fn("IpcCoalescerTimers.after")((_ms, _action) => Effect.succeed(Effect.void))
 * })
 * Layer.isLayer(timers) // => true
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class IpcCoalescerTimers extends Context.Service<
  IpcCoalescerTimers,
  {
    readonly after: (ms: number, action: Effect.Effect<void>) => Effect.Effect<Effect.Effect<void>>;
  }
>()($I`IpcCoalescerTimers`) {}

/**
 * Per-key operations over one pending-value and timer owner. Flush removes the
 * pending value before publication, allowing publication to reenter the owner.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface IpcCoalescer<Value> {
  readonly clear: (key: string) => Effect.Effect<void>;
  readonly dispose: Effect.Effect<void>;
  readonly flush: (key: string) => Effect.Effect<void>;
  readonly push: (key: string, value: Value) => Effect.Effect<void>;
}
