import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/**
 * FIFO gate. A finished job, including a failed one, releases the next waiter before a later arrival.
 *
 * **Example** (A cap below one still admits one job)
 *
 * ```ts
 * import { limiterCap } from "./Concurrency.layer.js"
 * limiterCap(0) === 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const limiterCap = (maxConcurrent: number): number => Math.max(1, Math.floor(maxConcurrent));

/**
 * Runs jobs with the historical slot rules: acquire before the job, release on both exits.
 *
 * **Example** (The limiter is an effect)
 *
 * ```ts
 * import { makeLimiter } from "./Concurrency.layer.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(makeLimiter(1)) === true
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeLimiter = (maxConcurrent: number) =>
  Effect.sync(() => {
    const cap = limiterCap(maxConcurrent);
    let running = 0;
    const waiting: Array<Deferred.Deferred<void>> = [];
    const acquire = Effect.fn("Concurrency.acquire")(function* (): Effect.fn.Return<void> {
      if (running < cap) {
        running += 1;
        return;
      }
      const deferred = yield* Deferred.make<void>();
      waiting.push(deferred);
      yield* Deferred.await(deferred).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (Exit.isSuccess(exit)) return;
            const index = waiting.indexOf(deferred);
            if (index >= 0) waiting.splice(index, 1);
          })
        )
      );
    });
    const release = Effect.fn("Concurrency.release")(function* (): Effect.fn.Return<void> {
      const next = waiting.shift();
      if (next !== undefined) {
        yield* Deferred.succeed(next, undefined);
        return;
      }
      running -= 1;
    });
    const run = <A, E>(job: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      acquire().pipe(Effect.flatMap(() => job.pipe(Effect.ensuring(release()))));
    return { cap, run };
  });
