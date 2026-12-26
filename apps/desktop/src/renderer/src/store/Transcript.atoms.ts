import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as R from "effect/Record";
import * as Atom from "effect/reactivity/Atom";
import { stripTranscriptMapSnapshot } from "../lib/transcript-detail-merge.js";
import { transcriptModelPrep } from "./TranscriptModels.atoms.js";
import { transcriptPromptHandoff } from "./TranscriptPromptTab.atoms.js";
import { transcriptCaptionDrafts, transcriptReading } from "./TranscriptReading.atoms.js";
import type { TranscriptListState, TranscriptSnapshotView } from "./TranscriptLibrary.model.js";

/** Transcript view state read through the visible document's registry.
 *
 * **Example** (Read the model prep atom from a document registry)
 *
 * ```ts
 * import { transcriptAtoms } from "./Transcript.atoms.js"
 * import * as AtomRegistry from "effect/reactivity/AtomRegistry"
 * const registry = AtomRegistry.make()
 * registry.get(transcriptAtoms.modelPrep).ready // => true
 * registry.dispose()
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const transcriptAtoms = {
  map: Atom.make<Record<string, TranscriptSnapshotView>>({}).pipe(Atom.keepAlive),
  modelPrep: transcriptModelPrep,
  reading: transcriptReading,
  captionDrafts: transcriptCaptionDrafts,
  promptHandoff: transcriptPromptHandoff,
};

type TranscriptMap = Record<string, TranscriptSnapshotView>;

/** Keep the newer list row and remove its detail body.
 *
 * **Example** (Use the current row as the baseline)
 *
 * ```ts
 * import { mergeTranscriptSnapshot } from "./Transcript.atoms.js"
 * export const overlay = mergeTranscriptSnapshot
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeTranscriptSnapshot: {
  (previous: TranscriptSnapshotView | undefined, incoming: TranscriptSnapshotView): TranscriptSnapshotView;
  (incoming: TranscriptSnapshotView): (previous: TranscriptSnapshotView | undefined) => TranscriptSnapshotView;
} = dual(2, (previous: TranscriptSnapshotView | undefined, incoming: TranscriptSnapshotView) =>
  stripTranscriptMapSnapshot(
    previous !== undefined && (incoming.updatedAt ?? 0) < (previous.updatedAt ?? 0) ? previous : incoming
  )
);

/** Delete a row when a live update has no transcript, or retain the newest compact row.
 *
 * **Example** (Apply a live update to the transcript map)
 *
 * ```ts
 * import { applyTranscriptSnapshot } from "./Transcript.atoms.js"
 * export const apply = applyTranscriptSnapshot
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const applyTranscriptSnapshot: {
  (previous: TranscriptMap, incoming: TranscriptSnapshotView): TranscriptMap;
  (incoming: TranscriptSnapshotView): (previous: TranscriptMap) => TranscriptMap;
} = dual(2, (previous: TranscriptMap, incoming: TranscriptSnapshotView): TranscriptMap => {
  if (incoming.listState === "none") {
    if (!(incoming.downloadTaskId in previous)) return previous;
    const next = { ...previous };
    delete next[incoming.downloadTaskId];
    return next;
  }
  return {
    ...previous,
    [incoming.downloadTaskId]: mergeTranscriptSnapshot(previous[incoming.downloadTaskId], incoming),
  };
});

/** Overlay a new status map without clobbering newer live rows.
 *
 * **Example** (Keep current rows while an empty status read settles)
 *
 * ```ts
 * import { mergeTranscriptMaps } from "./Transcript.atoms.js"
 * mergeTranscriptMaps({}, {}) // => {}
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeTranscriptMaps: {
  (previous: TranscriptMap, incoming: TranscriptMap): TranscriptMap;
  (incoming: TranscriptMap): (previous: TranscriptMap) => TranscriptMap;
} = dual(2, (previous: TranscriptMap, incoming: TranscriptMap): TranscriptMap => {
  const next = { ...previous };
  for (const [id, snapshot] of R.toEntries(incoming)) {
    next[id] = mergeTranscriptSnapshot(previous[id], snapshot);
  }
  return next;
});

const activeStates = HashSet.fromIterable<TranscriptListState>(["queued", "retry-scheduled", "running"]);
const listedStates = HashSet.fromIterable<TranscriptListState>([
  "cancelled",
  "completed",
  "failed",
  "no-speech",
  "queued",
  "retry-scheduled",
  "running",
]);

/** True while the transcript still has active queue work.
 *
 * **Example** (Keep listening for running partials)
 *
 * ```ts
 * import { isInProgressTranscript } from "./Transcript.atoms.js"
 * isInProgressTranscript("running") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isInProgressTranscript = (state: TranscriptListState): boolean => HashSet.has(activeStates, state);

/** True once the transcript has a visible row in the library.
 *
 * **Example** (Skip an untouched video)
 *
 * ```ts
 * import { isListedTranscript } from "./Transcript.atoms.js"
 * isListedTranscript("none") // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isListedTranscript = (state: TranscriptListState): boolean => HashSet.has(listedStates, state);
