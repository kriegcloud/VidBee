import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

export class DifferentialError extends S.TaggedError<DifferentialError, { readonly brand: unique symbol }>(
  "@vidbee/differential-kit/Differential.errors/DifferentialError"
)("DifferentialError", {
  operation: LiteralKit(["observe", "git", "load", "plant", "workspace"]),
  detail: S.String,
  cause: S.optionalKey(S.Unknown),
}) {}
