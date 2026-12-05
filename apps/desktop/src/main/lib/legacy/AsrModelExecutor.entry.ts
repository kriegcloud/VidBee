import type {
  Executor,
  ExecutorContext,
  ExecutorEvents,
  ExecutorRun
} from '@vidbee/task-queue-legacy'
import { Models } from '@vidbee/transcription/Models.service'
import { HostFailure } from '@vidbee/transcription/Transcription.errors'
import type { ModelManager } from '@vidbee/transcription-legacy'
import {
  attachTranscriptionExecutor,
  modelsLayerFor,
  nativeModelManager
} from '@vidbee/transcription-legacy/attachments'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { legacyPromise } from '../../runtime/LegacyEffect.entry'
import { makeAsrModelExecutor } from '../AsrModelTasks.executor'
import { messageOf } from '../MediaFiles.driver'

/** Load the shared model manager after queue initialization to avoid service import cycles. */
async function desktopModels(): Promise<ModelManager> {
  return (await import('../transcript-host')).getModelManager()
}

const runtime = ManagedRuntime.make(Layer.succeed(Scheduler.PreventSchedulerYield, true))
const models = (load: () => Promise<ModelManager>) =>
  Effect.tryPromise({
    try: load,
    catch: (cause) =>
      HostFailure.make({ operation: 'loadModels', cause, legacyMessage: messageOf(cause) })
  }).pipe(
    Effect.flatMap((manager) => {
      const native = nativeModelManager(manager)
      if (native) {
        return Effect.succeed(native)
      }
      return Effect.scoped(
        Layer.build(modelsLayerFor(manager, (effect) => runtime.runSync(effect)))
      ).pipe(Effect.map((context) => Context.get(context, Models)))
    })
  )

/** Download catalog-owned ASR files through the native package attempt and retained queue callbacks. */
export class DesktopAsrModelExecutor implements Executor {
  private readonly executor: Executor

  constructor(loadModels: () => Promise<ModelManager> = desktopModels) {
    const native = makeAsrModelExecutor({
      loadModels: models(() => loadModels.call(this)),
      now: Effect.sync(Date.now),
      scope: runtime.scope
    })
    this.executor = attachTranscriptionExecutor(
      native,
      (effect) => runtime.runSync(effect),
      (effect) => legacyPromise({ runtime, effect })
    )
  }

  run(context: ExecutorContext, events: ExecutorEvents): ExecutorRun {
    return this.executor.run(context, events)
  }
}
