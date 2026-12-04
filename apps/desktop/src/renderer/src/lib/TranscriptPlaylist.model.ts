import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as MutableHashSet from "effect/MutableHashSet";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";

/**
 * Storage key for the transcript playback playlist.
 *
 * **Example** (Stable key)
 *
 * ```ts
 * import { PLAYBACK_PLAYLIST_STORAGE_KEY } from "./TranscriptPlaylist.model.js"
 * PLAYBACK_PLAYLIST_STORAGE_KEY // => "vidbee.transcript.playback-playlist"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_PLAYLIST_STORAGE_KEY = "vidbee.transcript.playlist";

/**
 * MIME type carried on transcript playlist drag payloads.
 *
 * **Example** (Stable drag type)
 *
 * ```ts
 * import { TRANSCRIPT_PLAYLIST_DRAG_TYPE } from "./TranscriptPlaylist.model.js"
 * TRANSCRIPT_PLAYLIST_DRAG_TYPE // => "application/x-vidbee-playlist-item"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const TRANSCRIPT_PLAYLIST_DRAG_TYPE = "application/x-vidbee-playlist-item";

/**
 * Upper bound on ids persisted in the playback playlist.
 *
 * **Example** (Capacity cap)
 *
 * ```ts
 * import { MAX_PLAYBACK_PLAYLIST_ITEMS } from "./TranscriptPlaylist.model.js"
 * MAX_PLAYBACK_PLAYLIST_ITEMS // => 100
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const MAX_PLAYBACK_PLAYLIST_ITEMS = 100;

/**
 * Direction for playlist skip controls.
 *
 * **Example** (Accept next)
 *
 * ```ts
 * import { PlaylistSkipDirection } from "./TranscriptPlaylist.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * Result.isSuccess(S.decodeResult(PlaylistSkipDirection)("next")) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PlaylistSkipDirection = LiteralKit(["next", "previous"]);

/**
 * Encoded playlist skip direction accepted by persistence and controls.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaylistSkipDirection = typeof PlaylistSkipDirection.Encoded;

const PlaybackPlaylistIds = S.Array(S.String);

// Persistence accepts mixed rows; semantic output remains string ids.
const PlaybackPlaylistReadEnvelope = S.Array(S.Unknown);
const playbackPlaylistJson = PlaybackPlaylistReadEnvelope.pipe(S.toCodecJson, S.fromJsonString);

/**
 * Parse a persisted playlist and discard invalid or duplicate ids.
 *
 * **Example** (Skip duplicates)
 *
 * ```ts
 * import { parsePlaybackPlaylist } from "./TranscriptPlaylist.model.js"
 * parsePlaybackPlaylist('["a","a","b"]') // => ["a","b"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parsePlaybackPlaylist = (raw: string | null): ReadonlyArray<string> => {
  if (raw === null || raw.length === 0) {
    return [];
  }
  const decoded = S.decodeOption(playbackPlaylistJson)(raw);
  if (O.isNone(decoded) || !A.isArray(decoded.value)) {
    return [];
  }
  const ids: Array<(typeof PlaybackPlaylistIds.Type)[number]> = [];
  const seen = MutableHashSet.empty<string>();
  for (const value of decoded.value) {
    if (typeof value !== "string") {
      continue;
    }
    const id = Str.trim(value);
    if (id.length === 0 || MutableHashSet.has(seen, id)) {
      continue;
    }
    ids.push(id);
    MutableHashSet.add(seen, id);
    if (ids.length >= MAX_PLAYBACK_PLAYLIST_ITEMS) {
      break;
    }
  }
  return ids;
};

/**
 * Load the persisted playback playlist order.
 *
 * **Example** (Missing storage)
 *
 * ```ts
 * import { loadPlaybackPlaylist } from "./TranscriptPlaylist.model.js"
 * loadPlaybackPlaylist() // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function loadPlaybackPlaylist(): ReadonlyArray<string> {
  try {
    if (typeof localStorage === "undefined") {
      return [];
    }
    return parsePlaybackPlaylist(localStorage.getItem(PLAYBACK_PLAYLIST_STORAGE_KEY));
  } catch {
    return [];
  }
}

/**
 * Persist the playback playlist order.
 *
 * **Example** (Empty list)
 *
 * ```ts
 * import { savePlaybackPlaylist } from "./TranscriptPlaylist.model.js"
 * savePlaybackPlaylist([]) // => void
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function savePlaybackPlaylist(ids: readonly string[]): void {
  try {
    if (typeof localStorage === "undefined") {
      return;
    }
    const encoded = S.encodeOption(playbackPlaylistJson)([...ids]);
    if (O.isSome(encoded)) {
      localStorage.setItem(PLAYBACK_PLAYLIST_STORAGE_KEY, encoded.value);
    }
  } catch {
    return;
  }
}

/**
 * Append an item once while keeping the persisted list bounded.
 *
 * **Example** (No duplicate append)
 *
 * ```ts
 * import { appendPlaybackPlaylistItem } from "./TranscriptPlaylist.model.js"
 * appendPlaybackPlaylistItem(["a"], "a") // => ["a"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const appendPlaybackPlaylistItem: {
  (downloadId: string): (ids: readonly string[]) => ReadonlyArray<string>;
  (ids: readonly string[], downloadId: string): ReadonlyArray<string>;
} = dual(2, (ids: readonly string[], downloadId: string): ReadonlyArray<string> => {
  if (downloadId.length === 0 || ids.includes(downloadId)) {
    return [...ids];
  }
  return [...ids, downloadId].slice(-MAX_PLAYBACK_PLAYLIST_ITEMS);
});

/**
 * Put the active item first while preserving the order of every other item.
 *
 * **Example** (Promote front)
 *
 * ```ts
 * import { promotePlaybackPlaylistItem } from "./TranscriptPlaylist.model.js"
 * promotePlaybackPlaylistItem(["b", "a"], "a") // => ["a","b"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const promotePlaybackPlaylistItem: {
  (downloadId: string): (ids: readonly string[]) => ReadonlyArray<string>;
  (ids: readonly string[], downloadId: string): ReadonlyArray<string>;
} = dual(2, (ids: readonly string[], downloadId: string): ReadonlyArray<string> => {
  if (downloadId.length === 0) {
    return [...ids];
  }
  return [downloadId, ...A.filter(ids, (id) => id !== downloadId)].slice(0, MAX_PLAYBACK_PLAYLIST_ITEMS);
});

/**
 * Move one playlist item to the position currently occupied by another item.
 *
 * **Example** (No-op on missing id)
 *
 * ```ts
 * import { reorderPlaybackPlaylist } from "./TranscriptPlaylist.model.js"
 * reorderPlaybackPlaylist(["a"], "missing", "a") // => ["a"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const reorderPlaybackPlaylist: {
  (activeId: string, overId: string): (ids: readonly string[]) => ReadonlyArray<string>;
  (ids: readonly string[], activeId: string, overId: string): ReadonlyArray<string>;
} = dual(3, (ids: readonly string[], activeId: string, overId: string): ReadonlyArray<string> => {
  const fromIndex = ids.indexOf(activeId);
  const toIndex = ids.indexOf(overId);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
    return [...ids];
  }
  const next = [...ids];
  const moved = next[fromIndex];
  if (moved === undefined) {
    return next;
  }
  next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
});

/**
 * Resolve the next or previous playlist id, wrapping when more than one item exists.
 *
 * **Example** (Wrap next)
 *
 * ```ts
 * import { resolvePlaylistSkip } from "./TranscriptPlaylist.model.js"
 * resolvePlaylistSkip(["a", "b"], "b", "next") // => "a"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolvePlaylistSkip: {
  (currentId: string | null, direction: PlaylistSkipDirection): (ids: readonly string[]) => string | null;
  (ids: readonly string[], currentId: string | null, direction: PlaylistSkipDirection): string | null;
} = dual(3, (ids: readonly string[], currentId: string | null, direction: PlaylistSkipDirection): string | null => {
  if (ids.length === 0) {
    return null;
  }
  if (currentId === null || currentId.length === 0) {
    return ids[0] ?? null;
  }
  const index = ids.indexOf(currentId);
  if (index < 0) {
    return ids[0] ?? null;
  }
  if (ids.length === 1) {
    return null;
  }
  const nextIndex = direction === "next" ? (index + 1) % ids.length : (index - 1 + ids.length) % ids.length;
  return ids[nextIndex] ?? null;
});

/**
 * Walk to the next playable neighbor, skipping items the caller cannot start.
 *
 * **Example** (Skip blocked item)
 *
 * ```ts
 * import { resolvePlayablePlaylistSkip } from "./TranscriptPlaylist.model.js"
 * resolvePlayablePlaylistSkip(["a","b"], "a", "next", (id) => id !== "b") // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolvePlayablePlaylistSkip: {
  (
    currentId: string | null,
    direction: PlaylistSkipDirection,
    isPlayable: (downloadId: string) => boolean
  ): (ids: readonly string[]) => string | null;
  (
    ids: readonly string[],
    currentId: string | null,
    direction: PlaylistSkipDirection,
    isPlayable: (downloadId: string) => boolean
  ): string | null;
} = dual(
  4,
  (
    ids: readonly string[],
    currentId: string | null,
    direction: PlaylistSkipDirection,
    isPlayable: (downloadId: string) => boolean
  ): string | null => {
    const visited = MutableHashSet.empty<string>();
    let cursor = currentId;
    while (MutableHashSet.size(visited) <= ids.length) {
      const nextId = resolvePlaylistSkip(ids, cursor, direction);
      if (nextId === null || MutableHashSet.has(visited, nextId)) {
        return null;
      }
      MutableHashSet.add(visited, nextId);
      if (isPlayable(nextId)) {
        return nextId;
      }
      cursor = nextId;
    }
    return null;
  }
);

/**
 * HashSet serialization used only in parity tests.
 *
 * **Example** (Stable set size)
 *
 * ```ts
 * import { playlistIdSet } from "./TranscriptPlaylist.model.js"
 * import * as HashSet from "effect/HashSet"
 * HashSet.size(playlistIdSet(["a","a","b"])) // => 2
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistIdSet = (ids: readonly string[]): HashSet.HashSet<string> => {
  let set = HashSet.empty<string>();
  for (const id of ids) {
    set = HashSet.add(set, id);
  }
  return set;
};
