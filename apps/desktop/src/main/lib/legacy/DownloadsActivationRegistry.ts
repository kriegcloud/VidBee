import type { enqueueTranscription } from '@vidbee/transcription-legacy'
import type { makeDesktopQueueHost } from '../../legacy/desktop-queue-host'
import type { historyActivation } from './HistoryManager.entry'
import type { localImportCursor } from './LocalImport.entry'
import type { runDesktopTaskQueueMigration } from './TaskQueueMigrationHost.entry'
import type { makeLegacyVideoLibraryHost } from './VideoLibraryHost.entry'

/** Callable bindings only. No application resources are acquired by this module. */
export interface DownloadsActivation {
  readonly queue: ReturnType<typeof makeDesktopQueueHost>
  readonly history: typeof historyActivation
  readonly localImport: typeof localImportCursor
  readonly migrate: typeof runDesktopTaskQueueMigration
  readonly library: ReturnType<typeof makeLegacyVideoLibraryHost>
}

/** A retained module identity; duplicate module instances are unsupported. */
export const downloadsRegistryIdentity = {}

/** Absent only for standalone retained execution, including the frozen oracle. */
export let downloadsActivation: DownloadsActivation | undefined
let warned = false
let preparing = false

/** Publish all five families atomically. A later proposal is never constructed. */
export const installDownloadsBindings = (
  prepare: () => DownloadsActivation,
  oldQueueAcquired: () => boolean,
  diagnostic: (family: string) => void
): DownloadsActivation => {
  if (downloadsActivation !== undefined) {
    if (!warned) {
      warned = true
      for (const family of ['queue', 'history', 'localImport', 'migrate', 'library']) {
        try {
          diagnostic(family)
        } catch {
          /* Diagnostics cannot replace the live graph. */
        }
      }
    }
    return downloadsActivation
  }
  if (oldQueueAcquired()) {
    throw new Error('Cannot activate downloads after legacy queue acquisition')
  }
  if (preparing) {
    throw new Error('Downloads activation is already being prepared')
  }
  preparing = true
  try {
    const proposed = prepare()
    if (
      typeof proposed?.queue?.resolveDesktopDownloadDir !== 'function' ||
      typeof proposed?.queue?.getDesktopTaskQueue !== 'function' ||
      typeof proposed?.queue?.applyDesktopQueueConcurrency !== 'function' ||
      typeof proposed?.queue?.startDesktopTaskQueue !== 'function' ||
      typeof proposed?.queue?.isDesktopTaskQueuePersistent !== 'function' ||
      typeof proposed?.queue?.getDesktopTaskQueueDbPath !== 'function' ||
      typeof proposed?.queue?.retained?.started !== 'function' ||
      typeof proposed?.queue?.retained?.ready !== 'function' ||
      typeof proposed?.queue?.retained?.prepareStop !== 'function' ||
      typeof proposed?.queue?.retained?.stopPrepared !== 'function' ||
      typeof proposed?.queue?.retained?.finishStop !== 'function' ||
      typeof proposed?.history?.getHistory !== 'function' ||
      typeof proposed?.history?.getHistoryCount !== 'function' ||
      typeof proposed?.history?.hasHistoryForUrl !== 'function' ||
      typeof proposed?.history?.addHistoryItem !== 'function' ||
      typeof proposed?.history?.detail !== 'function' ||
      typeof proposed?.history?.finishDetail !== 'function' ||
      typeof proposed?.history?.deleteLegacy !== 'function' ||
      typeof proposed?.history?.unique !== 'function' ||
      typeof proposed?.history?.terminalTasks !== 'function' ||
      typeof proposed?.history?.terminal !== 'function' ||
      typeof proposed?.localImport !== 'function' ||
      typeof proposed?.migrate !== 'function' ||
      typeof proposed?.library?.start !== 'function' ||
      typeof proposed?.library?.agent !== 'function' ||
      typeof proposed?.library?.prompt !== 'function' ||
      typeof proposed?.library?.startSlices?.queue !== 'function' ||
      typeof proposed?.library?.startSlices?.store !== 'function' ||
      typeof proposed?.library?.startSlices?.afterStore !== 'function'
    ) {
      throw new Error('Incomplete downloads activation')
    }
    if (oldQueueAcquired()) {
      throw new Error('Cannot activate downloads after legacy queue acquisition')
    }
    downloadsActivation = proposed
    return proposed
  } finally {
    preparing = false
  }
}

type ImportedEnqueue = (
  input: Parameters<typeof enqueueTranscription>[0]
) => Promise<void> | undefined
export let selectedEnqueue: ImportedEnqueue | undefined

/** Select the native desktop enqueuer for imports borrowing its queue and store. */
export const installImportedEnqueue = (enqueue: ImportedEnqueue): void => {
  selectedEnqueue = enqueue
}
