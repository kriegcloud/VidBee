import * as Atom from "effect/reactivity/Atom";

/** Bilingual choices retained per download for the document.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptBilingualPreference {
  enabled: boolean;
  secondaryKey: string;
}

/** The selected document keeps each video's bilingual preferences across navigation.
 *
 * **Example** (Read the document's initial preferences)
 *
 * ```ts
 * import * as AtomRegistry from "effect/reactivity/AtomRegistry"
 * import { transcriptReading } from "./TranscriptReading.atoms.js"
 * const registry = AtomRegistry.make()
 * registry.get(transcriptReading) // => {}
 * registry.dispose()
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const transcriptReading = Atom.make<Record<string, TranscriptBilingualPreference>>({}).pipe(Atom.keepAlive);

/** The caption line that is open for editing, with the text in its editor.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptCaptionDraft {
  /** Text of the line when its editor opened. */
  readonly original: string;
  readonly segmentId: string;
  readonly status: "failed" | "open" | "saving";
  readonly text: string;
}

/** The open caption editor of each download. A text that could not be saved outlives a search, a scroll and another tab.
 *
 * **Example** (Read the document's initial drafts)
 *
 * ```ts
 * import * as AtomRegistry from "effect/reactivity/AtomRegistry"
 * import { transcriptCaptionDrafts } from "./TranscriptReading.atoms.js"
 * const registry = AtomRegistry.make()
 * registry.get(transcriptCaptionDrafts) // => {}
 * registry.dispose()
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const transcriptCaptionDrafts = Atom.make<Record<string, TranscriptCaptionDraft | undefined>>({}).pipe(
  Atom.keepAlive
);
