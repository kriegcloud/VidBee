import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";

const $I = $DesktopId.create("shared/RendererTracePolicy.model");

/**
 * Local construction policy for logical clients; never encoded as authority.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { RendererTracePolicy } from "./RendererTracePolicy.model.js";
 * RendererTracePolicy.make("Foundation");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const RendererTracePolicy = LiteralKit(["Foundation", "LegacyCapability"]).pipe(
  $I.annoteSchema("RendererTracePolicy", { description: "Trusted local logical-client tracing selection." })
);

/** Construction-fixed logical-client tracing policy.
 * @category type-level
 * @since 0.0.0
 */
export type RendererTracePolicy = typeof RendererTracePolicy.Type;
