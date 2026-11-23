import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { Task, TaskCreationMetadata } from "@vidbee/task-queue/Task.model";
import type * as Effect from "effect/Effect";
import type { DownloadHistoryItem, DownloadItem, DownloadProgress } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DownloadProjection.service");

/**
 * Projects one queue task into the observation models. Source-file lookup is injected by the implementation lane.
 *
 * **Example** (Read the projection contract)
 *
 * ```ts
 * import { DownloadProjection } from "./DownloadProjection.service.js"
 * void DownloadProjection
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DownloadProjection extends Context.Service<
  DownloadProjection,
  {
    readonly readCreation: (task: Task) => Effect.Effect<TaskCreationMetadata, MainFailure>;
    readonly projectActive: (task: Task) => Effect.Effect<DownloadItem, MainFailure>;
    readonly projectHistory: (task: Task) => Effect.Effect<DownloadHistoryItem | null, MainFailure>;
    readonly projectProgress: (task: Task) => Effect.Effect<DownloadProgress | undefined, MainFailure>;
  }
>()($I`DownloadProjection`) {}
