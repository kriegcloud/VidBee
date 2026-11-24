import type { DownloadHistoryItem } from '@shared/types'
import * as Effect from 'effect/Effect'
import type { Scope } from 'effect/Scope'
import { getDesktopDocument } from '../legacy/document'
import type { DesktopRpcClient } from '../transport/ElectronRpcClient.layer'
import {
  importLocalMedia,
  loadHistoryFromDocument,
  loadLocalPoster,
  loadThumbnailPath,
  selectMediaFiles as selectMediaFilesEffect
} from './RendererDownload.program'

const isHistoryItem = (item: unknown): item is DownloadHistoryItem =>
  typeof item === 'object' && item !== null

const historyItems = (value: unknown): DownloadHistoryItem[] => {
  if (!Array.isArray(value)) {
    throw value
  }
  const items: DownloadHistoryItem[] = []
  for (const item of value) {
    if (isHistoryItem(item)) {
      items.push(item)
    }
  }
  return items
}

const run = <A, E>(effect: Effect.Effect<A, E, DesktopRpcClient | Scope>): Promise<A> => {
  const document = getDesktopDocument()
  return document.owner.invokePromise(
    Effect.flatMap(document.runtime.contextEffect, (context) =>
      Effect.provideContext(Effect.scoped(effect), context)
    )
  )
}

/** Load the history list through the document client while a downloads watch is open. */
export const loadHistoryRecords = (): Promise<DownloadHistoryItem[]> =>
  run(loadHistoryFromDocument()).then(historyItems)

/** Resolve one remote thumbnail URL through the document client. */
export const loadThumbnailPathForHook = (url: string): Promise<string | null> =>
  run(loadThumbnailPath(url))

/** Render a poster from a saved file or collection directory. */
export const loadLocalPosterForHook = (input: {
  filePath: string | null
  directory: string | null
}): Promise<string | null> => run(loadLocalPoster(input))

/** Open the native media file picker. */
export const selectMediaFilesForHook = (): Promise<readonly string[]> =>
  run(selectMediaFilesEffect())

/** Import local media paths and return the ordered import result. */
export const importLocalPathsForHook = (paths: readonly string[]): Promise<unknown> =>
  run(importLocalMedia(paths))
