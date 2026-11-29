import { LiteralKit } from "@vidbee/schema/LiteralKit";

/**
 * Selects the lifetime and quit wait set of accepted work on the shared owner.
 *
 * **Example** (Select transport lifetime)
 * ```ts
 * import { OperationCohort } from "./ApplicationOperations.model.js";
 * const cohort: typeof OperationCohort.Type = "transport";
 * void cohort;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const OperationCohort = LiteralKit(["foundation", "transport"]);
