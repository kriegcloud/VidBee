import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Num from "effect/Number";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as S from "effect/Schema";

const RangeBound = LiteralKit(["start", "end"]);

/**
 * Which playlist entries a download takes: a numeric range, or entries picked one by one.
 *
 * The range keeps the text of its two fields. An empty manual selection means no entries.
 *
 * **Example** (Reject an unknown selection)
 *
 * ```ts
 * import { PlaylistSelection } from "./PlaylistDownloadPresentation.model.js"
 * import * as S from "effect/Schema"
 * S.is(PlaylistSelection)({ _tag: "Everything" }) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PlaylistSelection = S.Union([
  S.TaggedStruct("Range", { start: S.String, end: S.String }),
  S.TaggedStruct("Manual", { ids: S.String.pipe(S.Array) }),
]);

/**
 * Runtime type for {@link PlaylistSelection}.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaylistSelection = typeof PlaylistSelection.Type;

/**
 * The selection of a freshly loaded playlist: every entry.
 *
 * **Example** (Start with the whole playlist)
 *
 * ```ts
 * import { wholePlaylist } from "./PlaylistDownloadPresentation.model.js"
 * wholePlaylist // => { _tag: "Range", start: "1", end: "" }
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const wholePlaylist: PlaylistSelection = { _tag: "Range", start: "1", end: "" };

/**
 * A manual selection without entries.
 *
 * **Example** (Select nothing)
 *
 * ```ts
 * import { emptyPlaylistSelection } from "./PlaylistDownloadPresentation.model.js"
 * emptyPlaylistSelection // => { _tag: "Manual", ids: [] }
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const emptyPlaylistSelection: PlaylistSelection = { _tag: "Manual", ids: [] };

type PlaylistEntry = { readonly id: string; readonly index: number };
type PlaylistEntries<Entry extends PlaylistEntry> = {
  readonly entryCount: number;
  readonly entries: readonly Entry[];
};

const rangeBounds = ({ start, end }: { readonly start: string; readonly end: string }, entryCount: number) => {
  const parsedStart = Math.max(Number.parseInt(start, 10) || 1, 1);
  const parsedEnd = end === "" ? undefined : Math.max(Number.parseInt(end, 10), parsedStart);
  const clamp = (value: number) => (entryCount > 0 ? Math.min(value, entryCount) : value);
  return { start: clamp(parsedStart), end: parsedEnd === undefined ? undefined : clamp(parsedEnd) };
};

/**
 * List the playlist entries that a selection covers.
 *
 * **Example** (Nothing stays nothing)
 *
 * ```ts
 * import { emptyPlaylistSelection, selectedPlaylistEntries } from "./PlaylistDownloadPresentation.model.js"
 * const playlist = { entryCount: 1, entries: [{ id: "e1", index: 1 }] }
 * selectedPlaylistEntries(emptyPlaylistSelection, playlist) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const selectedPlaylistEntries: {
  <Entry extends PlaylistEntry>(selection: PlaylistSelection, playlist: PlaylistEntries<Entry>): Entry[];
  <Entry extends PlaylistEntry>(playlist: PlaylistEntries<Entry>): (selection: PlaylistSelection) => Entry[];
} = dual(2, <Entry extends PlaylistEntry>(selection: PlaylistSelection, playlist: PlaylistEntries<Entry>): Entry[] => {
  if (selection._tag === "Manual") {
    const ids = HashSet.fromIterable(selection.ids);
    return Arr.filter(playlist.entries, (entry) => HashSet.has(ids, entry.id));
  }
  const range = rangeBounds(selection, playlist.entryCount);
  const end = range.end ?? playlist.entryCount;
  return Arr.filter(playlist.entries, (entry) => entry.index >= range.start && entry.index <= end);
});

/**
 * Check or uncheck one entry. A range first becomes the entries it selects now.
 *
 * **Example** (Unchecking the last entry leaves nothing)
 *
 * ```ts
 * import { togglePlaylistEntry, wholePlaylist } from "./PlaylistDownloadPresentation.model.js"
 * const playlist = { entryCount: 1, entries: [{ id: "e1", index: 1 }] }
 * togglePlaylistEntry(wholePlaylist, { playlist, entryId: "e1", checked: false }) // => { _tag: "Manual", ids: [] }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const togglePlaylistEntry: {
  (
    selection: PlaylistSelection,
    change: {
      readonly playlist: PlaylistEntries<PlaylistEntry>;
      readonly entryId: string;
      readonly checked: boolean;
    }
  ): PlaylistSelection;
  (change: {
    readonly playlist: PlaylistEntries<PlaylistEntry>;
    readonly entryId: string;
    readonly checked: boolean;
  }): (selection: PlaylistSelection) => PlaylistSelection;
} = dual(
  2,
  (
    selection: PlaylistSelection,
    {
      playlist,
      entryId,
      checked,
    }: { readonly playlist: PlaylistEntries<PlaylistEntry>; readonly entryId: string; readonly checked: boolean }
  ): PlaylistSelection => {
    const others = Arr.filter(
      Arr.map(selectedPlaylistEntries(selection, playlist), (entry) => entry.id),
      (id) => id !== entryId
    );
    return { _tag: "Manual", ids: checked ? [...others, entryId] : others };
  }
);

/**
 * Edit one end of the range. A manual selection is replaced by the new range.
 *
 * **Example** (Limit the end)
 *
 * ```ts
 * import { editPlaylistRange, wholePlaylist } from "./PlaylistDownloadPresentation.model.js"
 * editPlaylistRange(wholePlaylist, { bound: "end", value: "3" }) // => { _tag: "Range", start: "1", end: "3" }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const editPlaylistRange: {
  (
    selection: PlaylistSelection,
    edit: { readonly bound: typeof RangeBound.Type; readonly value: string }
  ): PlaylistSelection;
  (edit: {
    readonly bound: typeof RangeBound.Type;
    readonly value: string;
  }): (selection: PlaylistSelection) => PlaylistSelection;
} = dual(
  2,
  (
    selection: PlaylistSelection,
    { bound, value }: { readonly bound: typeof RangeBound.Type; readonly value: string }
  ): PlaylistSelection => {
    const range = selection._tag === "Range" ? selection : { start: "1", end: "" };
    return bound === "start"
      ? { _tag: "Range", start: value, end: range.end }
      : { _tag: "Range", start: range.start, end: value };
  }
);

/**
 * Describe the selected entries for the download request, or none when nothing is selected.
 *
 * **Example** (An empty selection is never sent)
 *
 * ```ts
 * import { emptyPlaylistSelection, playlistSelectionRequest } from "./PlaylistDownloadPresentation.model.js"
 * import * as Option from "effect/Option"
 * const playlist = { entryCount: 1, entries: [{ id: "e1", index: 1 }] }
 * Option.isNone(playlistSelectionRequest(emptyPlaylistSelection, playlist)) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistSelectionRequest: {
  (
    selection: PlaylistSelection,
    playlist: PlaylistEntries<PlaylistEntry>
  ): Option.Option<{ startIndex: number; endIndex: number | undefined; entryIds: string[] | undefined }>;
  (
    playlist: PlaylistEntries<PlaylistEntry>
  ): (
    selection: PlaylistSelection
  ) => Option.Option<{ startIndex: number; endIndex: number | undefined; entryIds: string[] | undefined }>;
} = dual(2, (selection: PlaylistSelection, playlist: PlaylistEntries<PlaylistEntry>) => {
  const entries = Arr.sort(
    selectedPlaylistEntries(selection, playlist),
    Order.mapInput(Num.Order, (entry: PlaylistEntry) => entry.index)
  );
  if (!Arr.isReadonlyArrayNonEmpty(entries)) return Option.none();
  if (selection._tag === "Range") {
    const range = rangeBounds(selection, playlist.entryCount);
    return Option.some({ startIndex: range.start, endIndex: range.end, entryIds: undefined });
  }
  return Option.some({
    startIndex: Arr.headNonEmpty(entries).index,
    endIndex: Arr.lastNonEmpty(entries).index,
    entryIds: Arr.map(entries, (entry) => entry.id),
  });
});
