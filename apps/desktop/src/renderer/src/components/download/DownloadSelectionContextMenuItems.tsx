import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator
} from '@renderer/components/ui/context-menu'
import {
  LOCAL_DOWNLOAD_PLATFORM_KEY,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import * as Effect from 'effect/Effect'
import { useAtomValue, useSetAtom } from 'jotai'
import { Copy, ListPlus, RotateCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { addDownloadAtom, type DownloadRecord } from '../../store/downloads'
import { transcriptMapAtom } from '../../store/transcripts'
import {
  runSelectionCopyLinks,
  selectionContextRemoteLinks,
  selectionContextRetryableDownloads,
  selectionContextRetryableTranscripts
} from './DownloadSelectionContextMenuPresentation.model'

interface DownloadSelectionContextMenuItemsProps {
  records: DownloadRecord[]
  onAddToPlaylist: () => void
  onDelete: () => void
}

/** Apply history actions to the full selection, including unmounted virtual rows. */
export function DownloadSelectionContextMenuItems({
  records,
  onAddToPlaylist,
  onDelete
}: DownloadSelectionContextMenuItemsProps) {
  const { t } = useTranslation()
  const addDownload = useSetAtom(addDownloadAtom)
  const transcriptMap = useAtomValue(transcriptMapAtom)
  const isRemoteUrl = (url: string | null | undefined): url is string =>
    url !== undefined &&
    url !== null &&
    url !== '' &&
    resolveDownloadPlatform(url).key !== LOCAL_DOWNLOAD_PLATFORM_KEY
  const links = selectionContextRemoteLinks(records, isRemoteUrl)
  const retryableDownloads = selectionContextRetryableDownloads(records, isRemoteUrl)
  const retryableTranscripts = selectionContextRetryableTranscripts(records, transcriptMap)

  /** Copy selected source URLs in list order with one URL per line. */
  const handleCopyLinks = async (): Promise<void> => {
    await Effect.runPromise(
      runSelectionCopyLinks({
        links,
        clipboard:
          navigator.clipboard?.writeText === undefined
            ? undefined
            : {
                writeText: (text) =>
                  Effect.tryPromise({
                    try: () => navigator.clipboard.writeText(text),
                    catch: (error) => error
                  }).pipe(Effect.orDie)
              },
        t,
        toast: { error: (key) => toast.error(key), success: (key) => toast.success(key) },
        logError: (error) => logger.error('Failed to copy selected links:', error)
      })
    )
  }

  /** Retry eligible items serially and keep processing after an individual failure. */
  const handleRetry = async (kind: 'download' | 'transcript'): Promise<void> => {
    const targets = kind === 'download' ? retryableDownloads : retryableTranscripts
    let failed = false
    let alreadyQueued = false
    for (const record of targets) {
      try {
        if (kind === 'transcript') {
          await ipcServices.transcript.retry(record.id)
          continue
        }
        const retried = await ipcServices.download.retryDownload(record.id)
        if (!retried) {
          alreadyQueued = true
          continue
        }
        addDownload({
          ...record,
          status: 'pending',
          progress: { percent: 0 },
          error: undefined
        })
      } catch (error) {
        failed = true
        logger.error('Failed to retry selected item:', { downloadId: record.id, kind, error })
      }
    }
    if (alreadyQueued) {
      toast.info(t('notifications.downloadAlreadyQueued'))
    }
    if (failed) {
      toast.error(
        t(kind === 'download' ? 'notifications.downloadFailed' : 'transcript.retryFailed')
      )
    }
  }

  return (
    <>
      <ContextMenuLabel>{t('history.selectedCount', { count: records.length })}</ContextMenuLabel>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={onAddToPlaylist}>
        <ListPlus className="h-4 w-4" />
        {t('transcript.player.playlist.add')}
      </ContextMenuItem>
      <ContextMenuItem disabled={links.length === 0} onClick={() => void handleCopyLinks()}>
        <Copy className="h-4 w-4" />
        {t('history.copyUrl')}
      </ContextMenuItem>
      {retryableDownloads.length > 0 || retryableTranscripts.length > 0 ? (
        <ContextMenuSeparator />
      ) : null}
      {retryableDownloads.length > 0 ? (
        <ContextMenuItem onClick={() => void handleRetry('download')}>
          <RotateCw className="h-4 w-4" />
          {t('download.retry')}
        </ContextMenuItem>
      ) : null}
      {retryableTranscripts.length > 0 ? (
        <ContextMenuItem onClick={() => void handleRetry('transcript')}>
          <RotateCw className="h-4 w-4" />
          {t('transcript.retry')}
        </ContextMenuItem>
      ) : null}
      <ContextMenuSeparator />
      <ContextMenuItem onClick={onDelete} variant="destructive">
        <Trash2 className="h-4 w-4" />
        {t('history.deleteSelected')}
      </ContextMenuItem>
    </>
  )
}
