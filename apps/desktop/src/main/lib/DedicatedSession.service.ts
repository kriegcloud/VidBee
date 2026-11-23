import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DedicatedSession.service");

/**
 * Dedicated X and TikTok login session. Opening a login window publishes no download observation.
 *
 * **Example** (Read the dedicated-session contract)
 *
 * ```ts
 * import { DedicatedSession } from "./DedicatedSession.service.js"
 * void DedicatedSession
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DedicatedSession extends Context.Service<
  DedicatedSession,
  {
    readonly open: (url: string) => Effect.Effect<void, MainFailure>;
    readonly cookieArgs: (url: string) => Effect.Effect<ReadonlyArray<string> | null, MainFailure>;
  }
>()($I`DedicatedSession`) {}
