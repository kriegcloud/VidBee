import * as NodePath from '@effect/platform-node/NodePath'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import {runLegacySync,runLegacyPromise} from '@vidbee/task-queue-legacy/runtime'
import {CloudTranscription} from '../../transcription/src/CloudTranscription.service'
import {layer} from '../../transcription/src/CloudTranscription.layer'
import {Audio} from '../../transcription/src/Audio.service'
import {HostFailure} from '../../transcription/src/Transcription.errors'
import {CloudFileIOLegacy} from './host/cloud-files'
import {TranscriptionFilesLegacyAsync} from './host/files'
import {TranscriptionIdsLegacy} from './host/ids'
import {BinaryWaveReaderLegacy} from './host/wave-reader'
import {transcriptionCause} from './bridge/errors'
import {extractMonoWav} from './audio'
const failure=(cause:unknown)=>HostFailure.make({operation:'cloud-host',legacyMessage:cause instanceof Error?cause.message:String(cause),cause})
const audio=Layer.succeed(Audio,{extract:input=>Effect.tryPromise({try:()=>extractMonoWav(input),catch:failure}),readPcm:()=>Effect.die('Cloud does not use the general PCM reader')})
const services=layer.pipe(Layer.provide(CloudFileIOLegacy),Layer.provide(TranscriptionFilesLegacyAsync),Layer.provide(TranscriptionIdsLegacy),Layer.provide(BinaryWaveReaderLegacy),Layer.provide(audio),Layer.provide(NodePath.layer))
const runtime=ManagedRuntime.make(Layer.merge(services,Layer.succeed(Scheduler.PreventSchedulerYield,true)))

let owner: typeof CloudTranscription.Service | undefined
export const getCloudRunnerOwner=()=>(owner ??=runLegacySync(runtime, CloudTranscription, transcriptionCause))
export const cloudRunnerLayer=Layer.effect(CloudTranscription)(Effect.sync(getCloudRunnerOwner))
export const runCloudOwner=<A,E>(effect: Effect.Effect<A,E>): Promise<A> =>
 runLegacyPromise(runtime, effect, transcriptionCause)
