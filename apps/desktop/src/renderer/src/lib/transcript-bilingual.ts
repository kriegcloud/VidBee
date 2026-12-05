import * as A from "effect/Array";
import { dual, pipe } from "effect/Function";
import * as O from "effect/Option";
import * as R from "effect/Record";
import * as Str from "effect/String";
import { alignSubtitleCues } from "../../../shared/subtitle-export.js";
import type { TranscriptSnapshotView } from "../store/TranscriptLibrary.model.js";

/** Selectable transcript subtitle source.
 *
 * **Example** (Bilingual caption alignment)
 * ```ts
 * import type { CaptionSource } from "./transcript-bilingual.js"
 * export type Value = CaptionSource
 * ```
 * @category type-level
 * @since 0.0.0
 */
export type CaptionSource = NonNullable<TranscriptSnapshotView["sources"]>[number];

/** Timed subtitle text used for alignment.
 *
 * **Example** (Bilingual caption alignment)
 * ```ts
 * import type { BilingualCue } from "./transcript-bilingual.js"
 * export type Value = BilingualCue
 * ```
 * @category type-level
 * @since 0.0.0
 */
export interface BilingualCue {
  endMs: number;
  startMs: number;
  text: string;
}

/** Compare language families independently of region and platform auto-caption markers.
 *
 * **Example** (Bilingual caption alignment)
 * ```ts
 * import { captionLanguageFamily } from "./transcript-bilingual.js"
 * export const align = captionLanguageFamily
 * ```
 * @category utilities
 * @since 0.0.0
 */
export function captionLanguageFamily(language: string | null | undefined): string {
  return pipe(
    language ?? "",
    Str.trim,
    Str.toLowerCase,
    Str.replaceAll("_", "-"),
    Str.replace(/^(?:ai|auto|automatic)-/, ""),
    Str.split("-")
  )[0];
}

/** Offer every other subtitle source, regardless of language or origin.
 *
 * **Example** (Bilingual caption alignment)
 * ```ts
 * import { bilingualCaptionSources } from "./transcript-bilingual.js"
 * export const align = bilingualCaptionSources
 * ```
 * @category utilities
 * @since 0.0.0
 */
export function bilingualCaptionSources(sources: readonly CaptionSource[]): CaptionSource[] {
  const selected = O.getOrUndefined(A.findFirst(sources, (source) => source.selected)) ?? sources[0];
  return A.filter(sources, (source) => source.key !== selected?.key);
}

/** Assign each secondary cue to its strongest time overlap, preserving differing cue boundaries.
 *
 * **Example** (Bilingual caption alignment)
 * ```ts
 * import { alignBilingualCaptions } from "./transcript-bilingual.js"
 * export const align = alignBilingualCaptions
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const alignBilingualCaptions: {
  (secondary: readonly BilingualCue[]): (primary: readonly (BilingualCue & { id: string })[]) => Record<string, string>;
  (primary: readonly (BilingualCue & { id: string })[], secondary: readonly BilingualCue[]): Record<string, string>;
} = dual(2, (primary: readonly (BilingualCue & { id: string })[], secondary: readonly BilingualCue[]) => {
  const aligned = alignSubtitleCues(primary, secondary);
  return R.fromEntries(
    A.flatMap(primary, (cue, index) => {
      const text = aligned[index];
      return text !== undefined && Str.isNonEmpty(text) ? [[cue.id, text] as const] : [];
    })
  );
});
