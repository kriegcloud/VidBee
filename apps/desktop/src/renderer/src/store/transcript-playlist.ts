import { loadPlaybackPositions } from "@renderer/lib/TranscriptPlaybackPosition.model.js";
import {
  appendPlaybackPlaylistItem,
  loadPlaybackPlaylist,
  promotePlaybackPlaylistItem,
  reorderPlaybackPlaylist,
  savePlaybackPlaylist,
} from "@renderer/lib/TranscriptPlaylist.model.js";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Record from "effect/Record";
import * as S from "effect/Schema";
import { atom } from "jotai";

// In-process metadata permits all JavaScript numbers, including NaN and infinities.
// These schemas model types only; callers are neither decoded nor cloned.
const PlaybackNumber = S.declare((value: unknown): value is number => typeof value === "number");

const PlaylistPlaybackProgressSchema = S.Struct({
  currentTime: PlaybackNumber,
  duration: PlaybackNumber,
});

const PlaylistProgressUpdate = S.Struct({
  downloadId: S.String,
  currentTime: PlaybackNumber,
  duration: PlaybackNumber,
});

const PlaylistProgressResult = S.Struct({
  changed: S.Boolean,
  map: S.Record(S.String, PlaylistPlaybackProgressSchema.pipe(S.mutableKey)),
});

/**
 * Last published clock sample for one playlist item.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaylistPlaybackProgress = typeof PlaylistPlaybackProgressSchema.Type;

/**
 * Keep one stored second so tiny clock ticks do not allocate a new progress map.
 *
 * **Example** (Floor seconds)
 *
 * ```ts
 * import { playlistProgressSeconds } from "./transcript-playlist.js"
 * playlistProgressSeconds(1.9) // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistProgressSeconds = (seconds: number): number => {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.floor(seconds);
};

/**
 * Publish the latest clock for one playlist item without rerendering unrelated state.
 *
 * **Example** (Skip identical floors)
 *
 * ```ts
 * import { nextPlaylistPlaybackProgress } from "./transcript-playlist.js"
 * const same = nextPlaylistPlaybackProgress({}, { downloadId: "a", currentTime: 1.2, duration: 10 })
 * same.changed // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const nextPlaylistPlaybackProgress: {
  (
    update: typeof PlaylistProgressUpdate.Type
  ): (current: Readonly<Record<string, PlaylistPlaybackProgress>>) => typeof PlaylistProgressResult.Type;
  (
    current: Readonly<Record<string, PlaylistPlaybackProgress>>,
    update: typeof PlaylistProgressUpdate.Type
  ): typeof PlaylistProgressResult.Type;
} = dual(
  2,
  (
    current: Readonly<Record<string, PlaylistPlaybackProgress>>,
    update: typeof PlaylistProgressUpdate.Type
  ): typeof PlaylistProgressResult.Type => {
    if (update.downloadId.length === 0) {
      return { changed: false, map: { ...current } };
    }
    const currentTime = playlistProgressSeconds(update.currentTime);
    const duration = playlistProgressSeconds(update.duration);
    const previous = current[update.downloadId];
    if (
      previous !== undefined &&
      playlistProgressSeconds(previous.currentTime) === currentTime &&
      playlistProgressSeconds(previous.duration) === duration
    ) {
      return { changed: false, map: { ...current } };
    }
    return {
      changed: true,
      map: { ...current, [update.downloadId]: { currentTime, duration } },
    };
  }
);

/**
 * Remove completed playlist ids and return the next queue head.
 *
 * **Example** (Drop finished id)
 *
 * ```ts
 * import { finishPlaybackPlaylistIds } from "./transcript-playlist.js"
 * finishPlaybackPlaylistIds(["a", "b"], "a").ids // => ["b"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const finishPlaybackPlaylistIds: {
  (
    downloadId: string
  ): (ids: readonly string[]) => {
    readonly ids: ReadonlyArray<string>;
    readonly next: string | null;
    readonly changed: boolean;
  };
  (
    ids: readonly string[],
    downloadId: string
  ): { readonly ids: ReadonlyArray<string>; readonly next: string | null; readonly changed: boolean };
} = dual(2, (ids: readonly string[], downloadId: string) => {
  const next = A.filter(ids, (id) => id !== downloadId);
  return { ids: next, next: next[0] ?? null, changed: next.length !== ids.length };
});

/**
 * Reorder playlist ids and return the new head.
 *
 * **Example** (Promote head)
 *
 * ```ts
 * import { reorderPlaybackPlaylistHead } from "./transcript-playlist.js"
 * reorderPlaybackPlaylistHead(["b", "a"], "a", "b").ids[0] // => "a"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const reorderPlaybackPlaylistHead: {
  (
    activeId: string,
    overId: string
  ): (ids: readonly string[]) => {
    readonly ids: ReadonlyArray<string>;
    readonly next: string | null;
    readonly changed: boolean;
  };
  (
    ids: readonly string[],
    activeId: string,
    overId: string
  ): { readonly ids: ReadonlyArray<string>; readonly next: string | null; readonly changed: boolean };
} = dual(3, (ids: readonly string[], activeId: string, overId: string) => {
  const next = reorderPlaybackPlaylist(ids, activeId, overId);
  let changed = next.length !== ids.length;
  if (changed !== true) {
    for (let index = 0; index < next.length; index += 1) {
      if (next[index] !== ids[index]) {
        changed = true;
        break;
      }
    }
  }
  return { ids: next, next: next[0] ?? null, changed };
});

const loadPlaylistProgress = (): Record<string, PlaylistPlaybackProgress> => {
  const result: Record<string, PlaylistPlaybackProgress> = {};
  for (const [downloadId, entry] of Record.toEntries(loadPlaybackPositions())) {
    result[downloadId] = {
      currentTime: entry.seconds,
      duration: entry.duration ?? 0,
    };
  }
  return result;
};

/**
 * Ordered download ids in the playback playlist.
 *
 * **Example** (Persisted queue)
 *
 * ```ts
 * import { playbackPlaylistAtom } from "./transcript-playlist.js"
 * // playbackPlaylistAtom reads local storage on init
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackPlaylistAtom = atom<string[]>([...loadPlaybackPlaylist()]);

/**
 * Resume progress keyed by download id.
 *
 * **Example** (Resume map)
 *
 * ```ts
 * import { playlistPlaybackProgressAtom } from "./transcript-playlist.js"
 * // playlistPlaybackProgressAtom seeds from saved positions
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playlistPlaybackProgressAtom = atom<Record<string, PlaylistPlaybackProgress>>(loadPlaylistProgress());

/**
 * Add one download to the end of the playlist without creating duplicates.
 *
 * **Example** (Append once)
 *
 * ```ts
 * import { addPlaybackPlaylistItemAtom } from "./transcript-playlist.js"
 * // jotai set(addPlaybackPlaylistItemAtom, "download-id")
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const addPlaybackPlaylistItemAtom = atom(null, (get, set, downloadId: string) => {
  const current = get(playbackPlaylistAtom);
  const next = appendPlaybackPlaylistItem(current, downloadId);
  if (next.length === current.length) {
    return;
  }
  set(playbackPlaylistAtom, [...next]);
  savePlaybackPlaylist(next);
});

/**
 * Append many downloads once, skipping duplicates, and return how many were new.
 *
 * **Example** (Bulk append)
 *
 * ```ts
 * import { addPlaybackPlaylistItemsAtom } from "./transcript-playlist.js"
 * // jotai set(addPlaybackPlaylistItemsAtom, ["a", "b"])
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const addPlaybackPlaylistItemsAtom = atom(null, (get, set, downloadIds: string[]): number => {
  let next = get(playbackPlaylistAtom);
  let added = 0;
  for (const downloadId of downloadIds) {
    const after = appendPlaybackPlaylistItem(next, downloadId);
    if (after.length !== next.length) {
      added += 1;
      next = [...after];
    }
  }
  if (added === 0) {
    return 0;
  }
  set(playbackPlaylistAtom, [...next]);
  savePlaybackPlaylist(next);
  return added;
});

/**
 * Add the active item if needed and keep it at the front of the queue.
 *
 * **Example** (Promote playing item)
 *
 * ```ts
 * import { activatePlaybackPlaylistItemAtom } from "./transcript-playlist.js"
 * // jotai set(activatePlaybackPlaylistItemAtom, "download-id")
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const activatePlaybackPlaylistItemAtom = atom(null, (get, set, downloadId: string) => {
  const current = get(playbackPlaylistAtom);
  const next = promotePlaybackPlaylistItem(current, downloadId);
  if (A.every(next, (id, index) => id === current[index])) {
    return;
  }
  set(playbackPlaylistAtom, [...next]);
  savePlaybackPlaylist(next);
});

/**
 * Remove downloads in one update and persist the remaining playlist order.
 *
 * **Example** (Remove many)
 *
 * ```ts
 * import { removePlaybackPlaylistItemsAtom } from "./transcript-playlist.js"
 * // jotai set(removePlaybackPlaylistItemsAtom, ["a", "b"])
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const removePlaybackPlaylistItemsAtom = atom(null, (get, set, downloadIds: string[]) => {
  const current = get(playbackPlaylistAtom);
  const removedIds = HashSet.fromIterable(downloadIds);
  const next = A.filter(current, (id) => !HashSet.has(removedIds, id));
  if (next.length === current.length) {
    return current[0] ?? null;
  }
  set(playbackPlaylistAtom, next);
  savePlaybackPlaylist(next);
  return next[0] ?? null;
});

/**
 * Remove one download and return the next item at the front of the playlist.
 *
 * **Example** (Remove one)
 *
 * ```ts
 * import { removePlaybackPlaylistItemAtom } from "./transcript-playlist.js"
 * // jotai set(removePlaybackPlaylistItemAtom, "download-id")
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const removePlaybackPlaylistItemAtom = atom(null, (_get, set, downloadId: string) =>
  set(removePlaybackPlaylistItemsAtom, [downloadId])
);

/**
 * Remove a completed item and return the next queued id.
 *
 * **Example** (Finish track)
 *
 * ```ts
 * import { finishPlaybackPlaylistItemAtom } from "./transcript-playlist.js"
 * // jotai set(finishPlaybackPlaylistItemAtom, "download-id")
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const finishPlaybackPlaylistItemAtom = atom(null, (get, set, downloadId: string): string | null => {
  const current = get(playbackPlaylistAtom);
  const result = finishPlaybackPlaylistIds(current, downloadId);
  if (result.changed) {
    set(playbackPlaylistAtom, [...result.ids]);
    savePlaybackPlaylist(result.ids);
  }
  return result.next;
});

/**
 * Move one item onto another item's ordered position and return the new first item.
 *
 * **Example** (Reorder drag)
 *
 * ```ts
 * import { reorderPlaybackPlaylistAtom } from "./transcript-playlist.js"
 * // jotai set(reorderPlaybackPlaylistAtom, { activeId: "a", overId: "b" })
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const reorderPlaybackPlaylistAtom = atom(
  null,
  (get, set, update: { activeId: string; overId: string }): string | null => {
    const current = get(playbackPlaylistAtom);
    const result = reorderPlaybackPlaylistHead(current, update.activeId, update.overId);
    if (!result.changed) {
      return current[0] ?? null;
    }
    set(playbackPlaylistAtom, [...result.ids]);
    savePlaybackPlaylist(result.ids);
    return result.next;
  }
);

/**
 * Publish the latest clock for one playlist item without rerendering unrelated state.
 *
 * **Example** (Clock tick)
 *
 * ```ts
 * import { updatePlaylistPlaybackProgressAtom } from "./transcript-playlist.js"
 * // jotai set(updatePlaylistPlaybackProgressAtom, { downloadId: "a", currentTime: 1, duration: 10 })
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const updatePlaylistPlaybackProgressAtom = atom(
  null,
  (get, set, update: { currentTime: number; downloadId: string; duration: number }) => {
    const current = get(playlistPlaybackProgressAtom);
    const result = nextPlaylistPlaybackProgress(current, update);
    if (!result.changed) {
      return;
    }
    set(playlistPlaybackProgressAtom, result.map);
  }
);
