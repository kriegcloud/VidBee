import { runtimeForHandle } from '@vidbee/db/legacy'
import type { InstagramProfileInspector } from '@vidbee/downloader-core/instagram-profile'
import { cleanJournal } from '@vidbee/task-queue/JournalCleanup'
import { QueueRandom } from '@vidbee/task-queue/QueueRandom.service'
import type { Executor, TaskQueueAPI } from '@vidbee/task-queue-legacy'
import type { SourceAdmission } from '@vidbee/task-queue-legacy/source-admission'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import { MainFailure } from '../lib/MainFailure.errors.js'
import { makeQueueHost } from './queue-host.js'
import type { QueueHostObjects } from './queue-host-ports.js'
import { queueExecutorRouter, queueHostPorts } from './queue-host-ports.js'

/** Leave the start and the first minutes of use alone. */
const FIRST_CLEANUP_MS = 5 * 60 * 1000
const FAILED_CLEANUP_RETRY_MS = 24 * 60 * 60 * 1000

/** Clean the process journal in the background while the queue is started. */
const makeJournalCleanup = (
  objects: Pick<QueueHostObjects, 'database' | 'logger'>,
  persistent: () => boolean
) => {
  let wanted = false
  let timer: NodeJS.Timeout | undefined
  let interrupt: (() => void) | undefined
  const failed = (original: unknown) =>
    objects.logger.warn('task-queue-host: process journal clean-up failed', original)
  const clear = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }
  const schedule = (delay: number) => {
    clear()
    timer = setTimeout(run, delay)
    timer.unref()
  }
  const run = () => {
    try {
      if (!persistent()) {
        return
      }
      const fiber = runtimeForHandle(objects.database().sqlite).runFork(cleanJournal())
      interrupt = () => fiber.interruptUnsafe()
      fiber.addObserver((exit) => {
        if (!wanted) {
          return
        }
        interrupt = undefined
        if (Exit.isFailure(exit)) {
          failed(Cause.squash(exit.cause))
        }
        schedule(Exit.isSuccess(exit) ? exit.value : FAILED_CLEANUP_RETRY_MS)
      })
    } catch (error) {
      failed(error)
    }
  }
  return {
    startAfter: (started: Promise<void>) => {
      if (wanted) {
        return
      }
      wanted = true
      started.then(
        () => {
          if (wanted) {
            schedule(FIRST_CLEANUP_MS)
          }
        },
        () => {
          wanted = false
        }
      )
    },
    stop: () => {
      wanted = false
      clear()
      interrupt?.()
      interrupt = undefined
    }
  }
}

/** Original profile objects and their already qualified native adapter share their original owner. */
export interface DesktopQueueComposition<
  OnlyFans extends { stop(): Promise<void> },
  Fansly extends { stop(): Promise<void> },
  Instagram extends { stop(): Promise<void> }
> {
  readonly objects: Omit<QueueHostObjects, 'profiles' | 'admission'>
  readonly instagramService: (owner: Instagram) => InstagramProfileInspector['Service']
  readonly admission: SourceAdmission
  readonly onlyFans: () => OnlyFans
  readonly fansly: () => Fansly
  readonly instagram: () => Instagram
  readonly executor: () => Executor
  readonly publish: (queue: TaskQueueAPI) => void
  readonly clock?: () => number
  readonly random?: QueueRandom['Service']
}

/**
 * Inert composition entry. The caller supplies existing managers and primitive objects;
 * no application root imports this entry until the activation package.
 * Native and compatibility consumers borrow the same lazy owner and admission state.
 */
export const makeDesktopQueueHost = <
  OnlyFans extends { stop(): Promise<void> },
  Fansly extends { stop(): Promise<void> },
  Instagram extends { stop(): Promise<void> }
>(
  composition: DesktopQueueComposition<OnlyFans, Fansly, Instagram>
) => {
  let owned: ReturnType<typeof makeQueueHost<MainFailure>> | undefined
  const execute = <A, E>(effect: Effect.Effect<A, E>): A => {
    if (owned === undefined) {
      throw new Error('Desktop queue owner was not prepared')
    }
    return owned.runSync(effect)
  }
  let onlyFans: OnlyFans | undefined
  let fansly: Fansly | undefined
  let instagram: { readonly value: Instagram } | undefined
  const getOnlyFans = () => {
    onlyFans ??= composition.onlyFans()
    return onlyFans
  }
  const getFansly = () => {
    fansly ??= composition.fansly()
    return fansly
  }
  const getInstagram = () => {
    instagram ??= { value: composition.instagram() }
    return instagram.value
  }
  const stop = (action: () => Promise<void>) =>
    Effect.tryPromise({
      try: action,
      catch: (original) =>
        MainFailure.make({
          operation: 'profile.stop',
          original,
          legacyMessage: 'queue host operation failed'
        })
    })
  const profile = <A>(action: () => A) =>
    Effect.try({
      try: action,
      catch: (original) =>
        MainFailure.make({
          operation: 'profile.acquire',
          original,
          legacyMessage: 'profile acquisition failed'
        })
    })
  const ports = queueHostPorts({
    ...composition.objects,
    admission: composition.admission.state,
    profiles: {
      rawStops: {
        instagram: () => instagram?.value,
        onlyFans: () => onlyFans,
        fansly: () => fansly
      },
      onlyFans: profile(() => {
        const original = getOnlyFans()
        return { stop: stop(() => original.stop()) }
      }),
      fansly: profile(() => {
        const original = getFansly()
        return { stop: stop(() => original.stop()) }
      }),
      instagram: profile(() => composition.instagramService(getInstagram()))
    }
  })
  owned = makeQueueHost(
    Layer.mergeAll(
      ports,
      queueExecutorRouter(composition.executor, execute),
      composition.random === undefined
        ? Layer.empty
        : Layer.succeed(QueueRandom, composition.random)
    ),
    composition.publish,
    composition.clock
  )
  const owner = owned
  const cleanup = makeJournalCleanup(composition.objects, owner.isDesktopTaskQueuePersistent)
  return {
    ...owner,
    retained: {
      ...owner.retained,
      sealStart: () => {
        cleanup.stop()
        return owner.retained.sealStart()
      },
      prepareStop: () => {
        cleanup.stop()
        return owner.retained.prepareStop()
      }
    },
    startDesktopTaskQueue: () => {
      const started = owner.startDesktopTaskQueue()
      cleanup.startAfter(started)
      return started
    },
    stopDesktopTaskQueue: () => {
      cleanup.stop()
      return owner.stopDesktopTaskQueue()
    },
    dispose: () => {
      cleanup.stop()
      return owner.dispose()
    },
    sourceAdmission: composition.admission,
    getDesktopOnlyFansProfiles: () => {
      owner.getDesktopOnlyFansProfiles()
      return getOnlyFans()
    },
    getDesktopFanslyProfiles: () => {
      owner.getDesktopFanslyProfiles()
      return getFansly()
    },
    getDesktopInstagramProfileInspector: () => {
      owner.getDesktopInstagramProfileInspector()
      return getInstagram()
    }
  }
}
