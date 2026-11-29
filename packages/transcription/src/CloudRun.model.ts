import * as S from "effect/Schema";
import { PipelineResult } from "./Pipeline.model.js";

/**
 * Consumed fields of a fresh cloud clip response, with service metadata retained.
 *
 * **Example** (Accept an omitted audio duration)
 * ```ts
 * import * as S from "effect/Schema"
 * import { CloudAccepted } from "@vidbee/transcription/CloudRun.model"
 * S.is(CloudAccepted)({ requestId: "clip", modelId: "model", text: "One", credits: 0 })
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const CloudAccepted = S.StructWithRest(
  S.Struct({ requestId: S.String, modelId: S.String, text: S.String, credits: S.Finite }),
  [S.Record(S.String, S.Unknown)]
).annotate({
  identifier: "@vidbee/transcription/CloudRun.model/CloudAccepted",
  description: "Fresh paid clip with required consumed fields and retained metadata.",
});
/** Fresh cloud response after consumed-field validation. @category models @since 0.0.0 */
export type CloudAccepted = typeof CloudAccepted.Type;

/**
 * Cloud pipeline output retains the unchecked language read from a paid clip.
 *
 * **Example** (Construct an observed pipeline result)
 * ```ts
 * import { CloudObservedPipeline } from "@vidbee/transcription/CloudRun.model"
 * CloudObservedPipeline.make({
 *   resultKind: "no-speech", language: undefined, modelVersion: "cloud:model",
 *   asrTier: "cloud:model", sourceKind: "asr", speakers: [], segments: []
 * })
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const CloudObservedPipeline = S.Struct({ ...PipelineResult.fields, language: S.Unknown }).annotate({
  identifier: "@vidbee/transcription/CloudRun.model/CloudObservedPipeline",
  description: "Pipeline output with the original cloud language observation.",
});
/** Observed cloud pipeline result. @category models @since 0.0.0 */
export type CloudObservedPipeline = typeof CloudObservedPipeline.Type;

export const CloudRunInput = S.Struct({
  accountId: S.String,
  taskId: S.String,
  sourceFilePath: S.String,
  modelId: S.String,
  ffmpegPath: S.String,
  workRoot: S.String,
  signal: S.instanceOf(AbortSignal),
});
export type CloudRunInput = typeof CloudRunInput.Type;
export const CloudClipBounds = S.Struct({ start: S.Unknown, end: S.Unknown });
export const CloudSavedClip = S.StructWithRest(
  S.Struct({
    start: S.Finite,
    end: S.Finite,
    requestId: S.mutableKey(S.String),
    result: S.Unknown.pipe(S.optional, S.mutableKey),
  }),
  [S.Record(S.String, S.Unknown)]
);
export type CloudSavedClip = typeof CloudSavedClip.Type;
export const CloudSavedResult = S.StructWithRest(
  S.Struct({ text: S.String, language: S.String.pipe(S.NullOr, S.optional) }),
  [S.Record(S.String, S.Unknown)]
);
export const CloudProgressEnvelope = S.StructWithRest(S.Struct({ accountId: S.Unknown, clips: S.Unknown }), [
  S.Record(S.String, S.Unknown),
]);
