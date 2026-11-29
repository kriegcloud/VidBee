import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";

const rangeKind = LiteralKit(["start", "end"]);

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

/**
 * Publish an explicit checkbox selection before resetting the numeric range.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { playlistEntryChecked } from "./PlaylistDownloadPresentation.model.js"
 * void playlistEntryChecked
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistEntryChecked = ({
  entryId,
  checked,
  entries,
  ports,
}: {
  readonly entryId: string;
  readonly checked: boolean;
  readonly entries: readonly PlaylistEntry[] | undefined;
  readonly ports: {
    readonly updateSelection: (update: (previous: readonly string[]) => readonly string[]) => void;
    readonly setStart: (value: string) => void;
    readonly setEnd: (value: string) => void;
  };
}): void => {
  ports.updateSelection((previous) => {
    const materialized = materializePlaylistSelection(previous, entries);
    const membership = HashSet.fromIterable(materialized);
    if (checked) return HashSet.has(membership, entryId) ? materialized : [...materialized, entryId];
    return Arr.filter(materialized, (id) => id !== entryId);
  });
  ports.setStart("1");
  ports.setEnd("");
};
/**
 * Publish a numeric range edit before clearing explicit selection.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { playlistRangeChanged } from "./PlaylistDownloadPresentation.model.js"
 * void playlistRangeChanged
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistRangeChanged = ({
  kind,
  value,
  selectedCount,
  ports,
}: {
  readonly kind: typeof rangeKind.Type;
  readonly value: string;
  readonly selectedCount: number;
  readonly ports: {
    readonly setStart: (value: string) => void;
    readonly setEnd: (value: string) => void;
    readonly clearSelection: () => void;
  };
}): void => {
  if (kind === "start") ports.setStart(value);
  else ports.setEnd(value);
  if (selectedCount > 0) ports.clearSelection();
};
