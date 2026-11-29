import { installDownloadsBindings } from '../lib/legacy/DownloadsActivationRegistry'
import { historyActivation } from '../lib/legacy/HistoryManager.entry'
import { localImportCursor } from '../lib/legacy/LocalImport.entry'
import { runDesktopTaskQueueMigration } from '../lib/legacy/TaskQueueMigrationHost.entry'
import { makeVideoLibraryActivation } from '../lib/legacy/VideoLibraryActivation.entry'
import { desktopQueueActivationSuppliers } from '../lib/task-queue-host'
import { scopedLoggers } from '../utils/logger'
import { makeDesktopQueueHost } from './desktop-queue-host'

/** Install the five callable families before service construction, without acquiring the queue. */
export const installDownloadsActivation = () =>
  installDownloadsBindings(
    () => ({
      queue: makeDesktopQueueHost(desktopQueueActivationSuppliers()),
      history: historyActivation,
      localImport: localImportCursor,
      migrate: runDesktopTaskQueueMigration,
      library: makeVideoLibraryActivation()
    }),
    () => desktopQueueActivationSuppliers().oldQueueAcquired(),
    (family) =>
      scopedLoggers.engine.warn(
        `Downloads ${family} activation already installed; retaining the first owner`
      )
  )
