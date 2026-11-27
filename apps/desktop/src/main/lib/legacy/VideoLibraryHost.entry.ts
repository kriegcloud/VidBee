import type { TaskQueueEvent } from '@vidbee/task-queue/Events.model'
import { runLegacyPromise, runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import type { MainFailure } from '../MainFailure.errors'
import { carry, unwrapLegacy } from '../MediaFiles.driver'
import type { SourceFiles } from '../SourceFiles.service'
import type { VideoLibrary } from '../VideoLibrary.service'
import type {
  VideoBackfillHost,
  VideoBackfillQueue,
  VideoBackfillStore
} from '../VideoLibraryBackfill.program'
import {
  prepareVideoBackfill,
  startVideoBackfill,
  videoBackfillEventId
} from '../VideoLibraryBackfill.program'
import type { VideoAgentResultInput, VideoPromptResultInput } from '../VideoLibraryResults.model'
import type { VideoResultsHost } from '../VideoLibraryResults.program'
import { makeVideoResults } from '../VideoLibraryResults.program'
import type { VideoSynchronizationHost } from '../VideoLibrarySynchronization.program'
import { makeVideoSynchronization } from '../VideoLibrarySynchronization.program'
import { makeLegacyVideoChains } from './VideoLibraryChains.entry'

/**
 * Acquires one warmed compatibility runtime and one chain registry for a library
 * application owner. The supplied layers borrow its existing queue, filesystem
 * and database; live saves execute the same strict result and synchronization
 * programs as native composition. Startup backfill uses that same registry
 * and those same save operations. Construct once and dispose at owner shutdown.
 *
 * **Example** (Describe application-owned compatibility inputs)
 *
 * ```ts
 * import { makeLegacyVideoLibraryHost } from './VideoLibraryHost.entry'
 * export type LibraryHostInput = Parameters<typeof makeLegacyVideoLibraryHost>[0]
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeLegacyVideoLibraryHost = (host: {
  readonly layer: (
    relocated: <A>(action: Effect.Effect<A, MainFailure>) => Effect.Effect<A, MainFailure>
  ) => Layer.Layer<SourceFiles | VideoLibrary>
  readonly synchronization: Omit<VideoSynchronizationHost, 'grouped' | 'groupRejected'>
  readonly results: Omit<VideoResultsHost, 'synchronize'>
  readonly backfill: {
    readonly queue: () =>
      | (Omit<VideoBackfillQueue, 'subscribe'> & {
          readonly subscribe: (listener: (event: TaskQueueEvent) => void) => void
        })
      | undefined
    readonly database: VideoBackfillHost['database']
    readonly store: () => Promise<{ readonly getAgentChatStore: () => VideoBackfillStore }>
    readonly warn: (error: unknown) => void
  }
  readonly warn: (downloadId: string, error: unknown) => void
}) => {
  const awaited = Effect.callback<void>((resume) => {
    queueMicrotask(() => resume(Effect.void))
  })
  const runtime = ManagedRuntime.make(
    host
      .layer((action) => action.pipe(Effect.onExit(() => awaited)))
      .pipe(Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true)))
  )
  const synchronize = runtime.runSync(
    makeVideoSynchronization({
      ...host.synchronization,
      grouped: awaited,
      groupRejected: awaited
    })
  )
  const results = makeVideoResults({
    ...host.results,
    synchronize: (id, documents) => synchronize(id, documents).pipe(Effect.onExit(() => awaited))
  })
  const schedule = makeLegacyVideoChains(host.warn)
  const run = (action: Effect.Effect<void, MainFailure>) =>
    runLegacyPromise(runtime, action, (cause) => unwrapLegacy(Cause.squash(cause)))
  const owner = {
    agent: (thread: VideoAgentResultInput): Promise<void> =>
      thread.promptId === 'chat'
        ? Promise.resolve()
        : schedule(thread.downloadId, () => run(results.agent(thread))),
    prompt: (snapshot: VideoPromptResultInput): Promise<void> =>
      snapshot.status !== 'completed' || !snapshot.text.trim()
        ? Promise.resolve()
        : schedule(snapshot.downloadId, () => run(results.prompt(snapshot))),
    dispose: () => runtime.dispose()
  }
  const observe = <A>(read: () => A) =>
    Effect.try({ try: read, catch: (error) => carry('library.backfill', error) })
  const promise = (action: () => Promise<void>) =>
    Effect.tryPromise({ try: action, catch: (error) => carry('library.backfill', error) })
  const configuration: VideoBackfillHost = {
    queue: () => {
      const queue = host.backfill.queue()
      return queue === undefined
        ? undefined
        : {
            get: (id) => queue.get(id),
            list: (query) => queue.list(query),
            subscribe: (listener) =>
              queue.subscribe((event) => {
                void listener(event)
              })
          }
    },
    store: Effect.tryPromise({
      try: host.backfill.store,
      catch: (error) => carry('library.store', error)
    }).pipe(Effect.flatMap((module) => observe(module.getAgentChatStore))),
    database: host.backfill.database,
    rejected: awaited,
    backfilled: awaited,
    schedule: (id, action) => promise(() => schedule(id, () => run(action))),
    synchronize: (id) => synchronize(id, []),
    prompt: (snapshot) => promise(() => owner.prompt(snapshot)),
    agent: (thread) => promise(() => owner.agent(thread)),
    warn: (failure) => observe(() => host.backfill.warn(failure.original)),
    subscribe: (queue, backfill) => {
      queue.subscribe((event) => {
        const id = videoBackfillEventId(queue, event)
        if (id !== undefined) {
          void run(backfill(id)).catch(host.backfill.warn)
        }
        return Effect.void
      })
    }
  }
  return {
    ...owner,
    start: (): Promise<void> => run(startVideoBackfill(configuration)),
    startSlices: {
      queue: () => host.backfill.queue(),
      store: () => host.backfill.store(),
      afterStore: (
        module: Awaited<ReturnType<typeof host.backfill.store>>,
        queue: NonNullable<ReturnType<typeof host.backfill.queue>>
      ) => {
        const { getAgentChatStore } = module
        const prepared = runLegacySync(
          runtime,
          prepareVideoBackfill(
            configuration,
            {
              get: (id) => queue.get(id),
              list: (query) => queue.list(query),
              subscribe: (listener) =>
                queue.subscribe((event) => {
                  void listener(event)
                })
            },
            getAgentChatStore()
          ),
          (cause) => unwrapLegacy(Cause.squash(cause))
        )
        return { tasks: prepared.tasks, backfill: (id: string) => run(prepared.backfill(id)) }
      }
    }
  }
}
