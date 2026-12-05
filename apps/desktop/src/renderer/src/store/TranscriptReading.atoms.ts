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
