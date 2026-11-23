import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/TaskQueueMigration.service");

/**
 * One-shot session and history migration. A failed attempt does not undo earlier committed work.
 *
 * **Example** (Read the migration contract)
 *
 * ```ts
 * import { TaskQueueMigration } from "./TaskQueueMigration.service.js"
 * void TaskQueueMigration
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class TaskQueueMigration extends Context.Service<
  TaskQueueMigration,
  {
    readonly migrate: Effect.Effect<void, MainFailure>;
  }
>()($I`TaskQueueMigration`) {}
