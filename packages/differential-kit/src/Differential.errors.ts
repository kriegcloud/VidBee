import { $DifferentialKitId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DifferentialKitId.create("Differential.errors");

/**
 * Identifies the harness operation that failed and retains its underlying cause.
 *
 * **Example** (Report a refused observation)
 *
 * ```ts
 * import { DifferentialError } from "@vidbee/differential-kit"
 * const problem = DifferentialError.make({ operation: "observe", detail: "Invocation did not settle" })
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class DifferentialError extends S.TaggedError<DifferentialError, { readonly brand: unique symbol }>(
  $I`DifferentialError`
)(
  "DifferentialError",
  {
    operation: LiteralKit(["observe", "git", "load", "plant", "workspace"]),
    detail: S.String,
    cause: S.optionalKey(S.Unknown),
  },
  $I.annote("DifferentialError", { description: "A failed differential harness operation with its original cause." })
) {
  override get message(): string {
    return this.detail;
  }
}
