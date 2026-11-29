import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { Task, TaskCreationMetadata } from "@vidbee/task-queue/Task.model";
import type { AsrTierId, GpuKind, ModelGroup, ModelRole, SpeakerCount } from "@vidbee/transcription/Literal.model";
import type {
  ModelFileSpec,
  ModelPrepStatus,
  ModelStatus as NativeModelStatus,
} from "@vidbee/transcription/Model.model";
import type { EnsureReadyOptions } from "@vidbee/transcription/ModelFiles.model";
import type { PipelineResult, PipelineSegment } from "@vidbee/transcription/Pipeline.model";
import type { TranscriptCommit } from "@vidbee/transcription/Store.model";
import type { InsertTranscriptSegmentInput, TranscriptSegmentPatch } from "@vidbee/transcription/Transcript.model";
import type { InlineExecutionInput } from "@vidbee/transcription/TranscriptionExecutor.model";
import type { InlineExecutionSink } from "@vidbee/transcription/TranscriptionExecutor.service";
import type { TranscriptStore } from "@vidbee/transcription/TranscriptStore.service";
import type * as Effect from "effect/Effect";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type * as Stream from "effect/Stream";
import type * as M from "../../shared/Transcript.model.js";
import type { TranscriptRpcs } from "../../shared/Transcript.rpc.js";
import type { MainFailure } from "./DesktopTranscript.errors.js";

const $I = $DesktopId.create("main/lib/DesktopTranscript.service");

type Rpcs = RpcGroup.Rpcs<typeof TranscriptRpcs>;
type UnaryTag = Exclude<Rpcs["_tag"], `Transcript.Watch${string}`>;
type CompletionValue<C> = C extends { readonly exit: infer X }
  ? Extract<X, { readonly _tag: "Success" }> extends { readonly value: infer A }
    ? A
    : never
  : never;
type Operation<A> = Effect.Effect<A, MainFailure>;

/**
 * Renderer-facing operations with transport metadata removed before delegation.
 *
 * @category models
 * @since 0.0.0
 */
export type Application = {
  readonly [K in UnaryTag]: (
    input: Omit<Rpc.Payload<Rpc.ExtractTag<Rpcs, K>>, "token" | "dependencies">
  ) => Operation<CompletionValue<Rpc.Success<Rpc.ExtractTag<Rpcs, K>>>>;
};

type StoreOperations = TranscriptStore["Service"];
// Historical facade inputs allow omission but do not declare own undefined fields.
type LegacyOptionalFields<A> = { [K in keyof A]: Exclude<A[K], undefined> };
type LegacyCommitInput = LegacyOptionalFields<Omit<TranscriptCommit, "result">> & {
  readonly result: LegacyOptionalFields<Omit<PipelineResult, "segments">> & {
    readonly segments: LegacyOptionalFields<PipelineSegment>[];
  };
};
type LegacyStoreOperations = Omit<
  StoreOperations,
  "commitCloudObserved" | "commit" | "updateSegment" | "insertSegment"
> & {
  readonly commit: (input: LegacyCommitInput) => ReturnType<StoreOperations["commit"]>;
  readonly updateSegment: (
    id: string,
    segmentId: string,
    patch: LegacyOptionalFields<TranscriptSegmentPatch>
  ) => ReturnType<StoreOperations["updateSegment"]>;
  readonly insertSegment: (
    id: string,
    input: LegacyOptionalFields<InsertTranscriptSegmentInput>
  ) => ReturnType<StoreOperations["insertSegment"]>;
};

/**
 * Attached synchronous store surface over the same acquired package owner.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptStoreHandle = {
  readonly [K in keyof LegacyStoreOperations]: LegacyStoreOperations[K] extends (...args: infer Args) => infer R
    ? (...args: Args) => Effect.Success<R>
    : () => Effect.Success<LegacyStoreOperations[K]>;
};

/**
 * Attached model-manager surface, including subscriptions and default-bearing calls.
 *
 * @category models
 * @since 0.0.0
 */
export interface ModelManagerHandle {
  readonly cancelDownload: (tier: AsrTierId) => NativeModelStatus;
  readonly ensureReady: (options?: LegacyOptionalFields<EnsureReadyOptions>) => Promise<NativeModelStatus>;
  readonly ensureReadyAllowCancel: (options?: LegacyOptionalFields<EnsureReadyOptions>) => Promise<NativeModelStatus>;
  readonly incompleteModelIssue: (tier?: AsrTierId) => string | null;
  readonly modelsDir: string;
  readonly pathById: (id: string) => string | null;
  readonly pathByRole: (role: ModelRole, tier?: AsrTierId) => string | null;
  readonly pathFor: (spec: Pick<ModelFileSpec, "fileName">) => string;
  readonly redownload: () => Promise<NativeModelStatus>;
  readonly removeTier: (tier: AsrTierId) => NativeModelStatus;
  readonly status: (groups?: readonly ModelGroup[], tiers?: readonly AsrTierId[]) => NativeModelStatus;
  readonly subscribe: (listener: (status: NativeModelStatus) => void) => () => void;
}

/**
 * Explicit-output export arbitration uses the caller's cancellation signal.
 *
 * @category models
 * @since 0.0.0
 */
export interface ExportOptions {
  readonly outputPath: string;
  readonly signal: AbortSignal;
}

/**
 * A fresh cloud result can carry a language value accepted by the old HTTP path.
 *
 * @category models
 * @since 0.0.0
 */
export interface CloudExecutionResult {
  readonly _tag: "CloudObserved";
  readonly cleanup?: Operation<void> | undefined;
  readonly durationMs: number;
  readonly result: M.CloudObservedPipeline;
}

/**
 * Desktop application operations for the 26 unary transcript procedures.
 *
 * **Example** (Reference the DesktopTranscript service)
 *
 * ```ts
 * import { DesktopTranscript } from "./DesktopTranscript.service.js"
 * void DesktopTranscript
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopTranscript extends Context.Service<DesktopTranscript, Application>()($I`DesktopTranscript`) {}

/**
 * Main-only transcript selection, content, lifecycle, publication and borrowed-owner operations.
 *
 * **Example** (Reference the TranscriptHost service)
 *
 * ```ts
 * import { TranscriptHost } from "./DesktopTranscript.service.js"
 * void TranscriptHost
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class TranscriptHost extends Context.Service<
  TranscriptHost,
  {
    readonly startTranscriptionForDownload: (
      downloadTaskId: string,
      force?: boolean,
      asrTier?: AsrTierId,
      speakerCount?: SpeakerCount,
      creation?: TaskCreationMetadata
    ) => Operation<M.Detail>;
    readonly readTranscriptDetail: (downloadTaskId: string) => Operation<M.Detail>;
    readonly getTranscriptSnapshot: (downloadTaskId: string) => Operation<M.Detail>;
    readonly readTranscriptPlaybackCues: (downloadTaskId: string) => Operation<M.Cues | null>;
    readonly readTranscriptSourceCues: (downloadTaskId: string, key: string) => Operation<M.SourceCues>;
    readonly getTranscriptStatusMap: Operation<Record<string, M.Status>>;
    readonly getTranscriptPartials: (downloadTaskId: string) => Operation<PipelineSegment[]>;
    readonly emptyTranscriptSnapshot: (downloadTaskId: string) => Operation<M.Detail>;
    readonly overlayCaptionSpeakersIfNeeded: (downloadTaskId: string) => Operation<boolean>;
    readonly importCaptionsForFinishedDownload: (downloadTaskId: string, sourceFilePath: string) => Operation<boolean>;
    readonly selectTranscriptSource: (downloadTaskId: string, key: string) => Operation<M.Detail>;
    readonly retryTranscription: (downloadTaskId: string) => Operation<M.Detail>;
    readonly cancelTranscription: (downloadTaskId: string) => Operation<M.Detail>;
    readonly upgradeAndRetranscribe: (downloadTaskId: string, tier: AsrTierId) => Operation<M.Detail>;
    readonly rediarizeTranscription: (downloadTaskId: string, speakerCount: SpeakerCount) => Operation<M.Detail>;
    readonly importLocalMediaForTranscription: (paths: string[]) => Operation<M.ImportResult>;
    readonly updateTranscriptSegment: (
      downloadTaskId: string,
      segmentId: string,
      patch: TranscriptSegmentPatch
    ) => Operation<M.Detail>;
    readonly deleteTranscriptSegments: (downloadTaskId: string, segmentIds: string[]) => Operation<M.Detail>;
    readonly insertTranscriptSegment: (
      downloadTaskId: string,
      input: InsertTranscriptSegmentInput
    ) => Operation<{ readonly segmentId: string; readonly snapshot: M.Detail }>;
    readonly deleteTranscriptsForDownload: (downloadTaskId: string) => Operation<void>;
    readonly getTranscriptStore: Operation<TranscriptStoreHandle>;
    readonly getModelManager: Operation<ModelManagerHandle>;
    readonly resolveTranscriptionWorkerScript: Operation<string>;
    readonly resolveTranscriptionBackend: Operation<"sherpa" | "fake">;
    readonly preferredCaptionLanguages: (language?: string) => Operation<string[]>;
    readonly readActiveAsrTier: Operation<AsrTierId>;
    readonly readUiLanguage: Operation<string>;
    readonly startAutoTranscription: Operation<void>;
    readonly stopAutoTranscription: Operation<void>;
    readonly startHostGpuProbe: Operation<void>;
    readonly flushDeferredAutoTranscriptions: Operation<void>;
    readonly startIdleMinimalModelFill: Operation<void>;
    readonly resolveTranscriptionGpuKinds: Operation<readonly GpuKind[]>;
    readonly broadcastTranscriptPartials: (downloadTaskId: string, segments: PipelineSegment[]) => Operation<void>;
    readonly broadcastTranscript: (snapshot: M.Detail) => Operation<void>;
    readonly broadcastTranscriptForDownload: (downloadTaskId: string) => Operation<void>;
    readonly subscribeTranscriptBroadcasts: Operation<void>;
  }
>()($I`TranscriptHost`) {}

/**
 * Main-only ASR model status, tier admission and waiting over the existing queue.
 *
 * **Example** (Reference the AsrModelTasks service)
 *
 * ```ts
 * import { AsrModelTasks } from "./DesktopTranscript.service.js"
 * void AsrModelTasks
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class AsrModelTasks extends Context.Service<
  AsrModelTasks,
  {
    readonly getTranscriptionModelStatus: Operation<M.ModelStatus>;
    readonly redownloadTranscriptionModels: Operation<M.ModelStatus>;
    readonly ensureAsrTier: (tier: AsrTierId) => Operation<M.ModelStatus>;
    readonly setActiveAsrTier: (tier: AsrTierId) => Operation<M.ModelStatus>;
    readonly deleteAsrTier: (tier: AsrTierId) => Operation<M.ModelStatus>;
    readonly cancelAsrTier: (tier: AsrTierId) => Operation<M.ModelStatus>;
    readonly readTranscriptionModelPrep: Operation<ModelPrepStatus>;
    readonly listAsrModelTasks: (tier?: AsrTierId) => Operation<Readonly<Task>[]>;
    readonly enqueueAsrModelDownload: (
      tier: string,
      creation?: TaskCreationMetadata
    ) => Operation<{ readonly created: boolean; readonly task: Readonly<Task> }>;
    readonly waitForAsrModelTask: (id: string) => Operation<void>;
  }
>()($I`AsrModelTasks`) {}

/**
 * Main-only export with interactive and explicit-output calls sharing global cancellation.
 *
 * **Example** (Reference the VideoSubtitleExport service)
 *
 * ```ts
 * import { VideoSubtitleExport } from "./DesktopTranscript.service.js"
 * void VideoSubtitleExport
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class VideoSubtitleExport extends Context.Service<
  VideoSubtitleExport,
  {
    readonly exportVideoWithSubtitles: (
      input: Pick<M.ExportInput, "defaultFileName" | "mode" | "sourcePath" | "subtitleText">,
      options?: ExportOptions
    ) => Operation<M.ExportResult>;
    readonly cancelVideoSubtitleExport: Operation<void>;
  }
>()($I`VideoSubtitleExport`) {}

/**
 * Main-only catalog and native recognition with caller cancellation and the package execution sink.
 *
 * **Example** (Reference the DesktopCloudTranscription service)
 *
 * ```ts
 * import { DesktopCloudTranscription } from "./DesktopTranscript.service.js"
 * void DesktopCloudTranscription
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopCloudTranscription extends Context.Service<
  DesktopCloudTranscription,
  {
    readonly loadCloudTranscriptionModels: Operation<M.CloudCatalog>;
    readonly runDesktopCloudTranscription: (
      input: Pick<InlineExecutionInput, "taskId" | "sourceFilePath" | "modelId" | "signal">,
      sink: InlineExecutionSink
    ) => Operation<CloudExecutionResult>;
  }
>()($I`DesktopCloudTranscription`) {}

/**
 * Application stream values supplied to the single foundation delivery owner.
 *
 * **Example** (Reference the TranscriptEvents service)
 *
 * ```ts
 * import { TranscriptEvents } from "./DesktopTranscript.service.js"
 * void TranscriptEvents
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class TranscriptEvents extends Context.Service<
  TranscriptEvents,
  {
    readonly changes: Stream.Stream<M.Changes, MainFailure>;
    readonly models: Stream.Stream<ModelPrepStatus, MainFailure>;
    readonly exportProgress: Stream.Stream<M.ExportProgress, MainFailure>;
  }
>()($I`TranscriptEvents`) {}

/**
 * Reads and edits forwarded to the acquired native transcript store.
 *
 * **Example** (Reference the TranscriptContent service)
 *
 * ```ts
 * import { TranscriptContent } from "./DesktopTranscript.service.js"
 * void TranscriptContent
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class TranscriptContent extends Context.Service<
  TranscriptContent,
  Pick<
    StoreOperations,
    | "listHeads"
    | "listHeadsForDownload"
    | "getById"
    | "listPlaybackCues"
    | "activate"
    | "updateSegment"
    | "deleteSegments"
    | "insertSegment"
  >
>()($I`TranscriptContent`) {}
