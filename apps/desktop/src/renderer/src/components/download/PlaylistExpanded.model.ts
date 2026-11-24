import { LiteralKit } from "@vidbee/schema/LiteralKit";

/**
 * Names the playlist expansion actions the history list stores.
 *
 * **Example** (Accept expand)
 *
 * ```ts
 * import { PlaylistExpandedAction } from "./PlaylistExpanded.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(PlaylistExpandedAction)("expand");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PlaylistExpandedAction = LiteralKit(["expand", "toggle"]);

/**
 * Storage key for one playlist group's expanded flag.
 *
 * **Example** (Prefix the group id)
 *
 * ```ts
 * import { playlistExpandedStorageKey } from "./PlaylistExpanded.model.js"
 * playlistExpandedStorageKey("group-1") // => "playlist_expanded_group-1"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistExpandedStorageKey = (groupId: string): string => `playlist_expanded_${groupId}`;

/**
 * Read the saved expanded flag. Only the exact string `true` is expanded.
 *
 * **Example** (Anything else stays collapsed)
 *
 * ```ts
 * import { readPlaylistExpandedFlag } from "./PlaylistExpanded.model.js"
 * readPlaylistExpandedFlag("true") // => true
 * readPlaylistExpandedFlag("false") // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readPlaylistExpandedFlag = (stored: string | null): boolean => stored === "true";

/**
 * Persist one playlist group's expanded flag as the string localStorage stores.
 *
 * **Example** (Write the expanded flag)
 *
 * ```ts
 * import { playlistExpandedStoredValue } from "./PlaylistExpanded.model.js"
 * playlistExpandedStoredValue(true) // => "true"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistExpandedStoredValue = (isExpanded: boolean): string => String(isExpanded);

/**
 * Resolve the expanded flag. Storage is read only when both the override and the cache miss.
 *
 * **Example** (An override wins without reading storage)
 *
 * ```ts
 * import { resolvePlaylistExpanded } from "./PlaylistExpanded.model.js"
 * let reads = 0;
 * const resolved = resolvePlaylistExpanded({
 *   override: true,
 *   cached: undefined,
 *   readStored: () => {
 *     reads += 1;
 *     return false;
 *   },
 * });
 * reads // => 0
 * resolved.value // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolvePlaylistExpanded = (input: {
  readonly override: boolean | undefined;
  readonly cached: boolean | undefined;
  readonly readStored: () => boolean;
}): { readonly value: boolean; readonly store: boolean | undefined } => {
  if (input.override !== undefined) return { value: input.override, store: undefined };
  if (input.cached !== undefined) return { value: input.cached, store: undefined };
  const stored = input.readStored();
  return { value: stored, store: stored };
};

/**
 * Next override for expand or toggle. Expand of an already expanded group does not write.
 *
 * **Example** (Expand is a no-op when the group is already open)
 *
 * ```ts
 * import { nextPlaylistExpanded } from "./PlaylistExpanded.model.js"
 * nextPlaylistExpanded({ current: true, action: "expand" }).changed // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const nextPlaylistExpanded = (input: {
  readonly current: boolean;
  readonly action: typeof PlaylistExpandedAction.Type;
}): { readonly changed: boolean; readonly value: boolean } => {
  if (input.action === "expand") {
    if (input.current) return { changed: false, value: true };
    return { changed: true, value: true };
  }
  return { changed: true, value: !input.current };
};
