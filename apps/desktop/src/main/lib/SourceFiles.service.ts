import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { Task } from "@vidbee/task-queue/Task.model";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/SourceFiles.service");

/**
 * Resolves the one audio or video file for a task. Collections and image-only posts stay null.
 *
 * **Example** (Read the source-file contract)
 *
 * ```ts
 * import { SourceFiles } from "./SourceFiles.service.js"
 * void SourceFiles
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SourceFiles extends Context.Service<
  SourceFiles,
  {
    readonly resolve: (task: Task) => Effect.Effect<string | null, MainFailure>;
  }
>()($I`SourceFiles`) {}
