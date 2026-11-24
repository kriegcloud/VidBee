import { hasDownloadableFormats } from '@vidbee/ui/lib/download-metadata'
import i18n from 'i18next'
import { atom } from 'jotai'
import type { VideoInfo } from '../../../shared/types'
import { ipcServices } from '../lib/ipc'
import { metadataIfBridged, metadataRevisionAtom } from './download-ledger-bridge'
import { createVideoInfoRequestCoordinator } from './video-request-coordinator'

const localVideoAtom = atom<VideoInfo | null>(null)
const localSourceUrlAtom = atom<string | null>(null)
const localLoadingAtom = atom<boolean>(false)
const localErrorAtom = atom<string | null>(null)
const localCommandAtom = atom<string | null>(null)

const videoOf = (value: unknown): VideoInfo | null => {
  if (value == null || typeof value !== 'object') {
    return null
  }
  return value as VideoInfo
}

// Current video info being prepared for download
export const currentVideoInfoAtom = atom(
  (get) => {
    const session = metadataIfBridged()
    if (session) {
      get(metadataRevisionAtom)
      return videoOf(session.snapshot().video)
    }
    return get(localVideoAtom)
  },
  (_get, set, next: VideoInfo | null) => {
    if (metadataIfBridged()) {
      return
    }
    set(localVideoAtom, next)
  }
)

// Original URL used to fetch the current video info (#379)
export const currentVideoInfoSourceUrlAtom = atom(
  (get) => {
    const session = metadataIfBridged()
    if (session) {
      get(metadataRevisionAtom)
      return session.snapshot().sourceUrl
    }
    return get(localSourceUrlAtom)
  },
  (_get, set, next: string | null) => {
    if (metadataIfBridged()) {
      return
    }
    set(localSourceUrlAtom, next)
  }
)

// Loading state for video info
export const videoInfoLoadingAtom = atom(
  (get) => {
    const session = metadataIfBridged()
    if (session) {
      get(metadataRevisionAtom)
      return session.snapshot().loading
    }
    return get(localLoadingAtom)
  },
  (_get, set, next: boolean) => {
    if (metadataIfBridged()) {
      return
    }
    set(localLoadingAtom, next)
  }
)

// Error state for video info
export const videoInfoErrorAtom = atom(
  (get) => {
    const session = metadataIfBridged()
    if (session) {
      get(metadataRevisionAtom)
      return session.snapshot().error
    }
    return get(localErrorAtom)
  },
  (_get, set, next: string | null) => {
    if (metadataIfBridged()) {
      return
    }
    set(localErrorAtom, next)
  }
)

// Last yt-dlp command used for video info
export const videoInfoCommandAtom = atom(
  (get) => {
    const session = metadataIfBridged()
    if (session) {
      get(metadataRevisionAtom)
      const command = session.snapshot().command
      return command === undefined ? undefined : command
    }
    return get(localCommandAtom)
  },
  (_get, set, next: string | null | undefined) => {
    if (metadataIfBridged()) {
      return
    }
    set(localCommandAtom, next ?? null)
  }
)
const videoInfoRequestCoordinator = createVideoInfoRequestCoordinator()

// Fetch video info
const publishMetadata = (
  set: (atom: typeof metadataRevisionAtom, value: number) => void,
  get: (atom: typeof metadataRevisionAtom) => number
) => {
  set(metadataRevisionAtom, get(metadataRevisionAtom) + 1)
}

export const fetchVideoInfoAtom = atom(null, async (get, set, url: string) => {
  const session = metadataIfBridged()
  const requestId = session ? session.beginRequest() : videoInfoRequestCoordinator.beginRequest()
  if (session) {
    session.beginLoading()
    publishMetadata(set, get)
  } else {
    set(videoInfoLoadingAtom, true)
    set(videoInfoErrorAtom, null)
    set(videoInfoCommandAtom, null)
    set(currentVideoInfoAtom, null)
    set(currentVideoInfoSourceUrlAtom, null)
  }

  try {
    const result = await ipcServices.download.getVideoInfoWithCommand(url)
    if (session) {
      session.publish(requestId, result, url, i18n.t('errors.fetchInfoFailed'))
      return
    }
    if (!videoInfoRequestCoordinator.isCurrentRequest(requestId)) {
      return
    }
    set(videoInfoCommandAtom, result.ytDlpCommand)
    if (result.info && hasDownloadableFormats(result.info.formats)) {
      set(currentVideoInfoAtom, result.info)
      set(currentVideoInfoSourceUrlAtom, url)
      return
    }
    set(videoInfoErrorAtom, result.error || i18n.t('errors.fetchInfoFailed'))
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Failed to fetch video info'
    if (session) {
      session.fail(requestId, errorMessage)
      return
    }
    if (!videoInfoRequestCoordinator.isCurrentRequest(requestId)) {
      return
    }
    set(videoInfoErrorAtom, errorMessage)
  } finally {
    if (session) {
      session.finish(requestId)
      publishMetadata(set, get)
    } else if (videoInfoRequestCoordinator.isCurrentRequest(requestId)) {
      set(videoInfoLoadingAtom, false)
    }
  }
})

// Clear video info
export const clearVideoInfoAtom = atom(null, (get, set) => {
  const session = metadataIfBridged()
  if (session) {
    session.clear()
    publishMetadata(set, get)
    return
  }
  videoInfoRequestCoordinator.invalidate()
  set(currentVideoInfoAtom, null)
  set(currentVideoInfoSourceUrlAtom, null)
  set(videoInfoLoadingAtom, false)
  set(videoInfoErrorAtom, null)
  set(videoInfoCommandAtom, null)
})
