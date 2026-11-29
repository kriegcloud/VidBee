/**
 * Default for the shared download-record menu on desktop rows.
 *
 * **Example** (Playlist overflow hides add)
 *
 * ```ts
 * import { defaultShowAddToPlaylist } from "./DownloadRecordMenu.model.js"
 * defaultShowAddToPlaylist(undefined) // => true
 * defaultShowAddToPlaylist(false) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const defaultShowAddToPlaylist = (value: boolean | undefined): boolean => value ?? true;
