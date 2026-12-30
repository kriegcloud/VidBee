import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator
} from '@renderer/components/ui/context-menu'
import {
  LOCAL_DOWNLOAD_PLATFORM_KEY,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import {
  failureCode,
  groupedFailureReport,
  groupFailures,
  snapshotFromRead,
  stableSource
} from '@vidbee/ui/lib/feedback-diagnostics'
import * as Effect from 'effect/Effect'
import { useAtomValue, useSetAtom } from 'jotai'
import { Copy, ListPlus, RotateCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { PartyLinkItem } from '../../pages/parties/PartyLinkItem'
import { canLinkToParty } from '../../pages/parties/PartyShortcuts.model'
import { addDownloadAtom, type DownloadRecord } from '../../store/downloads'
import { transcriptMapAtom } from '../../store/transcripts'
import {
  runSelectionBulkRetry,
  runSelectionCopyLinks,
  selectionContextRemoteLinks,
  selectionContextRetryableDownloads,
  selectionContextRetryableTranscripts,
  selectionRemoteUrlPredicate
} from './DownloadSelectionContextMenuPresentation.model'
import { DownloadTroubleshootButton } from './DownloadTroubleshootButton'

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
  const isRemoteUrl = selectionRemoteUrlPredicate(
    resolveDownloadPlatform,
    LOCAL_DOWNLOAD_PLATFORM_KEY
  )
  const livePreview = import.meta.env.DEV && document.documentElement.dataset.livePreview
  const links = livePreview
    ? []
    : selectionContextRemoteLinks(records, isRemoteUrl).filter(stableSource)
  const retryableDownloads = selectionContextRetryableDownloads(records, isRemoteUrl)
  const retryableTranscripts = selectionContextRetryableTranscripts(records, transcriptMap)

  const failed = records.filter((record) => record.status === 'error')
  const groups = groupFailures(retryableDownloads)
  const groupedReport = async () => {
    const snapshots: ReturnType<typeof snapshotFromRead>[] = []
    for (const record of failed) {
      try {
        const item = await ipcServices.history.getHistoryById(record.id)
        snapshots.push(snapshotFromRead(record, { item, failed: false }, Boolean(livePreview)))
      } catch {
        snapshots.push(snapshotFromRead(record, { failed: true }, Boolean(livePreview)))
      }
    }
    return groupedFailureReport(snapshots)
  }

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
  const handleRetry = async (
    kind: 'download' | 'transcript',
    selected = retryableDownloads
  ): Promise<void> => {
    const targets = kind === 'download' ? selected : retryableTranscripts
    await Effect.runPromise(
      runSelectionBulkRetry({
        kind,
        targets,
        retryDownload: (id) => {
          const record = { id }
          return Effect.tryPromise({
            try: () => ipcServices.download.retryDownload(record.id),
            catch: (error) => error
          }).pipe(Effect.orDie)
        },
        retryTranscript: (id) =>
          Effect.tryPromise({
            try: () => ipcServices.transcript.retry(id),
            catch: (error) => error
          }).pipe(Effect.orDie),
        addDownload: (record) =>
          addDownload({
            ...record,
            progress: record.progress ?? { percent: 0 },
            status: record.status ?? 'pending'
          } as DownloadRecord),
        t: (key) => t(key),
        toast: { info: (key) => toast.info(key), error: (key) => toast.error(key) },
        logError: (error, context) =>
          logger.error('Failed to retry selected item:', {
            downloadId: context.downloadId,
            kind: context.kind,
            error
          })
      })
    )
  }

  return (
    <>
      <ContextMenuLabel>{t('history.selectedCount', { count: records.length })}</ContextMenuLabel>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={onAddToPlaylist}>
        <ListPlus className="h-4 w-4" />
        {t('transcript.player.playlist.add')}
      </ContextMenuItem>
      <PartyLinkItem taskIds={records.filter(canLinkToParty).map((record) => record.id)} />
      <ContextMenuItem disabled={links.length === 0} onClick={() => void handleCopyLinks()}>
        <Copy className="h-4 w-4" />
        {t('history.copyUrl')}
      </ContextMenuItem>
      {failed.length > 1 && (
        <>
          <ContextMenuItem
            onSelect={async () => {
              try {
                await navigator.clipboard.writeText(await groupedReport())
                toast.success(t('download.logs.copied'))
              } catch {
                toast.error(t('notifications.copyFailed'))
              }
            }}
          >
            {t('download.diagnostics.copy')}
          </ContextMenuItem>
          {!livePreview && (
            <DownloadTroubleshootButton grouped report={groupedReport} taskId={failed[0].id} />
          )}
          {!livePreview &&
            groups.length > 1 &&
            groups.map((group) => (
              <ContextMenuItem
                key={group[0].id}
                onSelect={() => void handleRetry('download', group)}
              >
                {t('download.diagnostics.retryGroup')} ·{' '}
                {resolveDownloadPlatform(group[0].url).label} · {failureCode(group[0])} (
                {group.length})
              </ContextMenuItem>
            ))}
        </>
      )}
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
