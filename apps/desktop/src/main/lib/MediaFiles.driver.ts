import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import { MainFailure } from "./MainFailure.errors.js";
import type * as Exit from "effect/Exit";

/**
 * Text of a thrown host value, used as the legacy message on `MainFailure`.
 *
 * **Example** (Read an error message)
 *
 * ```ts
 * import { messageOf } from "./MediaFiles.driver.js"
 * messageOf(new Error("filesystem")) === "filesystem"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const messageOf = (original: unknown): string => {
  try {
    return original instanceof Error ? original.message : String(original);
  } catch {
    return "Unprintable host failure";
  }
};

const carryBody = (operation: string, original: unknown): MainFailure =>
  MainFailure.make({ operation, legacyMessage: messageOf(original), original });

/**
 * Carries a host failure without replacing the thrown value.
 *
 * **Example** (Keep the thrown filesystem error)
 *
 * ```ts
 * import { carry } from "./MediaFiles.driver.js"
 * const original = Object.assign(new Error("filesystem"), { code: "EIO" });
 * carry("stat", original).original === original
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const carry: {
  (original: unknown): (operation: string) => MainFailure;
  (operation: string, original: unknown): MainFailure;
} = Object.defineProperty(dual(2, carryBody), "name", { value: "carry" });

const carryMappedBody = (operation: string, original: unknown): MainFailure =>
  carry(operation, new Error(messageOf(original)));

/**
 * Forbidden mapping. Replacing the thrown value drops legacy identity.
 *
 * **Example** (A mapped carrier is a different object)
 *
 * ```ts
 * import { carryMapped } from "./MediaFiles.driver.js"
 * const original = new Error("filesystem");
 * carryMapped("stat", original).legacyMessage === "filesystem"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const carryMapped: {
  (original: unknown): (operation: string) => MainFailure;
  (operation: string, original: unknown): MainFailure;
} = Object.defineProperty(dual(2, carryMappedBody), "name", { value: "carryMapped" });

const tryHostBody = <A>(operation: string, run: () => Promise<A>): Effect.Effect<A, MainFailure> =>
  Effect.tryPromise({ try: () => Promise.resolve(run()), catch: (original) => carry(operation, original) });

/**
 * Adopts one host result with native Promise resolution and stores its rejection as the same value.
 * Promise resolution preserves scalar successes and the first settlement of foreign thenables.
 *
 * **Example** (Name the driver helper)
 *
 * ```ts
 * import { tryHost } from "./MediaFiles.driver.js"
 * tryHost.name === "tryHost"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const tryHost: {
  <A>(run: () => Promise<A>): (operation: string) => Effect.Effect<A, MainFailure>;
  <A>(operation: string, run: () => Promise<A>): Effect.Effect<A, MainFailure>;
} = Object.defineProperty(dual(2, tryHostBody), "name", { value: "tryHost" });

const tryHostRecoverBody = <A, B>(
  operation: string,
  run: () => Promise<A>,
  recover: (error: unknown) => B | PromiseLike<B>
): Effect.Effect<A | B, MainFailure> => tryHost(operation, () => run().catch(recover));

/**
 * Retains a host Promise's rejection handler without recovering synchronous acquisition throws.
 *
 * **Example** (Read the driver boundary)
 *
 * ```ts
 * import { tryHostRecover } from "./MediaFiles.driver.js"
 * tryHostRecover.name === "tryHostRecover"
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const tryHostRecover: {
  <A, B>(
    run: () => Promise<A>,
    recover: (error: unknown) => B | PromiseLike<B>
  ): (operation: string) => Effect.Effect<A | B, MainFailure>;
  <A, B>(
    operation: string,
    run: () => Promise<A>,
    recover: (error: unknown) => B | PromiseLike<B>
  ): Effect.Effect<A | B, MainFailure>;
} = Object.defineProperty(dual(3, tryHostRecoverBody), "name", { value: "tryHostRecover" });

/**
 * Legacy facade value. A carried failure exposes the thrown object; anything else stays itself.
 *
 * **Example** (Unwrap the thrown filesystem error)
 *
 * ```ts
 * import { carry, unwrapLegacy } from "./MediaFiles.driver.js"
 * const original = new Error("filesystem");
 * unwrapLegacy(carry("write", original)) === original
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const unwrapLegacy = (error: unknown): unknown => (S.is(MainFailure)(error) ? error.original : error);

/**
 * Shared producer completion. Every caller adopts the same native completion,
 * preserving Promise reaction registration order on success and failure.
 *
 * @category models
 * @since 0.0.0
 */
export interface PosterTask {
  readonly adopt: Effect.Effect<string | null, MainFailure>;
  readonly complete: (exit: Exit.Exit<string | null, MainFailure>) => void;
}

/**
 * Allocates the public completion boundary, independently of the producer fiber.
 *
 * **Example** (Create an uncompleted task)
 *
 * ```ts
 * import { makePosterTask } from "./MediaFiles.driver.js"
 * const task = makePosterTask(() => undefined)
 * void task.adopt
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const makePosterTask = (cleanup: () => void): PosterTask => {
  const completion = Promise.withResolvers<Exit.Exit<string | null, MainFailure>>();
  const finalized = completion.promise.finally(cleanup);
  return {
    complete: completion.resolve,
    adopt: Effect.promise(() => finalized).pipe(Effect.andThen((exit) => exit)),
  };
};

/**
 * One native Promise continuation turn, without a timer or a fiber-dispatch yield.
 *
 * **Example** (Preserve an old awaited async return)
 *
 * ```ts
 * import { posterTurn } from "./MediaFiles.driver.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(posterTurn) === true
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const posterTurn = Effect.callback<void>((resume) => {
  queueMicrotask(() => resume(Effect.void));
});
