import { findDownloadRecord } from '@renderer/lib/transcript-playback-source'
import { downloadRecordsAtom } from '@renderer/store/downloads'
import { transcriptMapAtom } from '@renderer/store/transcripts'
import { atom, useAtomValue } from 'jotai'
import { useMemo } from 'react'

/** Read one download. Changes of other downloads do not render the caller. */
export const useDownloadRecord = (downloadId: string | null) =>
  useAtomValue(
    useMemo(
      () =>
        atom((get) =>
          downloadId ? findDownloadRecord(get(downloadRecordsAtom), downloadId) : null
        ),
      [downloadId]
    )
  )

/** Read one transcript. Changes of other transcripts do not render the caller. */
export const useTranscriptSnapshot = (downloadId: string | null) =>
  useAtomValue(
    useMemo(
      () => atom((get) => (downloadId ? (get(transcriptMapAtom)[downloadId] ?? null) : null)),
      [downloadId]
    )
  )
