import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { originalFailure } from "./OriginalFailure.errors.js";
import { resolveWorkerBundle } from "./TranscriptionWorkerPath.driver.js";
import { TranscriptionWorkerPath } from "./TranscriptionWorkerPath.service.js";
import type { WorkerBundleHost } from "./TranscriptionWorkerPath.driver.js";

/** Supplies the synchronous worker lookup to desktop transcription operations.
 * **Example** (Select the bundle lookup implementation)
 * ```ts
 * import { layer } from "./TranscriptionWorkerPath.layer.js"
 * void layer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const layer = (host: WorkerBundleHost) =>
  Layer.succeed(TranscriptionWorkerPath)({
    resolve: Effect.fn("TranscriptionWorkerPath.resolve")((moduleDir: string, name: string) =>
      Effect.try({
        try: () => resolveWorkerBundle({ moduleDir, name }, host),
        catch: (original) =>
          originalFailure({
            operation: "resolveWorkerBundle",
            original,
            legacyMessage: original instanceof Error ? original.message : String(original),
          }),
      })
    ),
  });
