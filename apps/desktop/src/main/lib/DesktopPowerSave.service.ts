import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type * as Effect from "effect/Effect";
import type * as HashSet from "effect/HashSet";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DesktopPowerSave.service");

/**
 * Active download identities held by the power-save guard. The set is a HashSet, not a duplicated JavaScript Set.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ActiveDownloadIds = HashSet.HashSet<string>;
/**
 * Prevents application suspension while admitted downloads are active and returns a cleanup that releases the blocker.
 *
 * **Example** (Read the power-save contract)
 *
 * ```ts
 * import { DesktopPowerSave } from "./DesktopPowerSave.service.js"
 * void DesktopPowerSave
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopPowerSave extends Context.Service<
  DesktopPowerSave,
  {
    readonly readActive: (queue: TaskQueueShape) => Effect.Effect<ActiveDownloadIds, MainFailure>;
    readonly startGuard: (
      queue: TaskQueueShape,
      blocker: {
        readonly start: Effect.Effect<void, MainFailure>;
        readonly stop: Effect.Effect<void, MainFailure>;
      }
    ) => Effect.Effect<() => void, MainFailure>;
  }
>()($I`DesktopPowerSave`) {}
