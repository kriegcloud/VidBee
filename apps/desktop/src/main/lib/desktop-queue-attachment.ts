import { TaskQueueAPI } from '@vidbee/task-queue-legacy'
import { QueueAttachment } from '@vidbee/task-queue-legacy/QueueAttachment.service'
import type { LegacyQueueRunners } from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { pipe } from 'effect/Function'
import * as Layer from 'effect/Layer'
import { DesktopQueueView } from './DesktopQueueHost.model.js'

/**
 * Throws the original failure from an exit. Queue log and removal errors keep their class, code, and message.
 */
export const settle = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isSuccess(exit)) {
    return exit.value
  }
  throw Cause.squash(exit.cause)
}

const runners: LegacyQueueRunners = {
  sync: (effect) => pipe(Effect.runSyncExit(effect), settle),
  promise: (effect) => Effect.runPromiseExit(effect).then(settle)
}

/**
 * Compatibility attachment over the strict `DesktopQueueView` queue. Allocates no second graph or store.
 */
export const attachment = Layer.effect(
  QueueAttachment,
  Effect.flatMap(DesktopQueueView, (view) =>
    Effect.map(view.queue, (queue) =>
      QueueAttachment.of({ api: TaskQueueAPI.attach(queue, runners) })
    )
  )
)
