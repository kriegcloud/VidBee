import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { TranscriptViewportPorts } from '../hooks/use-transcript-viewport'
import { ipcEvents } from '../lib/ipc'
import {
  isAsrTaskInFlight,
  isInProgressTranscript,
  shouldAutoStartAsr
} from '../lib/transcript-library'
import { transcriptActions } from '../lib/transcript-routes'
import type { PartialTranscriptRow } from '../lib/transcript-stream'
import type { TranscriptRouteProps } from '../pages/TranscriptRoute.props'
import type { TranscriptSnapshotView } from '../store/TranscriptLibrary.model'

/** The open viewport borrows the visible document's actions and observations. */
export const transcriptViewportPorts: TranscriptViewportPorts = {
  onUpdated: (receive) => {
    const listener = ipcEvents.on('transcript:updated', (raw) => {
      receive(raw as TranscriptSnapshotView | null | undefined)
    })
    return () => ipcEvents.removeListener('transcript:updated', listener)
  },
  onPartial: (receive) => {
    const listener = ipcEvents.on('transcript:partial', (raw) => {
      receive(
        raw as { downloadTaskId?: string; segments?: PartialTranscriptRow[] } | null | undefined
      )
    })
    return () => ipcEvents.removeListener('transcript:partial', listener)
  },
  readDetail: (downloadId) =>
    transcriptActions().getDetail(downloadId) as Promise<TranscriptSnapshotView>,
  readPartials: (downloadId) => transcriptActions().getPartials(downloadId)
}

/** Restore the page with its existing typed action and Promise settlement. */
export const useTranscriptRefresh: TranscriptRouteProps['useRefresh'] = (downloadId) => {
  const { t } = useTranslation()
  const refresh = useCallback(async () => {
    // Opening the page still imports sidecars. getDetail only refreshes a missing or stale body.
    let next = (await transcriptActions().getForDownload(downloadId)) as TranscriptSnapshotView
    if (shouldAutoStartAsr(next)) {
      try {
        next = (await transcriptActions().start({ downloadId })) as TranscriptSnapshotView
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t('transcript.retryFailed'))
      }
    }
    return next
  }, [downloadId, t])

  return refresh
}

/** Complete selected actions using the visible route snapshot and its original UI callbacks. */
export const useTranscriptActions: TranscriptRouteProps['useActions'] = ({
  downloadId,
  snapshot,
  invalidateDetail,
  setHoldingAsrIdle,
  applyLoaded
}) => {
  const { t } = useTranslation()
  const handleRetry = useCallback(async () => {
    invalidateDetail()
    try {
      const next = (await transcriptActions().retry(downloadId)) as TranscriptSnapshotView
      applyLoaded(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('transcript.retryFailed'))
    }
  }, [applyLoaded, downloadId, invalidateDetail, t])

  /**
   * Start local ASR from the idle empty state or the no-speech "transcribe anyway" action.
   */
  const handleForce = useCallback(async () => {
    setHoldingAsrIdle(false)
    invalidateDetail()
    try {
      const next = (await transcriptActions().start({
        downloadId,
        force: true
      })) as TranscriptSnapshotView
      applyLoaded(next)
    } catch (error) {
      setHoldingAsrIdle(true)
      toast.error(error instanceof Error ? error.message : t('transcript.retryFailed'))
    }
  }, [applyLoaded, downloadId, invalidateDetail, setHoldingAsrIdle, t])

  /**
   * Switch captions language, or hold the AI transcript idle empty state until the user starts ASR.
   *
   * Older hosts still start ASR on this IPC. Cancel that run unless ASR was already in flight.
   */
  const handleSelectSource = useCallback(
    async (key: string) => {
      const asrAlreadyInFlight = isAsrTaskInFlight(snapshot ?? {})
      invalidateDetail()
      try {
        const next = (await transcriptActions().selectSource({
          downloadId,
          key
        })) as TranscriptSnapshotView
        if (key !== 'asr') {
          setHoldingAsrIdle(false)
          applyLoaded(next)
          return
        }
        const asrReady =
          next.sourceKind === 'asr' &&
          Boolean(next.record) &&
          !isInProgressTranscript(next.listState)
        if (asrReady || asrAlreadyInFlight) {
          setHoldingAsrIdle(false)
          applyLoaded(next)
          return
        }
        if (isAsrTaskInFlight(next)) {
          const cancelled = (await transcriptActions().cancel(downloadId)) as TranscriptSnapshotView
          applyLoaded(cancelled)
        } else {
          applyLoaded(next)
        }
        setHoldingAsrIdle(true)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t('transcript.retryFailed'))
      }
    },
    [applyLoaded, downloadId, invalidateDetail, setHoldingAsrIdle, snapshot, t]
  )

  /**
   * Stop the in-flight local ASR run and return to captions when no AI transcript exists.
   */
  const handleCancel = useCallback(async () => {
    invalidateDetail()
    try {
      const next = (await transcriptActions().cancel(downloadId)) as TranscriptSnapshotView
      applyLoaded(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('transcript.stopFailed'))
    }
  }, [applyLoaded, downloadId, invalidateDetail, t])

  return { handleRetry, handleForce, handleSelectSource, handleCancel }
}
