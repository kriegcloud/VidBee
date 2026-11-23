import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";

const $PolicyId = $DesktopId.create("main/ipc/RegistrationPolicy.model");

/**
 * Names the download observation family whose active token is required before an active or history snapshot.
 *
 * **Example** (Read the downloads family)
 *
 * ```ts
 * import { DownloadsFamily } from "./RegistrationPolicy.model.js"
 * export const family = DownloadsFamily
 * family // => "downloads"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const DownloadsFamily = "downloads";
/**
 * Names the transcript observation family captured with downloads when an operation publishes both.
 *
 * **Example** (Read the transcript family)
 *
 * ```ts
 * import { TranscriptFamily } from "./RegistrationPolicy.model.js"
 * export const family = TranscriptFamily
 * family // => "transcript"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const TranscriptFamily = "transcript";
/**
 * Names the card-capture registration required together with the Mermaid registration.
 *
 * **Example** (Read the card family)
 *
 * ```ts
 * import { CaptureCardFamily } from "./RegistrationPolicy.model.js"
 * export const family = CaptureCardFamily
 * family // => "capture-card"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const CaptureCardFamily = "capture-card";
/**
 * Names the Mermaid-capture registration required together with the card registration.
 *
 * **Example** (Read the Mermaid family)
 *
 * ```ts
 * import { CaptureMermaidFamily } from "./RegistrationPolicy.model.js"
 * export const family = CaptureMermaidFamily
 * family // => "capture-mermaid"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const CaptureMermaidFamily = "capture-mermaid";
/**
 * Requires one card token and one Mermaid token before capture readiness work.
 *
 * **Example** (Read the ready families)
 *
 * ```ts
 * import { CaptureReadyFamilies } from "./RegistrationPolicy.model.js"
 * export const families = CaptureReadyFamilies
 * families.length // => 2
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const CaptureReadyFamilies = [CaptureCardFamily, CaptureMermaidFamily] as const;

/**
 * Admits only the four registration families this capability binds to the shared subscription owner.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { RegistrationFamily } from "./RegistrationPolicy.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(RegistrationFamily)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const RegistrationFamily = LiteralKit([
  DownloadsFamily,
  TranscriptFamily,
  CaptureCardFamily,
  CaptureMermaidFamily,
]).pipe(
  $PolicyId.annoteSchema("RegistrationFamily", {
    description: "Registration family bound to the shared document subscription owner.",
  })
);
/**
 * Decoded representation validated by {@link RegistrationFamily}.
 *
 * @category type-level
 * @since 0.0.0
 */
export type RegistrationFamily = typeof RegistrationFamily.Type;

/**
 * Reports whether tokens contain each expected family once, so a duplicate or a missing family fails before subscription lookup.
 *
 * **Example** (Reject a duplicate card token)
 *
 * ```ts
 * import { exactFamilySelection, CaptureCardFamily, CaptureMermaidFamily } from "./RegistrationPolicy.model.js"
 * export const accepted = exactFamilySelection(
 *   [{ family: CaptureCardFamily }, { family: CaptureMermaidFamily }],
 *   [CaptureCardFamily, CaptureMermaidFamily]
 * )
 * accepted // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const exactFamilySelection: {
  (families: ReadonlyArray<string>): (tokens: ReadonlyArray<{ readonly family: string }>) => boolean;
  (tokens: ReadonlyArray<{ readonly family: string }>, families: ReadonlyArray<string>): boolean;
} = dual(2, (tokens: ReadonlyArray<{ readonly family: string }>, families: ReadonlyArray<string>): boolean => {
  if (tokens.length !== families.length || families.length > 16) return false;
  for (const family of families) {
    let count = 0;
    for (const token of tokens) if (token.family === family) count++;
    if (count !== 1) return false;
  }
  return true;
});
