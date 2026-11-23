import * as Layer from "effect/Layer";
import { KernelOwner } from "./KernelRuntime.service.js";
import { makeKernel } from "./ytdlp-kernel-service.js";
/** Acquires one state owner using the explicitly supplied runtime/files/http/process primitives.
 * **Example** (Inspect the owner layer)
 * ```ts
 * import { desktopKernelLayer } from "./DesktopKernel.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(desktopKernelLayer) // => true
 * ```
 * @category layers
 * @since 0.0.0
 */
export const desktopKernelLayer = Layer.effect(KernelOwner, makeKernel());
