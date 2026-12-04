import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

/**
 * Names the main-only raw rejection carrier.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { LegacyOwnerRejectionKind } from "./LegacyOwnerRejection.model.js";
 * LegacyOwnerRejectionKind.make("LegacyOwnerRejection");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const LegacyOwnerRejectionKind = LiteralKit(["LegacyOwnerRejection"]);

/**
 * Retains raw host rejection identity without evaluating a diagnostic message. Never encode this main-only carrier.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
 * LegacyOwnerRejection.make({ operation: "thumbnail.getThumbnailPath", original: undefined });
 * ```
 * @category errors
 * @since 0.0.0
 */
export class LegacyOwnerRejection extends S.TaggedClass<LegacyOwnerRejection, { readonly brand: unique symbol }>()(
  "LegacyOwnerRejection",
  {
    operation: S.String,
    original: S.Unknown,
  }
) {}
