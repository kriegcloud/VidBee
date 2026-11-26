import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { IpcCoalescerTimers } from "./IpcCoalescer.service.js";

/**
 * Binds one-shot host timers to the caller's warmed synchronous runner. Timers
 * retain the host's normal liveness; cancellation neither emits nor reschedules.
 *
 * **Example** (Supply a host runner)
 *
 * ```ts
 * import { ipcCoalescerTimersLayer } from "./IpcCoalescerTimers.driver.js"
 * import type * as Effect from "effect/Effect"
 * export const bind = (host: {
 *   readonly run: (action: Effect.Effect<void>) => void
 *   readonly after: (ms: number, action: () => void) => () => void
 * }) => ipcCoalescerTimersLayer(host)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const ipcCoalescerTimersLayer = (host: {
  readonly run: (action: Effect.Effect<void>) => void;
  readonly after: (ms: number, action: () => void) => () => void;
}) =>
  Layer.succeed(IpcCoalescerTimers)({
    after: Effect.fnUntraced(function* (ms, action) {
      return yield* Effect.sync(() => {
        const cancel = host.after(ms, () => host.run(action));
        return Effect.sync(cancel);
      });
    }),
  });
