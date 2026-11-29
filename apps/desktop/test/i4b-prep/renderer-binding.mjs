// Switch this subject at I4b. Keep fixtures and observations in the spec unchanged.
import { RemoteImage, RemoteImageProvider } from '@renderer/components/ui/remote-image'
import { useAppIconPlaybackMenu } from '@renderer/hooks/use-app-icon-playback-menu'
import { useDownloadEvents } from '@renderer/hooks/use-download-events'
import { useExtensionCookieConnection } from '@renderer/hooks/use-extension-cookie-connection'
import { useHistorySync } from '@renderer/hooks/use-history-sync'
import { ipcEvents } from '@renderer/lib/ipc'
import { downloadRecordsAtom } from '@renderer/store/downloads'
import {
  playbackClockAtom,
  playbackControlsAtom,
  playbackSessionAtom
} from '@renderer/store/transcript-playback'
import { transcriptMapAtom, upsertTranscriptAtom } from '@renderer/store/transcripts'
import { RemoteImage as SharedImage } from '@vidbee/ui/components/ui/remote-image'
import { useSetAtom } from 'jotai'
import { useEffect } from 'react'
import { ThumbnailCache } from '../../src/main/lib/thumbnail-cache'

const useTranscriptEvents = () => {
  const upsert = useSetAtom(upsertTranscriptAtom)
  useEffect(() => {
    const listener = ipcEvents.on('transcript:updated', (snapshot) => {
      if (snapshot?.downloadTaskId) {
        upsert(snapshot)
      }
    })
    return () => ipcEvents.removeListener('transcript:updated', listener)
  }, [upsert])
}

export const renderer = {
  ThumbnailCache,
  SharedImage,
  downloadRecordsAtom,
  playbackClockAtom,
  playbackControlsAtom,
  playbackSessionAtom,
  RemoteImage,
  RemoteImageProvider,
  useAppIconPlaybackMenu,
  useDownloadEvents,
  useExtensionCookieConnection,
  useHistorySync,
  useTranscriptEvents,
  transcriptMapAtom
}
