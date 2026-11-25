import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";

const $I = $DesktopId.create("main/lib/download-queue-events");

/**
 * Task statuses whose next admission should surface as a fresh active row.
 *
 * **Example** (Inspect the surfaced statuses)
 *
 * ```ts
 * import { SurfacedDownloadStatus } from "./download-queue-events.js";
 * SurfacedDownloadStatus.literals[0] === "failed";
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SurfacedDownloadStatus = LiteralKit(["failed", "cancelled"]).pipe(
  $I.annoteSchema("SurfacedDownloadStatus", {
    description: "Statuses that precede a fresh queue row on the next admission.",
  })
);

type PriorStatus = string | null;

/**
 * Fresh adds and manual retries from failed/cancelled should appear as active queue rows. Resume from paused stays on the existing row.
 *
 * **Example** (Surface a new row after failure)
 *
 * ```ts
 * import { shouldSurfaceQueuedDownload } from "./download-queue-events.js";
 * export const surface = shouldSurfaceQueuedDownload("failed");
 * surface === true;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldSurfaceQueuedDownload = (from: PriorStatus): boolean => {
  const status = from;
  return status === null || from === "failed" || from === "cancelled";
};
