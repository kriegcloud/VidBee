import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { OriginalFailure } from "./OriginalFailure.errors.js";

const $I = $DesktopId.create("main/lib/TranscriptionWorkerPath.service");

/** Resolves a packaged worker from a main bundle or a nested shared chunk.
 * @category services
 * @since 0.0.0
 */
export class TranscriptionWorkerPath extends Context.Service<
  TranscriptionWorkerPath,
  { readonly resolve: (moduleDir: string, name: string) => Effect.Effect<string, OriginalFailure> }
>()($I`TranscriptionWorkerPath`) {}
