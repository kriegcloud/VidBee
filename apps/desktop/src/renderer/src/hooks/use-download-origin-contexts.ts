import { matchesDownloadPlatformFilter } from '@vidbee/ui/lib/download-platform'
import { useStore } from 'jotai'
import { useEffect, useState } from 'react'
import type { DownloadRecord } from '../store/downloads'
import { transcriptMapAtom } from '../store/transcripts'
import { originContextRecords, sameContextRecords } from './RendererDownload.program'

const EMPTY_CONTEXTS: DownloadRecord[] = []

/**
 * Context rows for the origin filter. Subscribes only while a specific origin is selected.
 * Reads `creation.origin` from the transcript map and ignores every other transcript field.
 */
export const useDownloadOriginContexts = (
  records: DownloadRecord[],
  originFilter: string,
  platformFilter: string
): DownloadRecord[] => {
  const store = useStore()
  const [contexts, setContexts] = useState<DownloadRecord[]>(EMPTY_CONTEXTS)

  useEffect(() => {
    if (originFilter === 'all') {
      setContexts((current) => (current.length === 0 ? current : EMPTY_CONTEXTS))
      return
    }
    /**
     * Keep the previous list while every context row is still the same object.
     */
    const publish = () => {
      const map = store.get(transcriptMapAtom)
      const next = originContextRecords({
        records,
        originFilter,
        matchesPlatform: (url) => matchesDownloadPlatformFilter(url, platformFilter),
        originOf: (id) => map[id]?.creation?.origin
      })
      setContexts((current) => (sameContextRecords(current, next) ? current : [...next]))
    }
    publish()
    return store.sub(transcriptMapAtom, publish)
  }, [originFilter, platformFilter, records, store])

  return originFilter === 'all' ? EMPTY_CONTEXTS : contexts
}
