import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import type { RendererTracePolicy } from "./RendererTracePolicy.model.js";

/**
 * Supplies trusted local tracing selection before a logical client is constructed.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { RendererTraceSelection } from "./RendererTracePolicy.service.js";
 * export const foundation = RendererTraceSelection.of("Foundation");
 * ```
 * @category services
 * @since 0.0.0
 */
export class RendererTraceSelection extends Context.Service<RendererTraceSelection, RendererTracePolicy>()(
  "vidbee/shared/RendererTracePolicy.service/RendererTraceSelection"
) {}

/**
 * Selects a named Foundation wrapper around an untraced request program.
 * The authenticated request context supplies the policy; absent selection retains
 * the existing Foundation behavior. Detached owners capture this same context.
 *
 * **Example** (Select an existing helper span)
 * ```ts
 * import { traceRendererCall } from "./RendererTracePolicy.service.js";
 * import * as Effect from "effect/Effect";
 * export const read = traceRendererCall("Example.read")(Effect.succeed(1));
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const traceRendererCall = (name: string) => {
  const named = Effect.fn(name)(<A, E, R>(effect: Effect.Effect<A, E, R>) => effect);
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Effect.serviceOption(RendererTraceSelection), (selection) =>
      O.getOrElse(selection, (): RendererTracePolicy => "Foundation") === "Foundation" ? named(effect) : effect
    );
};
