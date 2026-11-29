import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import * as S from "effect/Schema";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/TaskQueueMigration.service");

/**
 * Counts committed imports and reports the legacy failure flag. A rollback flag
 * does not imply that an earlier session or standalone merge was undone.
 *
 * **Example** (Construct an early-return result)
 *
 * ```ts
 * import { MigrateResult } from "./TaskQueueMigration.service.js"
 * MigrateResult.make({ sessionImported: 0, historyImported: 0, rolledBack: false })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MigrateResult = S.Struct({
  sessionImported: S.mutableKey(S.Finite),
  historyImported: S.mutableKey(S.Finite),
  rolledBack: S.mutableKey(S.Boolean),
}).pipe($I.annoteSchema("MigrateResult", { description: "Legacy desktop migration result, including early returns." }));

/**
 * Decoded migration result.
 * @category type-level
 * @since 0.0.0
 */
export type MigrateResult = typeof MigrateResult.Type;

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
    readonly migrate: Effect.Effect<MigrateResult, MainFailure>;
  }
>()($I`TaskQueueMigration`) {}
