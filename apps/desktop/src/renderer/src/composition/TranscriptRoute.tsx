import { TranscriptPlaybackSlot } from '@renderer/components/transcript/TranscriptPlaybackSlot'
import { TranscriptPlaybackStandby } from '@renderer/components/transcript/TranscriptPlaybackStandby'
import { Button } from '@renderer/components/ui/button'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup
} from '@renderer/components/ui/resizable'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { TranscriptCaptionsPane } from '@renderer/composition/TranscriptCaptions'
import { useTranscriptConversation } from '@renderer/composition/TranscriptConversation'
import { transcriptWidgetPorts } from '@renderer/composition/TranscriptWidgets'
import { DesktopChromeContext, useTitleBar } from '@renderer/desktop-chrome'
import { useCachedThumbnail } from '@renderer/hooks/use-cached-thumbnail'
import { useDownloadRecord } from '@renderer/hooks/use-playback-source'
import i18n from '@renderer/i18n'
import { ipcServices } from '@renderer/lib/ipc'
import { queueFileCheck } from '@renderer/lib/media-requests'
import { plainTranslate } from '@renderer/lib/plain-translate'
import { buildTranscriptPlaybackInput } from '@renderer/lib/transcript-playback-source'
import { transcriptTabSearch } from '@renderer/lib/transcript-tab-search'
import {
  ensurePlaybackSessionAtom,
  playbackClockAtom,
  playbackControlsAtom,
  playbackPresentationAtom,
  playbackSessionAtom,
  releaseIdlePlaybackAtom,
  takePlaybackSessionAtom
} from '@renderer/store/transcript-playback'
import { seedPlaybackCuesAtom } from '@renderer/store/transcript-playback-cues'
import { upsertTranscriptAtom } from '@renderer/store/transcripts'
import {
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useRouter,
  useSearch
} from '@tanstack/react-router'
import { DragRegion, NoDrag } from '@vidbee/ui/components/ui/drag-region'
import {
  downloadPlatformDisplayLabel,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import { atom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { shareCardSourceByline } from '../../../compatibility/shared/types/share-card'
import {
  getCodecLabel,
  getFormatLabel,
  getQualityLabel
} from '../components/download/download-item-utils'
import { opensImageDetail } from '../lib/MediaKind.model'
import { partyLinkRequestAtom } from '../pages/parties/PartyLinkItem'
import { canLinkToParty } from '../pages/parties/PartyShortcuts.model'
import { TranscriptPage } from '../pages/Transcript'
import type { TranscriptInfoFields } from '../pages/TranscriptInfo.model'
import type { TranscriptRouteProps } from '../pages/TranscriptRoute.props'
import type { DownloadRecord } from '../store/downloads'
import {
  transcriptViewportPorts,
  useTranscriptActions,
  useTranscriptRefresh
} from './TranscriptViewport'

function useTranscriptRouteNavigation() {
  const { downloadId } = useParams({ from: '/downloads/$downloadId/transcript' })
  const { tab: routeTab, thread: routeThreadId } = useSearch({
    from: '/downloads/$downloadId/transcript'
  })
  const navigate = useNavigate({ from: '/downloads/$downloadId/transcript' })
  const router = useRouter()
  const fromParty = useLocation({
    select: ({ state }) => 'fromParty' in state && state.fromParty === true
  })
  const requestPartyLink = useSetAtom(partyLinkRequestAtom)
  const linkToParty = useCallback(
    () => requestPartyLink([downloadId]),
    [downloadId, requestPartyLink]
  )
  const goBack = useCallback(() => {
    if (fromParty && router.history.canGoBack()) {
      router.history.back()
      return
    }
    void navigate({ to: '/' })
  }, [fromParty, navigate, router])
  const selectTab = useCallback(
    (tab: string, threadId: string | null) => {
      void navigate({
        replace: true,
        resetScroll: false,
        state: true,
        search: transcriptTabSearch(tab, threadId),
        to: '/downloads/$downloadId/transcript'
      })
    },
    [navigate]
  )
  return {
    downloadId,
    fromParty,
    routeTab,
    routeThreadId,
    goBack,
    linkToParty,
    selectTab,
    openDownload: (id: string, conversation?: { promptId: string; threadId?: string }) => {
      void navigate({
        params: { downloadId: id },
        search: conversation
          ? transcriptTabSearch(conversation.promptId, conversation.threadId ?? null)
          : {},
        to: '/downloads/$downloadId/transcript'
      })
    }
  }
}

function useTranscriptDocumentWrites() {
  const chrome = useContext(DesktopChromeContext)
  const upsert = useSetAtom(upsertTranscriptAtom)
  return { upsert, useTitleBar, hasTitleBar: chrome != null }
}

const playbackDurationAtom = atom((get) => get(playbackClockAtom).duration)

const useTranscriptRoutePlayback: TranscriptRouteProps['usePlayback'] = (downloadId) => {
  const session = useAtomValue(playbackSessionAtom)
  const duration = useAtomValue(playbackDurationAtom)
  const store = useStore()
  const time = useMemo(
    () => ({
      read: () =>
        store.get(playbackSessionAtom)?.downloadId === downloadId
          ? Math.round(store.get(playbackClockAtom).currentTime * 1000)
          : 0,
      subscribe: (listener: () => void) => {
        const stopSession = store.sub(playbackSessionAtom, listener)
        const stopClock = store.sub(playbackClockAtom, listener)
        return () => {
          stopSession()
          stopClock()
        }
      }
    }),
    [downloadId, store]
  )
  const controls = useAtomValue(playbackControlsAtom)
  const ensureSession = useSetAtom(ensurePlaybackSessionAtom)
  const takeSession = useSetAtom(takePlaybackSessionAtom)
  const releaseIdle = useSetAtom(releaseIdlePlaybackAtom)
  const setPresentation = useSetAtom(playbackPresentationAtom)
  const seedCues = useSetAtom(seedPlaybackCuesAtom)
  return {
    session,
    duration,
    time,
    controls,
    ensureSession,
    takeSession,
    releaseIdle,
    setPresentation,
    seedCues
  }
}

/**
 * Map a download record onto Info tab fields that used to live in the details drawer.
 */
const downloadFieldsForInfo = (
  download: DownloadRecord | null,
  t: (key: string, options?: Record<string, unknown>) => string
): Partial<TranscriptInfoFields> => {
  if (!download) {
    return {}
  }
  const platform = resolveDownloadPlatform(download.url)
  const format = download.selectedFormat
  const quality = getQualityLabel(download)
  const playlistTitle = download.playlistTitle || download.playlistId
  const playlist = playlistTitle
    ? `${download.playlistTitle || t('playlist.untitled')}${
        download.playlistIndex !== undefined && download.playlistSize !== undefined
          ? ` ${t('playlist.positionLabel', {
              index: download.playlistIndex,
              total: download.playlistSize
            })}`
          : ''
      }`
    : null
  return {
    audioCodec: format?.acodec && format.acodec !== 'none' ? format.acodec : null,
    codec: getCodecLabel(download) ?? null,
    completedAt: download.completedAt ?? null,
    cookieSources: download.cookieSources ?? null,
    configuredCookieSources: download.configuredCookieSources,
    description: download.description ?? null,
    downloadPath: download.downloadPath ?? null,
    downloadedAt: download.createdAt ?? download.downloadedAt ?? null,
    format: getFormatLabel(download) ?? null,
    formatNote: format?.format_note ?? null,
    fps: format?.fps ? String(format.fps) : null,
    platformDomain: platform.domain,
    platformLabel: downloadPlatformDisplayLabel(platform, {
      local: t('download.localSource'),
      other: t('download.otherSource')
    }),
    playlist,
    protocol: format?.protocol ? format.protocol.toUpperCase() : null,
    quality: quality ?? null,
    startedAt: download.startedAt ?? null,
    subscription:
      download.origin === 'subscription'
        ? (download.subscriptionId ?? t('subscriptions.labels.unknown'))
        : null,
    tags: download.tags && download.tags.length > 0 ? download.tags.join(', ') : null,
    videoCodec: format?.vcodec && format.vcodec !== 'none' ? format.vcodec : null,
    views: download.viewCount == null ? null : download.viewCount.toLocaleString(i18n.language),
    width: format?.width && !quality ? `${format.width}px` : null
  }
}

const useTranscriptDownload: TranscriptRouteProps['useDownload'] = (downloadId) => {
  const download = useDownloadRecord(downloadId)

  return useMemo(
    () => ({
      byline: (t) =>
        download
          ? shareCardSourceByline(
              downloadPlatformDisplayLabel(resolveDownloadPlatform(download.url), {
                local: t('download.localSource'),
                other: t('download.otherSource')
              }),
              download.uploader || download.channel
            )
          : '',
      info: (t) => downloadFieldsForInfo(download, plainTranslate(t)),
      playbackInput: (cachedThumbnail, snapshot, fallbackTitle) =>
        buildTranscriptPlaybackInput({
          cachedThumbnail,
          download,
          downloadId,
          fallbackTitle,
          snapshot
        }),
      isSubtitleOnly: download?.taskKind === 'subtitles',
      canLinkToParty: download === null || canLinkToParty(download),
      channel: download?.channel || download?.uploader || null,
      duration: download?.duration,
      savedFileName: download?.savedFileName,
      fileSize:
        download?.fileSize ??
        download?.selectedFormat?.filesize ??
        download?.selectedFormat?.filesize_approx ??
        null,
      title: download?.title,
      thumbnail: download?.thumbnail,
      url: download?.url
    }),
    [download, downloadId]
  )
}

/** Look for the file again whenever the window gets the focus, as it may be back by then. */
const useFileMissing: TranscriptRouteProps['useFileMissing'] = (filePath) => {
  // The path a check found nothing at, so the answer never applies to another file.
  const [missingPath, setMissingPath] = useState<string | null>(null)
  useEffect(() => {
    if (!filePath) {
      return
    }
    let active = true
    const check = async (): Promise<void> => {
      try {
        const exists = await queueFileCheck(
          () => ipcServices.fs.fileExists(filePath),
          () => active
        )
        if (active) {
          setMissingPath(exists === false ? filePath : null)
        }
      } catch {
        // A failed check says nothing about the file.
      }
    }
    const recheck = () => void check()
    recheck()
    window.addEventListener('focus', recheck)
    return () => {
      active = false
      window.removeEventListener('focus', recheck)
    }
  }, [filePath])
  return !filePath || missingPath === filePath
}

const sidePanelPorts = {
  CaptionsPane: TranscriptCaptionsPane,
  useConversation: useTranscriptConversation
}

/**
 * True when the record is a single saved still, which has no media to play or
 * transcribe and opens the image detail instead.
 */
const useIsSingleImage = (downloadId: string): boolean => {
  const record = useDownloadRecord(downloadId)
  return record !== null && opensImageDetail(record)
}

/** Supply the existing playback and conversation views at the transcript route boundary. */
export function TranscriptRoute() {
  const { downloadId } = useParams({ from: '/downloads/$downloadId/transcript' })
  // Links from chats, playlists and older entry points still target the
  // transcript URL; images go to their own view instead of the video player.
  if (useIsSingleImage(downloadId)) {
    return <Navigate params={{ downloadId }} replace to="/downloads/$downloadId/image" />
  }
  return (
    <TranscriptPage
      Button={Button}
      DragRegion={DragRegion}
      NoDrag={NoDrag}
      PlaybackSlot={TranscriptPlaybackSlot}
      PlaybackStandby={TranscriptPlaybackStandby}
      ResizableHandle={ResizableHandle}
      ResizablePanel={ResizablePanel}
      ResizablePanelGroup={ResizablePanelGroup}
      sidePanelPorts={sidePanelPorts}
      Tooltip={Tooltip}
      TooltipContent={TooltipContent}
      TooltipTrigger={TooltipTrigger}
      useActions={useTranscriptActions}
      useDocumentWrites={useTranscriptDocumentWrites}
      useDownload={useTranscriptDownload}
      useFileMissing={useFileMissing}
      useNavigation={useTranscriptRouteNavigation}
      usePlayback={useTranscriptRoutePlayback}
      useRefresh={useTranscriptRefresh}
      useThumbnail={useCachedThumbnail}
      viewportPorts={transcriptViewportPorts}
      widgetPorts={transcriptWidgetPorts}
    />
  )
}
