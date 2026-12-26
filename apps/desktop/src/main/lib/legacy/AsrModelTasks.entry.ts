import { randomUUID } from 'node:crypto'
import { readMachineProfile } from '@vidbee/transcription-legacy'
import { nativeModelManager } from '@vidbee/transcription-legacy/attachments'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { runFoundation, runFoundationPromise } from '../../legacy/foundation-runtime'
import { settingsManager } from '../../settings.compatibility'
import { asrModelTasksLayer } from '../AsrModelTasks.layer'
import { installAsrModelTaskOperations, type LegacyModelTasks } from '../asr-model-task'
import { AsrModelTasks } from '../DesktopTranscript.service'
import { originalFailure, unwrapOriginal } from '../OriginalFailure.errors'
import { peekDesktopTaskQueueRef } from '../queue-ref'
import {
  announceModels,
  broadcastModelPrep,
  getModelManager,
  probeHostGpu,
  readActiveAsrTier,
  readUiLanguage,
  saveDefaultTier
} from '../transcript-host'

const carry = (original: unknown) =>
  originalFailure({
    operation: 'AsrModelTasks',
    original,
    legacyMessage: original instanceof Error ? original.message : String(original)
  })
const sync = <A>(run: () => A) => Effect.try({ try: run, catch: carry })

const nativeTasks = asrModelTasksLayer({
  models: sync(() => {
    const native = nativeModelManager(getModelManager())
    if (!native) {
      throw new Error('Desktop model manager has no acquired service')
    }
    return native
  }),
  queueExists: sync(() => peekDesktopTaskQueueRef() !== null),
  readQueueSnapshot: (effect) => Effect.runSync(effect),
  randomId: sync(randomUUID),
  machine: Effect.tryPromise({
    try: async () => readMachineProfile(await probeHostGpu()),
    catch: carry
  }),
  language: sync(() => readUiLanguage()),
  activeTier: sync(() => readActiveAsrTier()),
  providerIsCloud: sync(() => settingsManager.get('transcriptionProvider') === 'cloud'),
  selectTier: (tier) => sync(() => saveDefaultTier(tier)),
  announceModels: (status) => sync(() => announceModels(status)),
  broadcastModelPrep: sync(() => broadcastModelPrep())
})

const retainedTasks = Layer.effectDiscard(
  Effect.gen(function* () {
    const owner = yield* AsrModelTasks
    const operations: LegacyModelTasks = {
      getTranscriptionModelStatus: () =>
        runFoundationPromise(() => owner.getTranscriptionModelStatus),
      redownloadTranscriptionModels: () =>
        runFoundationPromise(() => owner.redownloadTranscriptionModels),
      ensureAsrTier: (tier) => runFoundationPromise(() => owner.ensureAsrTier(tier)),
      setActiveAsrTier: (tier) => runFoundationPromise(() => owner.setActiveAsrTier(tier)),
      deleteAsrTier: (tier) => runFoundationPromise(() => owner.deleteAsrTier(tier)),
      cancelAsrTier: (tier) => runFoundationPromise(() => owner.cancelAsrTier(tier)),
      readTranscriptionModelPrep: () => runFoundation(() => owner.readTranscriptionModelPrep),
      listAsrModelTasks: (tier) => {
        try {
          return runFoundation(() => owner.listAsrModelTasks(tier))
        } catch (error) {
          throw unwrapOriginal(error)
        }
      },
      enqueueAsrModelDownload: (tier, creation) =>
        runFoundationPromise(() => owner.enqueueAsrModelDownload(tier, creation)),
      waitForAsrModelTask: (id) => runFoundationPromise(() => owner.waitForAsrModelTask(id))
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => installAsrModelTaskOperations(operations)),
      (remove) => Effect.sync(remove)
    )
  })
)

/** Share the native queue, lazy model manager and admission owner with all desktop callers. */
export const asrModelTasksLive = retainedTasks.pipe(Layer.provideMerge(nativeTasks))
