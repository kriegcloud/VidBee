import * as Effect from "effect/Effect";

/** Waits for a promise of i18next or of a module import inside an Effect test. */
export const settled = <A>(run: () => Promise<A>): Effect.Effect<A> => Effect.promise(run);
