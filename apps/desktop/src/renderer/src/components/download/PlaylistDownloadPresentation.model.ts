import * as Arr from "effect/Array";
import { dual } from "effect/Function";

type PlaylistEntry = { readonly id: string };

/**
 * Materialize empty range selection into all playlist entry ids.
 *
 * **Example** (Empty selection expands)
 *
 * ```ts
 * import { materializePlaylistSelection } from "./PlaylistDownloadPresentation.model.js"
 * materializePlaylistSelection([], [{ id: "e1" }, { id: "e2" }]) // => ["e1", "e2"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const materializePlaylistSelection: {
  (previous: readonly string[], entries: readonly PlaylistEntry[] | undefined): readonly string[];
  (entries: readonly PlaylistEntry[] | undefined): (previous: readonly string[]) => readonly string[];
} = dual(2, (previous: readonly string[], entries: readonly PlaylistEntry[] | undefined): readonly string[] => {
  if (previous.length > 0 || entries === undefined) {
    return previous;
  }
  return Arr.map(entries, (entry) => entry.id);
});
