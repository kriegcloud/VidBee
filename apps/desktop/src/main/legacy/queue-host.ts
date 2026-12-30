import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { existsSync, statSync } from 'node:fs'
import { runtimeForHandle } from '@vidbee/db/legacy'
import {
  restoreBrowserCaptureGroupCap,
  restoreInstagramProfileGroupCaps
} from '@vidbee/downloader-core-legacy'
import { restoreSocialMediaGroupCaps } from '@vidbee/downloader-core-legacy/social-media-service'
import * as QueueLogger from '@vidbee/logger'
import { LegacyTiming } from '@vidbee/task-queue/LegacyTiming.service'
import { OutputProbe } from '@vidbee/task-queue/OutputProbe.service'
import { ProcessControl } from '@vidbee/task-queue/ProcessControl.service'
import { QueueRandom } from '@vidbee/task-queue/QueueRandom.service'
import { QueueTimers } from '@vidbee/task-queue/QueueTimers.service'
import { TaskPersistence } from '@vidbee/task-queue/TaskPersistence.service'
import { HostFailure } from '@vidbee/task-queue/TaskQueue.errors'
import type { TaskQueueAPI } from '@vidbee/task-queue-legacy'
import { isPidAlive, killProcessTree, readPidStartTime } from '@vidbee/task-queue-legacy/process'
import { layer as attachLayer } from '@vidbee/task-queue-legacy/QueueAttachment.layer'
import { QueueAttachment } from '@vidbee/task-queue-legacy/QueueAttachment.service'
import type { LegacyQueueRunners } from '@vidbee/task-queue-legacy/runtime'
import { legacyError as queueLegacyError } from '@vidbee/task-queue-legacy/runtime'
import { applyTranscriptionConcurrency } from '@vidbee/transcription-legacy'
import type BetterSqlite3 from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import * as SqlClient from 'effect/sql/SqlClient'
import { borrowedPersistence } from '../lib/DesktopQueueHost.driver.js'
import { base, liveCaps } from '../lib/DesktopQueueHost.layer.js'
import {
  DesktopQueueCaps,
  DesktopQueuePublication,
  DesktopQueueSettings
} from '../lib/DesktopQueueHost.model.js'
import { DesktopQueueHost } from '../lib/DesktopQueueHost.service.js'
import { MainFailure } from '../lib/MainFailure.errors.js'

const hostSync = <A>(operation: string, action: () => A) =>
  Effect.try({
    try: action,
    catch: (original) =>
      MainFailure.make({ operation, original, legacyMessage: 'queue host operation failed' })
  })

const legacyError = (cause: Cause.Cause<unknown>): unknown => {
  const error = Cause.squash(cause)
  if (error instanceof MainFailure) {
    return error.operation.startsWith('queue.')
      ? queueLegacyError(Cause.fail(error.original))
      : error.original
  }
  return queueLegacyError(cause)
}

/** Borrow the existing database owner's adapter. Only that owner calls releaseHandle. */
export const persistenceForHandle = (sqlite: BetterSqlite3.Database) =>
  borrowedPersistence(runtimeForHandle(sqlite).runSync(SqlClient.SqlClient))

/** Primitive shipping capabilities; no queue, executor or persistence owner is created here. */
export const queueProcessPorts = (
  filePresent = (path: string): boolean => {
    try {
      return existsSync(path) && statSync(path).size > 0
    } catch {
      return false
    }
  },
  kill: typeof killProcessTree = killProcessTree
) =>
  Layer.mergeAll(
    Layer.succeed(OutputProbe, { filePresent: (path) => Effect.sync(() => filePresent(path)) }),
    Layer.succeed(ProcessControl, {
      kill: (pid, signal) =>
        Effect.try({
          try: () => kill(pid, signal),
          catch: (original) =>
            HostFailure.make({ original, legacyMessage: 'queue host operation failed' })
        }),
      isAlive: (pid) => Effect.sync(() => isPidAlive(pid)),
      startTime: (pid) => Effect.sync(() => readPidStartTime(pid))
    })
  )

/**
 * Prepare an inert desktop owner. The supplied layers contain the existing desktop objects.
 * Constructing this entry does no acquisition; the first synchronous getter warms its owner.
 */
export const makeQueueHost = <E>(
  ports: Layer.Layer<Exclude<Layer.Services<typeof base>, DesktopQueuePublication>, E>,
  publish: (queue: TaskQueueAPI) => void,
  clock: () => number = Date.now
) => {
  let started = false
  const lifecycle = new EventEmitter()
  let starting: Promise<void> | undefined
  let disposed = false
  let attached: TaskQueueAPI | undefined
  const publication = Layer.succeed(DesktopQueuePublication, {
    attach: (acquired) =>
      Effect.gen(function* () {
        const context = Context.add(acquired.context, Scheduler.PreventSchedulerYield, true)
        const syncExit = Effect.runSyncExitWith(context)
        const fork = Effect.runForkWith(context.pipe(Context.omit(Scheduler.Scheduler)))
        const captured: LegacyQueueRunners = {
          sync: (effect) => {
            const exit = syncExit(effect)
            if (Exit.isFailure(exit)) {
              throw legacyError(exit.cause)
            }
            return exit.value
          },
          promise: (effect) =>
            new Promise((resolve, reject) => {
              fork(effect).addObserver((exit) => {
                if (Exit.isSuccess(exit)) {
                  resolve(exit.value)
                } else {
                  reject(legacyError(exit.cause))
                }
              })
            })
        }
        const attachment = yield* Layer.buildWithScope(
          attachLayer(captured).pipe(Layer.provide(Layer.succeedContext(acquired.context))),
          acquired.scope
        )
        attached = Context.get(attachment, QueueAttachment).api
      }),
    publish: () =>
      hostSync('publish', () => {
        if (attached === undefined) {
          throw new Error('Queue attachment was not prepared')
        }
        publish(attached)
      })
  })
  let runtime:
    | ManagedRuntime.ManagedRuntime<
        DesktopQueueHost | import('../lib/DesktopQueueHost.model.js').DesktopQueueView,
        E
      >
    | undefined
  const owner = () => {
    if (runtime !== undefined) {
      return runtime
    }
    // These callbacks are only invoked after the host runtime has been assigned and warmed.
    const caps = Layer.effect(
      DesktopQueueCaps,
      Effect.gen(function* () {
        const settings = yield* DesktopQueueSettings
        const fixed = hostSync('caps.fixed', () => {
          if (attached === undefined) {
            throw new Error('Queue attachment was not prepared')
          }
          void attached.setMaxPerGroup('conversion', 1)
          void attached.setMaxPerGroup('model-download', 1)
        })
        const transcription = (downloads: unknown, transcriptions: unknown) =>
          hostSync('caps.transcription', () => {
            if (attached === undefined) {
              throw new Error('Queue attachment was not prepared')
            }
            applyTranscriptionConcurrency({
              queue: attached,
              maxConcurrentDownloads: downloads,
              maxConcurrentTranscriptions: transcriptions
            })
          })
        return DesktopQueueCaps.of({
          construction: (_queue, downloads, transcriptions) =>
            fixed.pipe(Effect.andThen(transcription(downloads, transcriptions))),
          configure: () =>
            fixed.pipe(
              Effect.andThen(
                Effect.gen(function* () {
                  const downloads = yield* settings.get('maxConcurrentDownloads')
                  const transcriptions = yield* settings.get('maxConcurrentTranscriptions')
                  yield* transcription(downloads, transcriptions)
                })
              )
            ),
          restore: () =>
            Effect.gen(function* () {
              const queue = attached
              if (queue === undefined) {
                return yield* MainFailure.make({
                  operation: 'caps.restore',
                  original: undefined,
                  legacyMessage: 'Queue attachment was not prepared'
                })
              }
              const awaitCall = (action: () => Promise<void>) =>
                Effect.tryPromise({
                  try: () => Promise.resolve(action()),
                  catch: (original) =>
                    MainFailure.make({
                      operation: 'caps.restore',
                      original,
                      legacyMessage: 'queue cap restoration failed'
                    })
                })
              yield* awaitCall(() => restoreInstagramProfileGroupCaps(queue))
              yield* awaitCall(() => restoreSocialMediaGroupCaps(queue))
              yield* awaitCall(() => restoreBrowserCaptureGroupCap(queue))
              yield* awaitCall(() => queue.setMaxPerGroup('onlyfans-browser', 1))
              yield* awaitCall(() => queue.setMaxPerGroup('fansly-browser', 1))
            })
        })
      })
    ).pipe(Layer.provide(Layer.mergeAll(liveCaps, ports)))
    const random = Layer.succeed(QueueRandom, {
      next: Effect.sync(Math.random),
      uuid: Effect.sync(randomUUID)
    })
    const timing = Layer.succeed(LegacyTiming, {
      turn: () =>
        Effect.callback<void>((resume) => {
          queueMicrotask(() => resume(Effect.void))
        })
    })
    const timers = Layer.succeed(QueueTimers, {
      now: Effect.sync(clock),
      sleep: (ms) =>
        Effect.callback<void>((resume) => {
          const timer = setTimeout(() => resume(Effect.void), ms)
          return Effect.sync(() => clearTimeout(timer))
        }),
      after: (ms, effect, { keepAlive }) =>
        Effect.sync(() => {
          const timer = setTimeout(() => {
            const current = owner()
            current.runFork(effect).addObserver((exit) => {
              if (Exit.isFailure(exit)) {
                current.runFork(Effect.logError(exit.cause))
              }
            })
          }, ms)
          if (!keepAlive) {
            timer.unref()
          }
          return Effect.sync(() => clearTimeout(timer))
        })
    })
    runtime = ManagedRuntime.make(
      base.pipe(
        Layer.provide(Layer.mergeAll(random, ports, publication, timing, timers, caps)),
        Layer.provideMerge(
          Layer.mergeAll(QueueLogger.layer, Layer.succeed(Scheduler.PreventSchedulerYield, true))
        )
      )
    )
    runtime.runSync(DesktopQueueHost)
    return runtime
  }
  const sync = <A, X>(effect: Effect.Effect<A, X, DesktopQueueHost>) => {
    const exit = owner().runSyncExit(effect)
    if (Exit.isFailure(exit)) {
      throw legacyError(exit.cause)
    }
    return exit.value
  }
  const promise = <A, X>(effect: Effect.Effect<A, X, DesktopQueueHost>): Promise<A> =>
    new Promise((resolve, reject) => {
      owner()
        .runFork(effect)
        .addObserver((exit) => {
          if (Exit.isSuccess(exit)) {
            resolve(exit.value)
          } else {
            reject(legacyError(exit.cause))
          }
        })
    })
  return {
    runSync: sync,
    retained: {
      started: () => started,
      ready: (signal: AbortSignal) => once(lifecycle, 'ready', { signal }),
      sealStart: () => sync(DesktopQueueHost.use((host) => host.sealStart)),
      prepareStop: () => {
        if (!started) {
          return false
        }
        sync(DesktopQueueHost.use((host) => host.prepareStop))
        return true
      },
      stopPrepared: () => promise(DesktopQueueHost.use((host) => host.stop)),
      stopAfterStart: () => promise(DesktopQueueHost.use((host) => host.stopAfterStart)),
      finishStop: () => {
        started = false
      }
    },
    getDesktopTaskQueue: (): TaskQueueAPI => {
      sync(DesktopQueueHost.use((host) => host.queue))
      if (attached === undefined) {
        throw new Error('Queue attachment was not published')
      }
      return attached
    },
    sourceAdmission: () => sync(DesktopQueueHost.use((host) => host.admission)),
    resolveDesktopDownloadDir: () => sync(DesktopQueueHost.use((host) => host.downloadDir)),
    getDesktopOnlyFansProfiles: () => sync(DesktopQueueHost.use((host) => host.onlyFansProfiles)),
    getDesktopFanslyProfiles: () => sync(DesktopQueueHost.use((host) => host.fanslyProfiles)),
    getDesktopInstagramProfileInspector: () =>
      sync(DesktopQueueHost.use((host) => host.instagramProfiles)),
    startDesktopTaskQueue: (): Promise<void> => {
      if (started) {
        return Promise.resolve()
      }
      starting ??= promise(
        DesktopQueueHost.use((host) => host.start).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              started = true
              lifecycle.emit('ready')
            })
          )
        )
      ).finally(() => {
        starting = undefined
      })
      return starting
    },
    stopDesktopTaskQueue: async (): Promise<void> => {
      if (!started) {
        return
      }
      sync(DesktopQueueHost.use((host) => host.prepareStop))
      await promise(DesktopQueueHost.use((host) => host.stop))
      started = false
    },
    waitForDesktopTaskQueueReady: (signal: AbortSignal) =>
      promise(DesktopQueueHost.use((host) => host.waitReady(signal))),
    applyDesktopQueueConcurrency: () => {
      sync(DesktopQueueHost.use((host) => host.applyConcurrency))
    },
    isDesktopTaskQueuePersistent: () =>
      runtime === undefined ? false : sync(DesktopQueueHost.use((host) => host.persistent)),
    getDesktopTaskQueueDbPath: () =>
      runtime === undefined ? null : sync(DesktopQueueHost.use((host) => host.dbPath)),
    stopDesktopInstagramProfileMappings: async (): Promise<void> => {
      const raw = sync(DesktopQueueHost.use((host) => Effect.succeed(host.rawProfileStops)))
      await raw.instagram()?.stop()
      await raw.onlyFans()?.stop()
      await raw.fansly()?.stop()
    },
    dispose: async () => {
      if (runtime === undefined || disposed) {
        return
      }
      disposed = true
      await promise(DesktopQueueHost.use((host) => host.dispose))
      await runtime.dispose()
    }
  }
}

/** Legacy adapter methods were async even when their SQL prefix completed synchronously. */
export const legacyPersistence = (persistence: Layer.Layer<TaskPersistence>) => {
  const delayed = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.flatMap(Effect.exit(effect), (exit) =>
      Effect.callback<A, E>((resume) => {
        queueMicrotask(() => resume(exit))
      })
    )
  return Layer.effect(
    TaskPersistence,
    Effect.map(TaskPersistence, (p) =>
      TaskPersistence.of({
        hasTask: (id) => delayed(p.hasTask(id)),
        insertTask: (task) => delayed(p.insertTask(task)),
        upsertTask: (task) => delayed(p.upsertTask(task)),
        upsertTasks: (tasks) => delayed(p.upsertTasks(tasks)),
        upsertProgress: (id, progress) => delayed(p.upsertProgress(id, progress)),
        deleteTask: (id) => delayed(p.deleteTask(id)),
        insertAttempt: (attempt) => delayed(p.insertAttempt(attempt)),
        closeAttempt: (attempt) => delayed(p.closeAttempt(attempt)),
        appendJournal: (entry) => delayed(p.appendJournal(entry)),
        findOpenSpawns: delayed(p.findOpenSpawns),
        // New in this port, so there is no old turn to keep: the start settles when it always did.
        latestJournalSeq: p.latestJournalSeq,
        markJournalReconciled: p.markJournalReconciled,
        loadAllTasks: delayed(p.loadAllTasks),
        loadLatestAttempt: (id) => delayed(p.loadLatestAttempt(id)),
        loadRecentAttempts: p.loadRecentAttempts,
        maintenance: delayed(p.maintenance),
        close: delayed(p.close)
      })
    )
  ).pipe(Layer.provide(persistence))
}
