import * as Effect from 'effect/Effect'
import type * as Context from 'effect/Context'
import type {SqlClient} from 'effect/sql/SqlClient'
import type {ExecutorEvent} from '@vidbee/task-queue/TaskExecutor.service'
import type {ExecutorEvents} from '@vidbee/task-queue-legacy'
import type {TaskExecutor} from '@vidbee/task-queue/TaskExecutor.service'
import type {CloudObservedPipeline} from '../../transcription/src/CloudRun.model'
import type {CloudTranscription} from '../../transcription/src/CloudTranscription.service'
import type {Coordinator} from '../../transcription/src/Coordinator.service'
import type {Models} from '../../transcription/src/Models.service'
import type {Partials} from '../../transcription/src/Partials.service'
import type {PartialTranscript as ObservedPartial} from '../../transcription/src/Store.model'
import {HostFailure} from '../../transcription/src/Transcription.errors'
import type {StoredTranscriptHead, StoredTranscriptRecord} from '../../transcription/src/Transcript.model'
import type {TranscriptStore as StoreService} from '../../transcription/src/TranscriptStore.service'
import type {CloudTranscriptionRunInput} from './cloud-runner'
import type {AutoTranscriptionCoordinator} from './coordinator'
import type {TranscriptionExecutor} from './executor'
import type {ModelManager} from './model-manager'
import type {PartialTranscript} from './partial-buffer'
import type {TranscriptHead} from './transcript-sources'
import type {TranscriptStore} from './transcript-store'
import type {ModelStatus, PipelineResult, PipelineSegment, TranscriptRecord, TranscriptionStage} from './types'

export type AttachedTranscriptionCoordinator = Pick<AutoTranscriptionCoordinator, keyof AutoTranscriptionCoordinator>
export type AttachedTranscriptionExecutor = Pick<TranscriptionExecutor, keyof TranscriptionExecutor>
export type AttachedModelManager = Pick<ModelManager, keyof ModelManager>
export type AttachedTranscriptStore = Pick<TranscriptStore, keyof TranscriptStore>
type SyncRunner = <A, E>(effect: Effect.Effect<A, E>) => A
type PromiseRunner = <A, E>(effect: Effect.Effect<A, E>) => Promise<A>
const failure = (operation: string) => (cause: unknown) =>
  HostFailure.make({ operation, cause, legacyMessage: cause instanceof Error ? cause.message : String(cause) })
const cloudFailure = failure('cloud-host')

export function attachModelManager(
  models: typeof Models.Service,
  runSync: <A, E>(effect: Effect.Effect<A, E>) => A,
  runPromise: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>,
  runSink: (action: Effect.Effect<void, HostFailure>) => void,
): AttachedModelManager {
  // One sink per legacy listener keeps registration and removal idempotent.
  let listeners: Array<{ listener: (status: ModelStatus) => void; remove: Effect.Effect<void> }> = []
  return {
    modelsDir: models.modelsDir,
    subscribe(listener) {
      if (!listeners.some(entry => entry.listener === listener)) {
        const remove = runSync(models.subscribe({
          emit: status => Effect.try({
            try: () => runSink(Effect.try({ try: () => listener(status), catch: failure('listener') })),
            catch: failure('listener'),
          }),
        }))
        listeners.push({ listener, remove })
      }
      return () => {
        const entry = listeners.find(item => item.listener === listener)
        if (entry === undefined) return
        runSync(entry.remove)
        listeners = listeners.filter(item => item !== entry)
      }
    },
    status: (groups, tiers) => runSync(models.status(groups, tiers)),
    pathFor: spec => runSync(models.pathFor(spec)),
    incompleteModelIssue: tier => runSync(models.incompleteModelIssue(tier)),
    pathByRole: (role, tier) => runSync(models.pathByRole(role, tier)),
    pathById: id => runSync(models.pathById(id)),
    ensureReady: options => runPromise(models.ensureReady(options)),
    ensureReadyAllowCancel: options => runPromise(models.ensureReadyAllowCancel(options)),
    async redownload() { return runPromise(models.redownload) },
    removeTier: tier => runSync(models.removeTier(tier)),
    cancelDownload: tier => runSync(models.cancelDownload(tier)),
  }
}

// Old declarations narrow resultKind, although persisted rows can contain a
// future kind. Preserve the same value and mutable nested fields at this seam.
function legacyRecord(record: StoredTranscriptRecord): TranscriptRecord
function legacyRecord(record: StoredTranscriptRecord | null): TranscriptRecord | null
function legacyRecord(record: StoredTranscriptRecord | null): StoredTranscriptRecord | null {
  return record
}

function legacyRecords(records: StoredTranscriptRecord[]): TranscriptRecord[]
function legacyRecords(records: StoredTranscriptRecord[]): StoredTranscriptRecord[] { return records }

function legacyHeads(heads: StoredTranscriptHead[]): TranscriptHead[]
function legacyHeads(heads: StoredTranscriptHead[]): StoredTranscriptHead[] { return heads }

function legacyInsertion(value: { record: StoredTranscriptRecord; segmentId: string } | null): { record: TranscriptRecord; segmentId: string } | null
function legacyInsertion(value: { record: StoredTranscriptRecord; segmentId: string } | null) { return value }

export function attachTranscriptStore(
  store: typeof StoreService.Service,
  sqlContext: Context.Context<SqlClient>,
  runSync: <A, E>(effect: Effect.Effect<A, E, SqlClient>, context: Context.Context<SqlClient>) => A,
): AttachedTranscriptStore {
  const run = <A, E>(effect: Effect.Effect<A, E>) => runSync(effect, sqlContext)
  return {
    applySchema: () => run(store.applySchema),
    getById: id => legacyRecord(run(store.getById(id))),
    getByTranscriptionTaskId: id => legacyRecord(run(store.getByTranscriptionTaskId(id))),
    getLatestForDownload: id => legacyRecord(run(store.getLatestForDownload(id))),
    listForDownload: id => legacyRecords(run(store.listForDownload(id))),
    listLatest: () => legacyRecords(run(store.listLatest)),
    listHeads: () => legacyHeads(run(store.listHeads)),
    listHeadsForDownload: id => legacyHeads(run(store.listHeadsForDownload(id))),
    hasCurrent: id => run(store.hasCurrent(id)),
    listPlaybackCues: id => run(store.listPlaybackCues(id)),
    commit: input => legacyRecord(run(store.commit(input))),
    appendCaptionCues: (id, cues) => legacyRecord(run(store.appendCaptionCues(id, cues))),
    deleteByDownload: id => run(store.deleteByDownload(id)),
    activate: (downloadId, id) => legacyRecord(run(store.activate(downloadId, id))),
    updateSegment: (id, segmentId, patch) => legacyRecord(run(store.updateSegment(id, segmentId, patch))),
    deleteSegments: (id, segmentIds) => legacyRecord(run(store.deleteSegments(id, segmentIds))),
    insertSegment: (id, input) => legacyInsertion(run(store.insertSegment(id, input))),
  }
}

// Historical declarations narrow restored stage strings even though the manifest
// reader can restore any persisted string. Expose the same object to callers.
function legacyPartial(partial: ObservedPartial): PartialTranscript
function legacyPartial(partial: ObservedPartial | null): PartialTranscript | null
function legacyPartial(partial: ObservedPartial | null): ObservedPartial | null {
  return partial
}

export function attachTranscriptionPartials(partials: typeof Partials.Service, run: SyncRunner) {
return {
set(taskId: string, downloadTaskId: string, segments: PipelineSegment[]): PartialTranscript { return legacyPartial(run(partials.set(taskId, downloadTaskId, segments))) },
setStage(taskId: string, downloadTaskId: string, stage: TranscriptionStage): PartialTranscript { return legacyPartial(run(partials.setStage(taskId, downloadTaskId, stage))) },
append(taskId: string, downloadTaskId: string, segment: PipelineSegment): PartialTranscript { return legacyPartial(run(partials.append(taskId, downloadTaskId, segment))) },
getByTask(taskId: string): PartialTranscript | null { return legacyPartial(run(partials.getByTask(taskId))) },
getByDownload(downloadTaskId: string): PartialTranscript | null { return legacyPartial(run(partials.getByDownload(downloadTaskId))) },
clear(taskId: string): void { return run(partials.clear(taskId)) },
clearByDownload(downloadTaskId: string): void { return run(partials.clearByDownload(downloadTaskId)) },
restoreFromManifest(input: {
    taskId: string
    downloadTaskId: string
    workDir: string
  }): PartialTranscript | null { return legacyPartial(run(partials.restoreFromManifest(input))) },
}
}

export function emitLegacyEvent(events: ExecutorEvents, event: ExecutorEvent): void {
  if (event.type === 'spawn') {
    const {type, ...payload} = event
    events.onSpawn(payload)
  } else if (event.type === 'progress') {
    const {type, ...payload} = event
    events.onProgress(payload)
  } else if (event.type === 'processing') {
    const {type, ...payload} = event
    events.onProcessing?.(payload)
  } else if (event.type === 'std') {
    const {type, ...payload} = event
    events.onStd(payload)
  } else {
    const {type, ...payload} = event
    events.onFinish(payload)
  }
}

export function attachTranscriptionExecutor(
  executor: typeof TaskExecutor.Service,
  runSync: SyncRunner,
  runPromise: PromiseRunner,
): AttachedTranscriptionExecutor {
  return {
    run(ctx, events) {
      const handle = runSync(executor.run(ctx, {
        emit: event => Effect.sync(() => emitLegacyEvent(events, event)),
      }))
      return { cancel: () => runPromise(handle.cancel()), pause: () => runPromise(handle.pause) }
    },
  }
}

export function attachTranscriptionCoordinator(
  coordinator: typeof Coordinator.Service,
  runSync: SyncRunner,
  runPromise: PromiseRunner,
): AttachedTranscriptionCoordinator {
  return {
    start: () => runSync(coordinator.start),
    stop: () => runSync(coordinator.stop),
    flushPending: () => runPromise(coordinator.flushPending),
  }
}

function readFailureInfo(error: unknown) {
  if (error === null || error === undefined) {
    throw new TypeError(`Cannot read properties of ${error} (reading 'code')`)
  }
  const details: object = Object(error)
  const code: unknown = Reflect.get(details, 'code', error)
  const status: unknown = Reflect.get(details, 'status', error)
  return { failedReservation: code === 'AI_TRANSCRIPTION_FAILED', conflict: status === 409 }
}

interface LegacyCloudRunResult {
  result: PipelineResult
  durationMs: number
  cleanup: () => Promise<void>
}

type ObservedCloudRunResult = Omit<LegacyCloudRunResult, 'result'> & { result: CloudObservedPipeline }
type CloudRun = (input: CloudTranscriptionRunInput) => Promise<LegacyCloudRunResult>

// The published Promise surface retains its historically narrow result declaration.
export function attachCloudRunner(
  service: typeof CloudTranscription.Service,
  run: PromiseRunner,
): CloudRun
export function attachCloudRunner(
  service: typeof CloudTranscription.Service,
  run: PromiseRunner,
): (input: CloudTranscriptionRunInput) => Promise<ObservedCloudRunResult> {
  return input => run(service.run(input, {
    checkAbort: Effect.try({ try: () => input.signal.throwIfAborted(), catch: cloudFailure }),
    transcribe: (bytes, id, signal) => Effect.tryPromise({ try: () => input.transcribe(bytes, id, signal), catch: cloudFailure }),
    progress: (stage, percent) => Effect.try({ try: () => input.onProgress(stage, percent), catch: cloudFailure }),
    partial: segment => Effect.try({ try: () => input.onPartial(segment), catch: cloudFailure }),
    failureInfo: error => Effect.try({
      try: () => readFailureInfo(error),
      catch: cloudFailure,
    }),
  }).pipe(Effect.map(output => ({
    cleanup: () => run(output.cleanup),
    durationMs: output.durationMs,
    result: output.result,
  }))))
}
