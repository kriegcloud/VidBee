import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Context from "effect/Context";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type * as Effect from "effect/Effect";
import type * as HashSet from "effect/HashSet";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DesktopPowerSave.service");

/**
 * Electron blocker type the legacy guard passes to `start`.
 *
 * **Example** (Read the only blocker literal)
 *
 * ```ts
 * import { PreventAppSuspension } from "./DesktopPowerSave.service.js"
 * PreventAppSuspension.literals[0] === "prevent-app-suspension"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PreventAppSuspension = LiteralKit(["prevent-app-suspension"]).pipe(
  $I.annoteSchema("PreventAppSuspension", {
    description: "Power-save blocker type passed to the host while a download is active.",
  })
);

/**
 * Active download identities held by the power-save guard. The set is a HashSet, not a duplicated JavaScript Set.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ActiveDownloadIds = HashSet.HashSet<string>;
/**
 * Host blocker shaped like the legacy adapter. Each member stays in the `MainFailure` channel.
 *
 * @category type-level
 * @since 0.0.0
 */
export type PowerSaveBlocker = {
  readonly isStarted: (id: number) => Effect.Effect<boolean, MainFailure>;
  readonly start: (type: typeof PreventAppSuspension.Type) => Effect.Effect<number, MainFailure>;
  readonly stop: (id: number) => Effect.Effect<boolean, MainFailure>;
};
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
    readonly startGuard: (queue: TaskQueueShape, blocker: PowerSaveBlocker) => Effect.Effect<() => void, MainFailure>;
  }
>()($I`DesktopPowerSave`) {}
