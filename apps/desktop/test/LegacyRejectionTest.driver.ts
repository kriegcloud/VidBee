import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/**
 * Adopts native Promise observations made by the invocation entry under test.
 * **Example** (Observe a native Promise)
 * ```ts
 * import { fromPromise } from "./LegacyRejectionTest.driver.js";
 * export const value = fromPromise(() => Promise.resolve(1));
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const fromPromise = <A>(body: () => Promise<A>) => Effect.promise(body);

/**
 * Drains native Promise continuations without advancing the MessageChannel queue.
 * **Example** (Drain microtasks)
 * ```ts
 * import { drain } from "./LegacyRejectionTest.driver.js";
 * export const drained = drain;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const drain = Effect.callback<void>((resume) => {
  let turns = 20;
  const next = () => {
    if (--turns === 0) resume(Effect.void);
    else queueMicrotask(next);
  };
  queueMicrotask(next);
});

/**
 * Observes a later native task for post-departure nonsettlement assertions.
 * **Example** (Advance one task)
 * ```ts
 * import { task } from "./LegacyRejectionTest.driver.js";
 * export const next = task;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const task = Effect.callback<void>((resume) => {
  const handle = setImmediate(() => resume(Effect.void));
  return Effect.sync(() => clearImmediate(handle));
});

/**
 * Holds real MessageChannel task delivery below the document queue until a test releases it.
 * The original constructor and receiver-bound native ports are restored by the owning test.
 *
 * **Example** (Control an eventual fallback task)
 * ```ts
 * import { holdDocumentTasks } from "./LegacyRejectionTest.driver.js";
 * const tasks = holdDocumentTasks();
 * tasks.restore();
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const holdDocumentTasks = () => {
  const previous = MessageChannel;
  let posted = Deferred.makeUnsafe<void>();
  const pending: Array<() => void> = [];
  let closedPorts = 0;
  const portCloses = [0, 0];
  const cleanup: Array<() => void> = [];
  class ControlledChannel {
    readonly port1: MessagePort;
    readonly port2: MessagePort;
    constructor() {
      const actual = new previous();
      this.port1 = actual.port1;
      this.port2 = actual.port2;
      let callback: ((this: MessagePort, event: MessageEvent) => unknown) | null = null;
      Object.defineProperty(this.port1, "onmessage", {
        configurable: true,
        get: () => callback,
        set: (value: typeof callback) => {
          callback = value;
        },
      });
      this.port1.addEventListener("message", (event) => {
        pending.push(() => {
          callback?.call(this.port1, event);
        });
        Deferred.doneUnsafe(posted, Exit.void);
      });
      for (const [index, port] of [this.port1, this.port2].entries()) {
        const close = port.close;
        cleanup.push(() => Reflect.apply(close, port, []));
        port.close = () => {
          closedPorts++;
          portCloses[index] = (portCloses[index] ?? 0) + 1;
          Reflect.apply(close, port, []);
        };
      }
    }
  }
  globalThis.MessageChannel = ControlledChannel;
  return {
    get posted() {
      return Deferred.await(posted);
    },
    closedPorts: () => closedPorts,
    portCloses: () => [...portCloses],
    release: () => {
      const runs = [...pending];
      pending.length = 0;
      posted = Deferred.makeUnsafe<void>();
      for (const run of runs) run();
    },
    restore: () => {
      globalThis.MessageChannel = previous;
      for (const close of cleanup) close();
      pending.length = 0;
    },
  };
};
