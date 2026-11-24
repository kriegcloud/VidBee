import type { DownloadHistoryItem } from '@shared/types'
import { useNavigate } from '@tanstack/react-router'
import { useSetAtom } from 'jotai'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { logger } from '../lib/logger'
import { pickAndImportLocalMedia } from '../lib/pick-local-media'
import { addHistoryRecordAtom } from '../store/downloads'
import { loadTranscriptMapAtom } from '../store/transcripts'
import { importApplicationSteps, shouldRequestImport } from './RendererDownload.program'
import { importLocalPathsForHook, selectMediaFilesForHook } from './renderer-download-clients'

interface ImportedLocalMedia {
  downloadId: string
  historyItem: DownloadHistoryItem
}

interface ImportLocalMediaResult {
  imported: ImportedLocalMedia[]
  rejected: Array<{ path: string; reason: string }>
}

const isImportResult = (value: unknown): value is ImportLocalMediaResult => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  if (!('imported' in value && 'rejected' in value)) {
    return false
  }
  return Array.isArray(value.imported) && Array.isArray(value.rejected)
}

/**
 * Apply a local-media import result to the download list, transcripts, and route.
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
        const result = await importLocalPathsForHook(paths)
        if (!isImportResult(result)) {
          throw result
        }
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
        selectMediaFiles: async () => {
          const paths = await selectMediaFilesForHook()
          return [...paths]
        }
      })
    } catch (error) {
      logger.error('Failed to pick local media:', error)
      toast.error(t('notifications.transcriptionStartFailed'))
    }
  }, [importMediaPaths, t])

  return { applyImportResult, importMediaPaths, pickAndImportMedia }
}
