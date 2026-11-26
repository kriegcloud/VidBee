import { $DesktopId } from "@vidbee/identity/packages";
import { AsrTierId, TranscriptionProvider, TranscriptionTrigger } from "@vidbee/transcription/Literal.model";
import * as Context from "effect/Context";
import * as S from "effect/Schema";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/TranscriptEnqueue.service");

/**
 * Per-file transcript request forwarded by local import. Optional settings retain
 * explicit undefined; no provider, language or model defaults are inserted here.
 *
 * **Example** (Describe an imported video)
 *
 * ```ts
 * import { ImportedTranscriptRequest } from "./TranscriptEnqueue.service.js"
 * ImportedTranscriptRequest.make({ downloadTaskId: "id", sourceFilePath: "/clip.mp4", title: "clip.mp4", trigger: "manual" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ImportedTranscriptRequest = S.Struct({
  downloadTaskId: S.String,
  sourceFilePath: S.String,
  title: S.String,
  trigger: TranscriptionTrigger,
  language: S.optional(S.String),
  asrTier: S.optional(AsrTierId),
  provider: S.optional(TranscriptionProvider),
  cloudModelId: S.optional(S.String),
}).pipe(
  $I.annoteSchema("ImportedTranscriptRequest", { description: "Transcript request for one imported local file." })
);

/**
 * Decoded per-file import request.
 * @category type-level
 * @since 0.0.0
 */
export type ImportedTranscriptRequest = typeof ImportedTranscriptRequest.Type;

/**
 * Injected transcript enqueue used inside each local-import iteration. Phase 9.3 replaces the supplier. This contract does not own the transcript host.
 *
 * **Example** (Read the transcript-enqueue contract)
 *
 * ```ts
 * import { TranscriptEnqueue } from "./TranscriptEnqueue.service.js"
 * void TranscriptEnqueue
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class TranscriptEnqueue extends Context.Service<
  TranscriptEnqueue,
  {
    readonly enqueueImported: (request: ImportedTranscriptRequest) => Effect.Effect<void, MainFailure>;
    readonly enqueueForDownload: (downloadTaskId: string) => Effect.Effect<void, MainFailure>;
  }
>()($I`TranscriptEnqueue`) {}
