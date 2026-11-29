import * as S from "effect/Schema";

/**
 * Primitive JS runtime arguments supplied by the installed binary owner.
 *
 * **Example** (Describe the runtime provider)
 *
 * ```ts
 * import { CommandRuntime } from "./CommandUtils.model.js";
 * void CommandRuntime;
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CommandRuntime = S.Struct({
  getJsRuntimeArgs: S.declare<() => string[]>((value): value is () => string[] => typeof value === "function"),
});

/** Primitive runtime provider contract.
 * @category models
 * @since 0.0.0
 */
export type CommandRuntime = typeof CommandRuntime.Type;
