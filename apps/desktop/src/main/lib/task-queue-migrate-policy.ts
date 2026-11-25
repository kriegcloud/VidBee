import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("main/lib/task-queue-migrate-policy");

/**
 * Marker that prevents deleted legacy history rows from being resurrected at startup.
 *
 * **Example** (Address the migration marker)
 *
 * ```ts
 * import { HISTORY_MIGRATED_META_KEY } from "./task-queue-migrate-policy.js"
 * HISTORY_MIGRATED_META_KEY // => "desktop_history_migrated"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const HISTORY_MIGRATED_META_KEY = "desktop_history_migrated";

/**
 * Existing marker and current task count observed before the history import.
 *
 * **Example** (Describe an empty first boot)
 *
 * ```ts
 * import { LegacyHistoryEligibility } from "./task-queue-migrate-policy.js"
 * import * as S from "effect/Schema"
 * S.is(LegacyHistoryEligibility)({ historyMigrated: false, tasksCount: 0 }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LegacyHistoryEligibility = S.Struct({
  historyMigrated: S.Boolean,
  tasksCount: S.Finite,
}).pipe(
  $I.annoteSchema("LegacyHistoryEligibility", {
    description: "Migration marker and task count used by the first-empty-boot policy.",
  })
);

/**
 * Observations consumed by the history-import eligibility policy.
 *
 * @category type-level
 * @since 0.0.0
 */
export type LegacyHistoryEligibility = typeof LegacyHistoryEligibility.Type;

/**
 * Imports legacy history only on the first empty-tasks boot. The policy does not
 * decode or normalize the count; it preserves the existing zero comparison.
 *
 * **Example** (Prevent resurrection after deletion)
 *
 * ```ts
 * import { shouldImportLegacyHistory } from "./task-queue-migrate-policy.js"
 * shouldImportLegacyHistory({ historyMigrated: true, tasksCount: 0 }) // => false
 * shouldImportLegacyHistory({ historyMigrated: false, tasksCount: 0 }) // => true
 * ```
 *
 * @category policies
 * @since 0.0.0
 */
export const shouldImportLegacyHistory = (input: LegacyHistoryEligibility): boolean =>
  !input.historyMigrated && input.tasksCount === 0;
