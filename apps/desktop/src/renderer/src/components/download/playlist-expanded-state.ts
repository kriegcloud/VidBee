import { useCallback, useRef, useState } from 'react'
import { logger } from '../../lib/logger'
import {
  nextPlaylistExpanded,
  playlistExpandedStorageKey,
  playlistExpandedStoredValue,
  readPlaylistExpandedFlag,
  resolvePlaylistExpanded
} from './PlaylistExpanded.model'

/**
 * Read the saved expanded flag. Missing or unreadable storage stays collapsed.
 */
export const loadPlaylistExpanded = (groupId: string): boolean => {
  try {
    return readPlaylistExpandedFlag(localStorage.getItem(playlistExpandedStorageKey(groupId)))
  } catch (error) {
    logger.error('Failed to load playlist expanded state:', error)
    return false
  }
}

/**
 * Persist one playlist group's expanded flag.
 */
export const savePlaylistExpanded = (groupId: string, isExpanded: boolean): void => {
  try {
    localStorage.setItem(
      playlistExpandedStorageKey(groupId),
      playlistExpandedStoredValue(isExpanded)
    )
  } catch (error) {
    logger.error('Failed to save playlist expanded state:', error)
  }
}

/**
 * Remember playlist expansion for the history list. Reads localStorage once per group.
 */
export const usePlaylistExpanded = (): {
  expand: (groupId: string) => void
  isExpanded: (groupId: string) => boolean
  toggle: (groupId: string) => void
} => {
  const cacheRef = useRef(new Map<string, boolean>())
  const [overrides, setOverrides] = useState(new Map<string, boolean>())

  const isExpanded = useCallback(
    (groupId: string): boolean => {
      const resolved = resolvePlaylistExpanded({
        override: overrides.get(groupId),
        cached: cacheRef.current.get(groupId),
        readStored: () => loadPlaylistExpanded(groupId)
      })
      if (resolved.store !== undefined) {
        cacheRef.current.set(groupId, resolved.store)
      }
      return resolved.value
    },
    [overrides]
  )

  const expand = useCallback(
    (groupId: string): void => {
      const next = nextPlaylistExpanded({ current: isExpanded(groupId), action: 'expand' })
      if (!next.changed) {
        return
      }
      cacheRef.current.set(groupId, next.value)
      savePlaylistExpanded(groupId, next.value)
      setOverrides((previous) => new Map(previous).set(groupId, next.value))
    },
    [isExpanded]
  )

  const toggle = useCallback(
    (groupId: string): void => {
      const next = nextPlaylistExpanded({ current: isExpanded(groupId), action: 'toggle' })
      cacheRef.current.set(groupId, next.value)
      savePlaylistExpanded(groupId, next.value)
      setOverrides((previous) => new Map(previous).set(groupId, next.value))
    },
    [isExpanded]
  )

  return { expand, isExpanded, toggle }
}
