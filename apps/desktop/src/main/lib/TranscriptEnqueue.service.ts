import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/TranscriptEnqueue.service");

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
    readonly enqueueForDownload: (downloadTaskId: string) => Effect.Effect<void, MainFailure>;
  }
>()($I`TranscriptEnqueue`) {}
