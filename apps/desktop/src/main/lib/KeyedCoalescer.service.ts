import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

const $I = $DesktopId.create("main/lib/KeyedCoalescer.service");

/**
 * Minimum gap between renderer log IPC flushes.
 *
 * **Example** (Log interval constant)
 *
 * ```ts
 * import { LOG_IPC_INTERVAL_MS } from "./KeyedCoalescer.service.js";
 * LOG_IPC_INTERVAL_MS === 200;
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const LOG_IPC_INTERVAL_MS = 200;

/**
 * Progress IPC ceiling of about 4Hz.
 *
 * **Example** (Progress interval constant)
 *
 * ```ts
 * import { PROGRESS_IPC_INTERVAL_MS } from "./KeyedCoalescer.service.js";
 * PROGRESS_IPC_INTERVAL_MS === 250;
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PROGRESS_IPC_INTERVAL_MS = 250;

/**
 * Per-key coalesced emission handle safe for synchronous façade callbacks.
 *
 * @category models
 * @since 0.0.0
 */
export interface KeyedCoalescerHandle<T> {
  /**
   * Queue a value for this key. It is merged into the pending payload and flushed on the interval.
   *
   * @param key Task id.
   * @param value Next value.
   */
  readonly push: (key: string, value: T) => void;
  /**
   * Send any pending payload for this key now.
   *
   * @param key Task id.
   */
  readonly flush: (key: string) => void;
  /**
   * Drop a pending payload and its timer without sending.
   *
   * @param key Task id.
   */
  readonly clear: (key: string) => void;
  /** Drop every key. */
  readonly dispose: () => void;
}

/**
 * Strict keyed coalescer contract matching legacy `createKeyedCoalescer` timing.
 *
 * **Example** (Read the service contract)
 *
 * ```ts
 * import { KeyedCoalescer } from "./KeyedCoalescer.service.js";
 * void KeyedCoalescer;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class KeyedCoalescer extends Context.Service<
  KeyedCoalescer,
  {
    readonly make: <T>(options: {
      readonly intervalMs: number;
      readonly merge: (pending: T | undefined, next: T) => T;
      readonly emit: (key: string, value: T) => void;
    }) => Effect.Effect<KeyedCoalescerHandle<T>, never, Scope.Scope>;
  }
>()($I`KeyedCoalescer`) {}