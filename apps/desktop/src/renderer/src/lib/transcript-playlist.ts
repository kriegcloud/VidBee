import type { PlaylistSkipDirection } from './TranscriptPlaylist.model.js'
import * as Model from './TranscriptPlaylist.model.js'

export type { PlaylistSkipDirection }

export const appendPlaybackPlaylistItem = Model.appendPlaybackPlaylistItem
export const loadPlaybackPlaylist = (): readonly string[] => Model.loadPlaybackPlaylist()
export const MAX_PLAYBACK_PLAYLIST_ITEMS = Model.MAX_PLAYBACK_PLAYLIST_ITEMS
export const PLAYBACK_PLAYLIST_STORAGE_KEY = Model.PLAYBACK_PLAYLIST_STORAGE_KEY
export const parsePlaybackPlaylist = Model.parsePlaybackPlaylist
export const promotePlaybackPlaylistItem = Model.promotePlaybackPlaylistItem
export const reorderPlaybackPlaylist = Model.reorderPlaybackPlaylist
export const resolvePlayablePlaylistSkip = Model.resolvePlayablePlaylistSkip
export const resolvePlaylistSkip = Model.resolvePlaylistSkip
export const savePlaybackPlaylist = Model.savePlaybackPlaylist
export const TRANSCRIPT_PLAYLIST_DRAG_TYPE = Model.TRANSCRIPT_PLAYLIST_DRAG_TYPE
