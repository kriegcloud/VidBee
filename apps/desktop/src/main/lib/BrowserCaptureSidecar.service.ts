import * as Effect from "effect/Effect";
import { KernelFailure } from "./Kernel.errors.js";
import type { BundledResourcesHost } from "./BundledResources.service.js";
/** Probes both historical sidecar locations in order using supplied synchronous primitives.
 * **Example** (Find a colocated sidecar)
 * ```ts
 * import * as A from "effect/Array"
 * import { resolveBrowserCaptureSidecarScript } from "./BrowserCaptureSidecar.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(resolveBrowserCaptureSidecarScript("/app", { join: (...parts) => A.join(parts, "/"), exists: () => true })) // => true
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const resolveBrowserCaptureSidecarScript = Effect.fnUntraced(function* (
  moduleDir: string,
  host: Pick<BundledResourcesHost, "join" | "exists">
) {
  const candidates = [
    host.join(moduleDir, "browser-capture-sidecar.js"),
    host.join(moduleDir, "../browser-capture-sidecar.js"),
  ];
  for (const candidate of candidates) if (host.exists(candidate)) return candidate;
  return yield* KernelFailure.make({
    legacyMessage: `Browser-capture sidecar bundle not found in ${moduleDir}; rebuild the desktop app`,
  });
});
