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
 * The admitted names are `downloads`, `transcript`, `capture-card` and `capture-mermaid`.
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
 * Reports whether the token family multiset equals the expected names.
 *
 * **Details**
 *
 * An empty token list and an empty expected list is an exact selection and returns true.
 * A duplicated expected name returns false. More than 16 expected names returns false.
 * Every other call is true only when each expected family occurs once and no token carries an extra family.
 *
 * **Example** (Accept one card token and one Mermaid token)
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
  if (families.length > 16) return false;
  if (tokens.length !== families.length) return false;
  for (const family of families) {
    let expected = 0;
    for (const name of families) if (name === family) expected++;
    if (expected !== 1) return false;
    let count = 0;
    for (const token of tokens) if (token.family === family) count++;
    if (count !== 1) return false;
  }
  return true;
});

/**
 * Retains hidden-document foundation reads and adds exact capture registration and Ready.
 * Visible documents retain ordinary authority and cannot register capture streams.
 *
 * **Example** (Deny a hidden file operation)
 * ```ts
 * import { allowsCaptureProcedure } from "./RegistrationPolicy.model.js";
 * allowsCaptureProcedure("capture", "Files.OpenFile") === false;
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const allowsCaptureProcedure: {
  (tag: string): (role: "visible" | "capture") => boolean;
  (role: "visible" | "capture", tag: string): boolean;
} = dual(2, (role: "visible" | "capture", tag: string): boolean => {
  const capture = tag === "ShareCapture.Watch" || tag === "ShareCapture.WatchMermaid" || tag === "ShareCapture.Ready";
  const foundation =
    tag === "App.GetPlatform" ||
    tag === "App.GetVersion" ||
    tag === "Settings.WatchChanged" ||
    tag === "Settings.Get" ||
    tag === "Settings.GetAll";
  return role === "capture" ? capture || foundation : !capture;
});
