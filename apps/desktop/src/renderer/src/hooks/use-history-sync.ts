import { useSetAtom } from 'jotai'
import { useEffect } from 'react'
import { logger } from '../lib/logger'
import { replaceHistoryRecordsAtom } from '../store/downloads'
import { loadHistoryRecords } from './renderer-download-clients'

/**
 * Load the main-process history once. Later terminal rows arrive through download events.
 */
export function useHistorySync() {
  const replaceHistory = useSetAtom(replaceHistoryRecordsAtom)

  useEffect(() => {
    const loadHistory = async () => {
      try {
        const historyData = await loadHistoryRecords()
        replaceHistory(historyData)
      } catch (error) {
        logger.error('Failed to load history:', error)
      }
    }

    void loadHistory()
  }, [replaceHistory])
}
