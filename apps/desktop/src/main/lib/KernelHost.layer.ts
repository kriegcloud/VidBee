import * as Effect from "effect/Effect";
import { KernelHost } from "./DesktopKernel.service.js";
import { KernelFailure } from "./Kernel.errors.js";
import type { KernelAttachment } from "./DesktopKernel.service.js";
/** Owns the lazy acquisition point without acquiring a kernel during Layer construction.
 * **Example** (Describe lazy construction)
 * ```ts
 * import { makeKernelHost } from "./KernelHost.layer.js"
 * makeKernelHost.name // factory returns an Effect; the supplied creation effect stays lazy
 * ```
 * @category constructors
 * @since 0.0.0
 */
export const makeKernelHost = Effect.fnUntraced(function* (create: Effect.Effect<KernelAttachment>) {
  let attached: KernelAttachment | undefined;
  return KernelHost.of({
    initialize: Effect.suspend(() =>
      attached === undefined
        ? create.pipe(
            Effect.map((value) => {
              attached = value;
              return value.owner;
            })
          )
        : Effect.succeed(attached.owner)
    ),
    get: Effect.suspend(() =>
      attached === undefined
        ? Effect.fail(KernelFailure.make({ legacyMessage: "yt-dlp kernel service is not initialized" }))
        : Effect.succeed(attached.owner)
    ),
    stop: Effect.suspend(() =>
      attached === undefined ? Effect.void : attached.owner.stop.pipe(Effect.andThen(attached.releaseListeners))
    ),
  });
});
