import { atom } from "jotai";
import type { MetadataSession } from "../Metadata.atoms.js";

/**
 * Project the five dialog fields from a borrowed document session.
 *
 * **Example** (Read through the document)
 *
 * ```ts
 * import { makeVideoProjection } from "./video.strict.js"
 * import { makeMetadataSession } from "../Metadata.atoms.js"
 * const video = makeVideoProjection(makeMetadataSession())
 * void video.currentVideoInfoAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const makeVideoProjection = (session: MetadataSession) => {
  const revision = atom(0);
  const snapshot = atom((get) => {
    get(revision);
    return session.snapshot();
  });
  return {
    revision,
    currentVideoInfoAtom: atom((get) => get(snapshot).video),
    currentVideoInfoSourceUrlAtom: atom((get) => get(snapshot).sourceUrl),
    videoInfoLoadingAtom: atom((get) => get(snapshot).loading),
    videoInfoErrorAtom: atom((get) => get(snapshot).error),
    videoInfoCommandAtom: atom((get) => get(snapshot).command),
  };
};
