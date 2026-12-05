import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { InstagramProfileInspector } from "@vidbee/downloader-core/instagram-profile";
import type { SourceAdmission } from "@vidbee/task-queue/SourceAdmission.service";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type * as Effect from "effect/Effect";
import type { RawProfileStops } from "./DesktopQueueHost.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DesktopQueueHost.service");

/**
 * Stop handle for a dedicated profile owner. Command and download operations stay on `Downloads`.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface DedicatedProfileOwner {
  readonly stop: Effect.Effect<void, MainFailure>;
}
/**
 * One lazy queue host. Admission is the strict shared owner, not a second constructed source lock.
 *
 * **Example** (Read the queue-host contract)
 *
 * ```ts
 * import { DesktopQueueHost } from "./DesktopQueueHost.service.js"
 * void DesktopQueueHost
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueHost extends Context.Service<
  DesktopQueueHost,
  {
    readonly queue: Effect.Effect<TaskQueueShape, MainFailure>;
    readonly admission: Effect.Effect<SourceAdmission["Service"], MainFailure>;
    readonly downloadDir: Effect.Effect<string, MainFailure>;
    readonly fanslyProfiles: Effect.Effect<DedicatedProfileOwner, MainFailure>;
    readonly onlyFansProfiles: Effect.Effect<DedicatedProfileOwner, MainFailure>;
    readonly instagramProfiles: Effect.Effect<InstagramProfileInspector["Service"], MainFailure>;
    readonly start: Effect.Effect<void, MainFailure>;
    readonly sealStart: Effect.Effect<boolean>;
    readonly prepareStop: Effect.Effect<void, MainFailure>;
    readonly stop: Effect.Effect<void, MainFailure>;
    readonly stopAfterStart: Effect.Effect<void, MainFailure>;
    readonly waitReady: (signal: AbortSignal) => Effect.Effect<void, MainFailure>;
    readonly persistent: Effect.Effect<boolean>;
    readonly dbPath: Effect.Effect<string | null>;
    readonly applyConcurrency: Effect.Effect<void, MainFailure>;
    readonly rawProfileStops: RawProfileStops;
    readonly stopProfileMappings: Effect.Effect<void, MainFailure>;
    readonly dispose: Effect.Effect<void, MainFailure>;
  }
>()($I`DesktopQueueHost`) {}
