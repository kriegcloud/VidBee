import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { KernelFailure } from "./Kernel.errors.js";
import type { KernelOwner } from "./KernelRuntime.service.js";

const $I = $DesktopId.create("main/lib/KernelHost.service");
/** One acquired owner plus its legacy listener cleanup, never a second state owner.
 * @category services
 * @since 0.0.0
 */
export interface KernelAttachment {
  readonly owner: typeof KernelOwner.Service;
  readonly releaseListeners: Effect.Effect<void>;
}
/** Lazy kernel attachment; a failed creation is retried, while stop retains the acquired view.
 * **Example** (Request lazy kernel acquisition)
 * ```ts
 * import { KernelHost } from "./KernelHost.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(KernelHost) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class KernelHost extends Context.Service<
  KernelHost,
  {
    readonly initialize: Effect.Effect<typeof KernelOwner.Service>;
    readonly get: Effect.Effect<typeof KernelOwner.Service, KernelFailure>;
    readonly stop: Effect.Effect<void>;
  }
>()($I`KernelHost`) {}
