import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { OriginalFailure } from "./OriginalFailure.errors.js";

const $I = $DesktopId.create("main/lib/TranscriptionWorkerPath.service");

/** Resolves a packaged worker from a main bundle or a nested shared chunk.
 * **Example** (Resolve the speech worker beside the bundle)
 * ```ts
 * import { TranscriptionWorkerPath } from "./TranscriptionWorkerPath.service.js"
 * export const worker = TranscriptionWorkerPath.use(host => host.resolve("/app/out/main", "transcription-worker"))
 * ```
 * @category services
 * @since 0.0.0
 */
export class TranscriptionWorkerPath extends Context.Service<
  TranscriptionWorkerPath,
  { readonly resolve: (moduleDir: string, name: string) => Effect.Effect<string, OriginalFailure> }
>()($I`TranscriptionWorkerPath`) {}
