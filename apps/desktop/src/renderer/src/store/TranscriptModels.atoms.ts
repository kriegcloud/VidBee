import * as P from "effect/Predicate";
import * as Atom from "effect/reactivity/Atom";
import type { ModelPrepStatus } from "@vidbee/transcription/Model.model";

/** Provisional state rendered before the first model update or prep read.
 *
 * **Example** (Read the first visible progress percentage)
 *
 * ```ts
 * import { initialTranscriptModelPrep } from "./TranscriptModels.atoms.js"
 * initialTranscriptModelPrep.percent // => 100
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const initialTranscriptModelPrep: ModelPrepStatus = { downloading: false, ready: true, percent: 100 };

/** Document-owned model preparation progress.
 *
 * **Example** (Read the provisional status)
 *
 * ```ts
 * import * as AtomRegistry from "effect/reactivity/AtomRegistry"
 * import { transcriptModelPrep } from "./TranscriptModels.atoms.js"
 * const registry = AtomRegistry.make()
 * registry.get(transcriptModelPrep).ready // => true
 * registry.dispose()
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const transcriptModelPrep = Atom.make(initialTranscriptModelPrep).pipe(Atom.keepAlive);

const parsePrepStatus = (raw: unknown): ModelPrepStatus | null => {
  if (typeof raw !== "object" || raw === null || !P.hasProperty(raw, "ready") || !P.isBoolean(raw.ready)) return null;
  const percent =
    P.hasProperty(raw, "percent") && P.isNumber(raw.percent) && Number.isFinite(raw.percent) ? raw.percent : 0;
  return {
    downloading: P.hasProperty(raw, "downloading") && raw.downloading === true,
    ready: raw.ready,
    percent: Math.min(100, Math.max(0, Math.round(percent))),
  };
};

/** Subscribe before reading the initial prep snapshot. A live event wins even when the read completes later.
 *
 * **Example** (Read a prep snapshot and write the accepted status)
 *
 * ```ts
 * import { observeTranscriptModelPrep } from "./TranscriptModels.atoms.js"
 * import * as AtomRegistry from "effect/reactivity/AtomRegistry"
 * import { transcriptModelPrep } from "./TranscriptModels.atoms.js"
 * const registry = AtomRegistry.make()
 * const stop = observeTranscriptModelPrep({
 *   subscribe: () => () => {},
 *   read: () => Promise.resolve({ downloading: false, ready: true, percent: 100 }),
 *   write: (status) => registry.set(transcriptModelPrep, status),
 *   report: () => {}
 * })
 * stop()
 * registry.dispose()
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const observeTranscriptModelPrep = ({
  subscribe,
  read,
  write,
  report,
}: {
  readonly subscribe: (receive: (raw: unknown) => void) => () => void;
  readonly read: () => Promise<unknown>;
  readonly write: (status: ModelPrepStatus) => void;
  readonly report: (error: unknown) => void;
}): (() => void) => {
  let disposed = false;
  let receivedLiveStatus = false;
  const unsubscribe = subscribe((raw) => {
    const status = parsePrepStatus(raw);
    if (status === null) return;
    receivedLiveStatus = true;
    write(status);
  });
  void read()
    .then((raw) => {
      if (disposed || receivedLiveStatus) return;
      const status = parsePrepStatus(raw);
      if (status !== null) write(status);
    })
    .catch(report);
  return () => {
    disposed = true;
    unsubscribe();
  };
};
