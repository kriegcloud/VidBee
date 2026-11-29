import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Failure publication borrowed from the application's logger. A thrown warning
 * remains a failed chain, so the next admission retries warning publication
 * without running its action, just as the original Promise chain does.
 * @category ports
 * @since 0.0.0
 */
export interface VideoChainHost {
  readonly warn: (downloadId: string, failure: MainFailure) => Effect.Effect<void, MainFailure>;
}

/**
 * Stores opaque admission handles without owning their execution mechanism.
 * Both the scoped native scheduler and the Promise boundary borrow this exact
 * identity-guarded registry. Retiring an old handle cannot remove its successor.
 *
 * **Example** (Retire only the current admission)
 *
 * ```ts
 * import { makeVideoChainRegistry } from "./VideoLibraryChains.program.js"
 * const registry = makeVideoChainRegistry<object>()
 * const handle = {}
 * registry.set("video", handle)
 * registry.retire("video", handle)
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeVideoChainRegistry = <Handle>() => {
  let pending = HashMap.empty<string, Handle>();
  return {
    get: (id: string) => O.getOrUndefined(HashMap.get(pending, id)),
    set: (id: string, handle: Handle) => {
      pending = HashMap.set(pending, id, handle);
    },
    retire: (id: string, handle: Handle) => {
      if (O.getOrUndefined(HashMap.get(pending, id)) === handle) pending = HashMap.remove(pending, id);
    },
  };
};

/**
 * Owns one chain per download inside the application's scope. Different IDs
 * run independently. Register before starting work and retire only the exact
 * admission, including synchronous completion and replacement during reentry.
 * Caller interruption releases interest; admitted work remains in this scope.
 * Closing the application scope interrupts all admitted work and releases keys.
 * The first action starts after admission. Completion releases the preceding
 * caller before starting a successor, preserving registration order for an
 * awaiting backfill and a later live admission.
 *
 * **Example** (Acquire the shared library chains)
 *
 * ```ts
 * import { makeVideoChains } from "./VideoLibraryChains.program.js"
 * import * as Effect from "effect/Effect"
 * export const chains = makeVideoChains({ warn: () => Effect.void })
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeVideoChains = Effect.fn("VideoLibrary.makeChains")(function* (host: VideoChainHost) {
  const scope = yield* Effect.scope;
  interface Admission {
    readonly complete: (exit: Exit.Exit<void, MainFailure>) => Effect.Effect<void>;
    next: Admission | undefined;
    readonly start: (previous: Exit.Exit<void, MainFailure>, immediately: boolean) => Effect.Effect<void>;
  }
  const pending = makeVideoChainRegistry<Admission>();
  return Effect.fn("VideoLibrary.schedule")(function* (downloadId: string, action: Effect.Effect<void, MainFailure>) {
    return yield* Effect.uninterruptibleMask(
      Effect.fnUntraced(function* (restore) {
        const previous = pending.get(downloadId);
        const completion = yield* Deferred.make<void, MainFailure>();
        const admission: Admission = {
          next: undefined,
          complete: Effect.fnUntraced(function* (exit) {
            pending.retire(downloadId, admission);
            yield* Deferred.done(completion, exit);
            if (admission.next !== undefined) {
              if (Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)) {
                // Queued actions have no worker yet. Closing the application
                // must settle them directly instead of forking into a closed scope.
                yield* admission.next.complete(exit);
              } else {
                // Earlier awaiters observe completion before the later chain
                // reaction. Rejected backfill propagation has its own boundary.
                yield* admission.next.start(exit, true);
              }
            }
          }),
          start: (predecessor, immediately) => {
            const work = (Exit.isSuccess(predecessor) ? Effect.void : Effect.failCause(predecessor.cause)).pipe(
              Effect.andThen(action),
              Effect.catch((failure) => host.warn(downloadId, failure)),
              Effect.onExit(admission.complete)
            );
            return Effect.forkIn(work, scope, { startImmediately: immediately, uninterruptible: false }).pipe(
              Effect.asVoid
            );
          },
        };
        pending.set(downloadId, admission);
        if (previous === undefined) {
          yield* admission.start(Exit.succeed(undefined), false);
        } else {
          previous.next = admission;
        }
        return yield* restore(Deferred.await(completion));
      })
    );
  });
});
