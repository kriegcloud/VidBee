import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { ExecutorContext, ExecutorFinishEvent, ExecutorSpawnEvent } from "@vidbee/task-queue/Executor.model";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./DesktopTranscript.errors.js";
import type { SubtitleDownloadResult, SubtitleOptions } from "./SubtitleDownload.model.js";

const $I = $DesktopId.create("main/lib/SubtitleDownload.service");

/** Extract and publish one subtitle file with exclusive creation.
 * **Example** (Download captions with a caller-owned signal)
 * ```ts
 * import { SubtitleDownload } from "./SubtitleDownload.service.js"
 * export const download = (signal: AbortSignal) =>
 *   SubtitleDownload.use(owner => owner.download("https://example.org/video", { format: "srt" }, signal))
 * ```
 * @category services
 * @since 0.0.0
 */
export class SubtitleDownload extends Context.Service<
  SubtitleDownload,
  {
    readonly download: (
      url: string,
      options: SubtitleOptions,
      signal: AbortSignal
    ) => Effect.Effect<SubtitleDownloadResult, MainFailure>;
  }
>()($I`SubtitleDownload`) {}

/** Execute one durable queue attempt, using synchronous callbacks to journal the extractor and publish the outcome.
 * **Example** (Supply a queue event sink)
 * ```ts
 * import { SubtitleDownloadExecutorService } from "./SubtitleDownload.service.js"
 * export const execute = SubtitleDownloadExecutorService.use(owner => owner.execute)
 * ```
 * @category services
 * @since 0.0.0
 */
export class SubtitleDownloadExecutorService extends Context.Service<
  SubtitleDownloadExecutorService,
  {
    readonly execute: (
      context: ExecutorContext,
      events: {
        readonly onSpawn: (event: ExecutorSpawnEvent) => void;
        readonly onFinish: (event: ExecutorFinishEvent) => void;
      },
      signal: AbortSignal
    ) => Effect.Effect<void, MainFailure>;
  }
>()($I`SubtitleDownloadExecutorService`) {}
