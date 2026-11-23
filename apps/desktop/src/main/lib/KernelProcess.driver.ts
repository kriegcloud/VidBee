import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { KernelProcess, KernelRuntime } from "./KernelRuntime.service.js";
import { OriginalFailure } from "./OriginalFailure.errors.js";
import type { KernelCommandResultInput } from "./Kernel.model.js";
import type { KernelCommandOptions } from "./KernelRuntime.service.js";
/** Adapts an explicitly supplied command primitive (including independent test hosts).
 * **Example** (Describe a supplied primitive)
 * ```ts
 * import { kernelProcessFromPrimitive } from "./KernelProcess.driver.js"
 * kernelProcessFromPrimitive.name // => "kernelProcessFromPrimitive"
 * ```
 * @category layers
 * @since 0.0.0
 */
export const kernelProcessFromPrimitive = (
  run: (file: string, args: ReadonlyArray<string>, options: KernelCommandOptions) => Promise<KernelCommandResultInput>
) =>
  Layer.effect(
    KernelProcess,
    Effect.map(KernelRuntime, (host) => ({
      run: Effect.fn("KernelProcess.supplied")(
        (file: string, args: ReadonlyArray<string>, options: KernelCommandOptions) =>
          Effect.tryPromise({
            try: () => run(file, args, options),
            catch: (original) =>
              OriginalFailure.make({ operation: "command", original, legacyMessage: host.format(original, false) }),
          })
      ),
    }))
  );
