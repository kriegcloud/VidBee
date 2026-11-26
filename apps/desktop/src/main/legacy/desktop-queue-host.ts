import type { InstagramProfileInspector } from '@vidbee/downloader-core/instagram-profile'
import { QueueRandom } from '@vidbee/task-queue/QueueRandom.service'
import type { Executor, TaskQueueAPI } from '@vidbee/task-queue-legacy'
import type { SourceAdmission } from '@vidbee/task-queue-legacy/source-admission'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { MainFailure } from '../lib/MainFailure.errors.js'
import { makeQueueHost } from './queue-host.js'
import type { QueueHostObjects } from './queue-host-ports.js'
import { queueExecutorRouter, queueHostPorts } from './queue-host-ports.js'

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
  return {
    ...owner,
    sourceAdmission: composition.admission,
    // Optional chaining still awaits undefined: each old stop has its own suspension.
    stopDesktopInstagramProfileMappings: async (): Promise<void> => {
      await instagram?.value.stop()
      await onlyFans?.stop()
      await fansly?.stop()
    },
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
