import * as Effect from "effect/Effect";
import * as Registry from "effect/reactivity/AtomRegistry";
import type * as Atom from "effect/reactivity/Atom";

/**
 * Runs one invocation in a fresh private result atom and releases that atom when the invocation settles.
 *
 * **Example** (Use invokePrivateAtom with its owner)
 *
 * ```ts
 * import { invokePrivateAtom } from "./Invocation.atoms.js"
 * import * as Effect from "effect/Effect"
 * import * as Atom from "effect/reactivity/Atom"
 * import * as Registry from "effect/reactivity/AtomRegistry"
 * export const run = invokePrivateAtom({
 *   registry: Registry.make(),
 *   make: () => Atom.fn((input: string) => Effect.succeed(input)),
 *   input: "ready"
 * });
 * // Run inside a scope; the private atom is released when the invocation settles.
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const invokePrivateAtom = Effect.fn("Invocation.privateAtom")(function* <Arg, A, E>(options: {
  readonly registry: Registry.AtomRegistry;
  readonly make: () => Atom.AtomResultFn<Arg, A, E>;
  readonly input: Arg;
}) {
  const atom = options.make();
  const release = options.registry.mount(atom);
  return yield* Effect.ensuring(
    Effect.andThen(
      Effect.sync(() => {
        options.registry.set(atom, options.input);
      }),
      Registry.getResult(options.registry, atom, { suspendOnWaiting: true })
    ),
    Effect.sync(release)
  );
});
