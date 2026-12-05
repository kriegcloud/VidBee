import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import {TaskExecutor} from '@vidbee/task-queue/TaskExecutor.service'
import {runLegacySync,runLegacyPromise} from '@vidbee/task-queue-legacy/runtime'
import type {Executor,ExecutorContext,ExecutorEvents,ExecutorRun} from '@vidbee/task-queue-legacy'
import type {GpuKind} from './asr-recommend'
import type {WorkerRuntimeLayer} from './runtime'
import type {MemoryTranscriptStore} from './memory-store'
import {nativeTranscriptStoreFor,type TranscriptStore} from './transcript-store'
import {getNativeTranscriptionPartials} from './partial-buffer'
import type {PipelineSeed} from './speaker-assign'
import type {PipelineResult,PipelineSegment,TranscriptionStage} from './types'
import {attachTranscriptionExecutor,emitLegacyEvent} from './attachments'
import {makeExecutorRuntime,executorCause,removeScratch} from './bridge/executor-runtime'
import type {BorrowedExecutorServices} from './bridge/executor-runtime'
export const removeTranscriptionWorkDir=(workDir:string):Promise<void>=>removeScratch(workDir)
export type TranscriptionBackend = 'sherpa' | 'fake'

export interface TranscriptionExecutorOptions {
  store: TranscriptStore | MemoryTranscriptStore
  workerScript: string
  modelsDir: string
  resolveFfmpegPath: () => string
  backend?: TranscriptionBackend
  execPath?: string
  execArgv?: string[]
  env?: NodeJS.ProcessEnv
  workDir?: string
  bundledNodePath?: string | null
  forceLayer?: WorkerRuntimeLayer
  maxWorkerRestarts?: number
  skipProbe?: boolean
  resolveGpuKinds?: () => Promise<readonly GpuKind[]>
  runCloud?: (input: {
    taskId: string
    sourceFilePath: string
    modelId: string
    signal: AbortSignal
    onProgress: (stage: TranscriptionStage, percent: number | null) => void
    onPartial: (segment: PipelineSegment) => void
  }) => Promise<{ result: PipelineResult; durationMs: number; cleanup?: () => Promise<void> }>
  /**
   * Test seam: run the pipeline in-process instead of forking a worker.
   */
  runInProcess?: (input: {
    sourceFilePath: string
    skipVad: boolean
    autoSkipAllowed: boolean
    asrTier: string
    language?: string
    speakerCount?: import('./speaker-count').SpeakerCount
    existingTranscript?: PipelineSeed
    signal: AbortSignal
    onProgress: (stage: TranscriptionStage, percent: number | null) => void
    onPartial?: (segment: PipelineSegment) => void
  }) => Promise<{ result: PipelineResult; durationMs: number }>
  onPartial?: (input: {
    taskId: string
    downloadTaskId: string
    segments: PipelineSegment[]
  }) => void
  onStage?: (input: { taskId: string; downloadTaskId: string; stage: TranscriptionStage }) => void
}

export class TranscriptionExecutor implements Executor {
 private readonly runtime:ReturnType<typeof makeExecutorRuntime>
 constructor(options:TranscriptionExecutorOptions){this.runtime=makeExecutorRuntime(options)}
 run(ctx:ExecutorContext,events:ExecutorEvents):ExecutorRun {
  const handle = runLegacySync(this.runtime, Effect.flatMap(TaskExecutor, service =>
    service.run(ctx, { emit: event => Effect.sync(() => emitLegacyEvent(events, event)) })), executorCause)
  return {cancel:()=>runLegacyPromise(this.runtime,handle.cancel(),executorCause),pause:()=>runLegacyPromise(this.runtime,handle.pause,executorCause)}
 }
}

export function acquireTranscriptionExecutor(
  options: TranscriptionExecutorOptions,
  services: BorrowedExecutorServices
) {
  const runtime = makeExecutorRuntime(options, services)
  const executor = attachTranscriptionExecutor(
    runLegacySync(runtime, TaskExecutor, executorCause),
    action => runLegacySync(runtime, action, executorCause),
    action => runLegacyPromise(runtime, action, executorCause)
  )
  const dispose = (): void | Promise<void> => {
    const closing = Effect.runFork(runtime.disposeEffect)
    const done = closing.pollUnsafe()
    if (done !== undefined) {
      if (Exit.isFailure(done)) throw executorCause(done.cause)
      return
    }
    return new Promise((resolve, reject) => {
      closing.addObserver((exit) => {
        if (Exit.isSuccess(exit)) resolve()
        else reject(executorCause(exit.cause))
      })
    })
  }
  return { executor, dispose }
}

export function acquireBorrowedTranscriptionExecutor(
  options: TranscriptionExecutorOptions & { store: TranscriptStore },
  cloudObserved: NonNullable<BorrowedExecutorServices['cloudObserved']>
) {
  return acquireTranscriptionExecutor(options, {
    store: nativeTranscriptStoreFor(options.store),
    partials: getNativeTranscriptionPartials(),
    cloudObserved
  })
}
