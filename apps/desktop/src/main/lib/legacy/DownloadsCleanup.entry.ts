import type { Task } from '@vidbee/task-queue/Task.model'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scheduler from 'effect/Scheduler'
import type { CancelledPartsHost, DownloadPreparationHost } from '../DownloadsControl.driver.js'
import {
  admitProfileDownload,
  cancelAllDownloadTasks,
  cancelDownloadTask,
  continueInteractiveDownload,
  downloadSavedProfileTasks,
  prepareDownloadInput,
  removeCancelledPartialFiles,
  retryDownloadTask,
  startPlaylistDownloadTask
} from '../DownloadsControl.driver.js'
import type { MainFailure } from '../MainFailure.errors.js'
import { tryHost } from '../MediaFiles.driver.js'

type DownloadOptions =
  typeof import('../../../shared/types/Desktop.model.js').DownloadOptions.Encoded

/**
 * Adapt the existing queue and partial-file owner to the strict cleanup program.
 *
 * **Example** (Read the compatibility cleanup adapter)
 *
 * ```ts
 * import { cleanupCancelledTask } from './DownloadsCleanup.entry.js';
 * void cleanupCancelledTask;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const cleanupCancelledTask = (
  task: Readonly<Task>,
  host: CancelledPartsHost
): Promise<void> =>
  new Promise((resolve, reject) => {
    const fiber = Effect.runFork(
      removeCancelledPartialFiles(task, host).pipe(
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    )
    fiber.addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Settle awaited preparation directly from the shared strict owner's exit.
 *
 * **Example** (Read the preparation adapter)
 *
 * ```ts
 * import { prepareTaskInput } from './DownloadsCleanup.entry.js';
 * void prepareTaskInput;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const prepareTaskInput = (
  id: string,
  options: DownloadOptions,
  host: DownloadPreparationHost
) =>
  new Promise<import('@vidbee/task-queue/Task.model').TaskInput>((resolve, reject) => {
    Effect.runFork(
      prepareDownloadInput(id, options, host, async (run) => run()).pipe(
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Start the admitted continuation immediately and preserve original failures.
 *
 * **Example** (Read interactive admission adapter)
 *
 * ```ts
 * import { continueStart } from './DownloadsCleanup.entry.js';
 * void continueStart;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const continueStart = (
  id: string,
  options: DownloadOptions,
  host: import('../DownloadsControl.driver.js').InteractiveDownloadHost
): Promise<void> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      continueInteractiveDownload(id, options, host, async (run) => run()).pipe(
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Preserve retry's original Promise settlement over the strict control owner.
 *
 * **Example** (Read the retry adapter)
 *
 * ```ts
 * import { retryTask } from './DownloadsCleanup.entry.js';
 * void retryTask;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const retryTask = (
  id: string,
  host: import('../DownloadsControl.driver.js').DownloadControlsHost
): Promise<boolean> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      retryDownloadTask(id, host).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Settle cancellation directly, retaining synchronous pending cancellation effects.
 *
 * **Example** (Read the cancellation adapter)
 *
 * ```ts
 * import { cancelTask } from './DownloadsCleanup.entry.js';
 * void cancelTask;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const cancelTask = (
  id: string,
  host: import('../DownloadsControl.driver.js').DownloadCancellationHost
): Promise<boolean> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      cancelDownloadTask(id, host).pipe(
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Borrow the actual facade cancellation call at each serial Promise boundary.
 *
 * **Example** (Read the cancel-all adapter)
 *
 * ```ts
 * import { cancelAllTasks } from './DownloadsCleanup.entry.js';
 * void cancelAllTasks;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const cancelAllTasks = (
  host: import('../DownloadsControl.driver.js').CancelAllHost,
  cancel: (id: string) => Promise<boolean>
): Promise<{ cancelled: number; failed: number }> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      cancelAllDownloadTasks(host, (id) =>
        tryHost('Downloads.cancelAllDownloads', () => cancel(id))
      ).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Adopt profile enqueue at the historical async-return boundary without an extra awaited result.
 *
 * **Example** (Read the profile admission adapter)
 *
 * ```ts
 * import { admitProfile } from './DownloadsCleanup.entry.js';
 * void admitProfile;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const admitProfile = <A>(
  operation: string,
  restore: () => void,
  start: () => Promise<void>,
  enqueue: () => Promise<A>
): Promise<A> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      admitProfileDownload(operation, restore, start, enqueue).pipe(
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value.pending)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Preserve the playlist facade's Promise boundary over the shared admission owner.
 *
 * **Example** (Read the playlist adapter)
 *
 * ```ts
 * import { startPlaylist } from './DownloadsCleanup.entry.js';
 * void startPlaylist;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const startPlaylist = (
  options: import('../../../shared/types/index.js').PlaylistDownloadOptions,
  host: import('../DownloadsControl.driver.js').PlaylistAdmissionHost & {
    readonly acquireFetch: () => (
      url: string
    ) => Promise<import('../../../shared/types/index.js').PlaylistInfo>
  }
): Promise<import('../../../shared/types/index.js').PlaylistDownloadResult> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      startPlaylistDownloadTask(options, host, () => {
        const fetch = host.acquireFetch()
        return (url) => tryHost('Downloads.startPlaylistDownload', () => fetch(url))
      }).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Settle saved-profile selection from its shared owner at the historical await boundaries.
 *
 * **Example** (Read the saved-profile adapter)
 *
 * ```ts
 * import { downloadSavedProfile } from './DownloadsCleanup.entry.js';
 * void downloadSavedProfile;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const downloadSavedProfile = (
  input: Parameters<typeof downloadSavedProfileTasks>[0],
  host: import('../DownloadsControl.driver.js').SavedProfileAdmissionHost,
  acquireSocial: () => (
    request: Pick<
      import('../Downloads.service.js').SocialRequest,
      'url' | 'customDownloadPath' | 'settings'
    >,
    batch: { readonly id: string; readonly title: string; readonly order: number }
  ) => Promise<{ readonly ids: readonly string[] }>
): Promise<{ count: number }> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      downloadSavedProfileTasks(input, host, () => {
        const download = acquireSocial()
        return (request, batch) =>
          tryHost('Downloads.downloadSocialProfileItems', () => download(request, batch))
      }).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Settle metadata compatibility directly from the shared owner's exit.
 *
 * **Example** (Read the hydration Promise adapter)
 *
 * ```ts
 * import { runHydration } from './DownloadsCleanup.entry.js';
 * void runHydration;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const runHydration = <A>(program: Effect.Effect<A, MainFailure>): Promise<A> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      program.pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
      }
    })
  })

/**
 * Run the synchronous metadata parser without changing the thrown parser object.
 *
 * **Example** (Read the parser adapter)
 *
 * ```ts
 * import { runMetadataParse } from './DownloadsCleanup.entry.js';
 * void runMetadataParse;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const runMetadataParse = <A>(program: Effect.Effect<A, MainFailure>): A => {
  const exit = Effect.runSyncExit(program)
  if (Exit.isSuccess(exit)) {
    return exit.value
  }
  throw Cause.squash(Cause.map(exit.cause, (failure) => failure.original))
}
