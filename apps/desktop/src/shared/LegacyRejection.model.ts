import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/LegacyRejection.model");

/**
 * Classifies the observation made by Electron after a handler rejects.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { LegacyRejectionKind } from "./LegacyRejection.model.js";
 * LegacyRejectionKind.make("Text");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const LegacyRejectionKind = LiteralKit(["Text", "AbsentResult", "SerializationFailed"]).pipe(
  $I.annoteSchema("LegacyRejectionKind", { description: "Electron handler rejection observation classes." })
);

/**
 * Carries only the serialized rejection observation; the original value stays in main.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { LegacyRejectionObservation } from "./LegacyRejection.model.js";
 * LegacyRejectionObservation.make({ _tag: "Text", text: "TypeError: failed" });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const LegacyRejectionObservation = LegacyRejectionKind.toTaggedUnion("_tag")({
  Text: { text: S.String },
  AbsentResult: {},
  SerializationFailed: {},
}).pipe(
  $I.annoteSchema("LegacyRejectionObservation", {
    description: "Serialized rejection observation without the original value.",
  })
);

/** Decoded legacy rejection observation.
 * @category type-level
 * @since 0.0.0
 */
export type LegacyRejectionObservation = typeof LegacyRejectionObservation.Type;

/** Decoded rejection observation classification.
 * @category type-level
 * @since 0.0.0
 */
export type LegacyRejectionKind = typeof LegacyRejectionKind.Type;
