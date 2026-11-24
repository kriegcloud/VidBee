import { useSetAtom } from 'jotai'
import { useEffect } from 'react'
import { ipcServices } from '../lib/ipc'
import { logger } from '../lib/logger'
import { replaceHistoryRecordsAtom } from '../store/downloads'
import { rendererDownloadClients } from './renderer-download-clients'

/**
 * Load the main-process history once. Later terminal rows arrive through download events.
 * Unbound, this is `ipcServices.history.getHistory()`. The document client runs only after
 * `bindRendererDownloadClients`.
 */
export function useHistorySync() {
  const replaceHistory = useSetAtom(replaceHistoryRecordsAtom)

  useEffect(() => {
    const loadHistory = async () => {
      try {
        const clients = rendererDownloadClients()
        const historyData = clients
          ? await clients.loadHistory()
          : await ipcServices.history.getHistory()
        replaceHistory(historyData)
      } catch (error) {
        logger.error('Failed to load history:', error)
      }
    }

    void loadHistory()
  }, [replaceHistory])
}
