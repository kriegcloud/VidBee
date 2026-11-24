import type { DownloadHistoryItem } from '@shared/types'
import { useNavigate } from '@tanstack/react-router'
import { useSetAtom } from 'jotai'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ipcServices } from '../lib/ipc'
import { logger } from '../lib/logger'
import { pickAndImportLocalMedia } from '../lib/pick-local-media'
import { addHistoryRecordAtom } from '../store/downloads'
import { loadTranscriptMapAtom } from '../store/transcripts'
import { importApplicationSteps, shouldRequestImport } from './RendererDownload.program'
import {
  bindRendererDownloads as bindRendererDownloadsRegistration,
  documentRendererDownloadClients as documentRendererDownloadClientsRegistration,
  releaseRendererDownloads as releaseRendererDownloadsRegistration,
  rendererDownloadClients
} from './renderer-download-clients'

export const bindRendererDownloads = bindRendererDownloadsRegistration
export const releaseRendererDownloads = releaseRendererDownloadsRegistration
export const documentRendererDownloadClients = documentRendererDownloadClientsRegistration

interface ImportedLocalMedia {
  downloadId: string
  historyItem: DownloadHistoryItem
}

interface ImportLocalMediaResult {
  imported: ImportedLocalMedia[]
  rejected: Array<{ path: string; reason: string }>
}

/**
 * Apply a local-media import result to the download list, transcripts, and route.
 * Unbound, the request is `ipcServices.transcript.importLocal({ paths })` and the picker
 * is `ipcServices.fs.selectMediaFiles()`. A non-object result still throws TypeError
 * when `.imported` is read.
 */
export const useImportLocalMedia = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const addHistoryRecord = useSetAtom(addHistoryRecordAtom)
  const loadTranscripts = useSetAtom(loadTranscriptMapAtom)

  const applyImportResult = useCallback(
    async (result: ImportLocalMediaResult, options?: { navigate?: boolean }) => {
      const steps = importApplicationSteps(result, options?.navigate)
      for (const step of steps) {
        if (step._tag === 'add-history') {
          const item = result.imported[step.index]
          if (item) {
            addHistoryRecord(item.historyItem)
          }
          continue
        }
        if (step._tag === 'load-transcripts') {
          await loadTranscripts()
          continue
        }
        if (step._tag === 'navigate') {
          await navigate({
            to: '/downloads/$downloadId/transcript',
            params: { downloadId: step.downloadId }
          })
          continue
        }
        if (step._tag === 'toast-success') {
          toast.success(
            step.count === 1
              ? t('notifications.transcriptionStarted')
              : t('notifications.transcriptionStartedMany', { count: step.count })
          )
          continue
        }
        toast.error(t('notifications.unsupportedDrop'))
      }
    },
    [addHistoryRecord, loadTranscripts, navigate, t]
  )

  const importMediaPaths = useCallback(
    async (paths: string[]) => {
      if (!shouldRequestImport(paths)) {
        return
      }
      try {
        const clients = rendererDownloadClients()
        const result = (
          clients
            ? await clients.importLocal(paths)
            : await ipcServices.transcript.importLocal({
                paths
              })
        ) as ImportLocalMediaResult
        await applyImportResult(result)
      } catch (error) {
        logger.error('Failed to import local media:', error)
        toast.error(t('notifications.transcriptionStartFailed'))
      }
    },
    [applyImportResult, t]
  )

  /**
   * Open the native media picker and start transcription for the chosen files.
   */
  const pickAndImportMedia = useCallback(async () => {
    try {
      await pickAndImportLocalMedia({
        importMediaPaths,
        selectMediaFiles: () => {
          const clients = rendererDownloadClients()
          if (clients) {
            return clients.selectMediaFiles()
          }
          return ipcServices.fs.selectMediaFiles()
        }
      })
    } catch (error) {
      logger.error('Failed to pick local media:', error)
      toast.error(t('notifications.transcriptionStartFailed'))
    }
  }, [importMediaPaths, t])

  return { applyImportResult, importMediaPaths, pickAndImportMedia }
}
