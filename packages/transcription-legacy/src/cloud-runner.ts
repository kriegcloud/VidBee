import * as Core from '@vidbee/transcription/cloud-runner'
import {attachCloudRunner} from './attachments'
import type {CloudTranscriptionResult} from './cloud'
import type {PipelineResult,PipelineSegment,TranscriptionStage} from './types'
import {getCloudRunnerOwner,runCloudOwner} from './cloud-runner-owner'
export interface CloudTranscriptionRunInput {accountId:string;taskId:string;sourceFilePath:string;modelId:string;ffmpegPath:string;workRoot:string;signal:AbortSignal;transcribe:(audio:Uint8Array,requestId:string,signal:AbortSignal)=>Promise<CloudTranscriptionResult>;onProgress:(stage:TranscriptionStage,percent:number|null)=>void;onPartial:(segment:PipelineSegment)=>void}
export function cloudClipWav(pcm:Uint8Array):Uint8Array<ArrayBuffer>{return Core.cloudClipWav(pcm)}
export function runCloudTranscription(input: CloudTranscriptionRunInput): Promise<{result:PipelineResult;durationMs:number;cleanup:()=>Promise<void>}> {
  return legacyRun(input)
}

const legacyRun = attachCloudRunner(getCloudRunnerOwner(), runCloudOwner)
