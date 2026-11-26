import type { Task } from '@vidbee/task-queue/Task.model'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scheduler from 'effect/Scheduler'
import type { DownloadOptions } from '../../../shared/types/index.js'
import type { CancelledPartsHost, DownloadPreparationHost } from '../DownloadsControl.driver.js'
import {
  continueInteractiveDownload,
  prepareDownloadInput,
  removeCancelledPartialFiles
} from '../DownloadsControl.driver.js'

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
