import { atom } from "jotai";
import type { TranscriptSnapshotView } from "./TranscriptLibrary.model";

/**
 * Transcript map value shared between strict playback and legacy detail views.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptMapPlaybackView = TranscriptSnapshotView;

/**
 * Library map keyed by download id. Defined outside legacy `transcripts.ts` so strict playback can subscribe without the ipc graph.
 *
 * **Example** (Empty default)
 *
 * ```ts
 * import { transcriptMapAtom } from "./transcript-map.atom.js"
 * // jotai default {}
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const transcriptMapAtom = atom<Record<string, TranscriptSnapshotView>>({});
