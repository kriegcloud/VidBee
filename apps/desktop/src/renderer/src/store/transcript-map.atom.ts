import { atom } from "jotai";
import { transcriptAtoms } from "./Transcript.atoms.js";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { createStore } from "jotai";
import type { TranscriptSnapshotView } from "./TranscriptLibrary.model.js";

/**
 * Transcript map value shared between strict playback and legacy detail views.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptMapPlaybackView = TranscriptSnapshotView;

const selectedRegistry = atom<AtomRegistry.AtomRegistry | undefined>(undefined);
const revision = atom(0);

/**
 * Borrow the visible desktop document registry before mounting its views.
 *
 * **Example** (Connect the compatibility store to its document)
 *
 * ```ts
 * import { bindTranscriptRegistry } from "./transcript-map.atom.js"
 * export const bind = bindTranscriptRegistry
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const bindTranscriptRegistry = ({
  registry,
  store,
}: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly store: ReturnType<typeof createStore>;
}): (() => void) => {
  const publish = () => store.set(revision, (previous) => previous + 1);
  const unsubscribeMap = registry.subscribe(transcriptAtoms.map, publish);
  const unsubscribeModels = registry.subscribe(transcriptAtoms.modelPrep, publish);
  const unsubscribeReading = registry.subscribe(transcriptAtoms.reading, publish);
  const unsubscribeDrafts = registry.subscribe(transcriptAtoms.captionDrafts, publish);
  const unsubscribePrompt = registry.subscribe(transcriptAtoms.promptHandoff, publish);
  store.set(selectedRegistry, registry);
  return () => {
    unsubscribeMap();
    unsubscribeModels();
    unsubscribeReading();
    unsubscribeDrafts();
    unsubscribePrompt();
    if (store.get(selectedRegistry) === registry) store.set(selectedRegistry, undefined);
  };
};

/**
 * Project a transcript atom to an existing Jotai consumer. An unselected store uses its own provisional state.
 *
 * **Example** (Expose provisional model prep status to Jotai)
 *
 * ```ts
 * import { transcriptAtoms } from "./Transcript.atoms.js"
 * import { initialTranscriptModelPrep } from "./TranscriptModels.atoms.js"
 * import { projectTranscriptAtom } from "./transcript-map.atom.js"
 * export const prep = projectTranscriptAtom({ source: transcriptAtoms.modelPrep, initial: initialTranscriptModelPrep })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const projectTranscriptAtom = <A>({
  source,
  initial,
}: {
  readonly source: Atom.Writable<A, A>;
  readonly initial: A;
}) => {
  const unselected = atom(initial);
  return atom(
    (get) => {
      const selected = get(selectedRegistry);
      get(revision);
      return selected === undefined ? get(unselected) : selected.get(source);
    },
    (get, set, update: A | ((current: A) => A)) => {
      const selected = get(selectedRegistry);
      const next =
        typeof update === "function"
          ? (update as (current: A) => A)(selected === undefined ? get(unselected) : selected.get(source))
          : update;
      if (selected === undefined) set(unselected, next);
      else selected.set(source, next);
    }
  );
};

/**
 * Library map keyed by download id. Reads use the document registry once the visible binding is installed.
 *
 * **Example** (Empty initial map)
 *
 * ```ts
 * import { transcriptMapAtom } from "./transcript-map.atom.js"
 * // jotai default {}
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const transcriptMapAtom = projectTranscriptAtom({ source: transcriptAtoms.map, initial: {} });
