import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as P from "effect/Predicate";
/** Qualified synchronous path and existence observations supplied by composition.
 * @category services
 * @since 0.0.0
 */
export interface BundledResourcesHost {
  readonly cwd: () => string;
  readonly exists: (path: string) => boolean;
  readonly join: (...parts: ReadonlyArray<string>) => string;
  readonly resourcesPath: () => string;
}
/** Resolves the first candidate containing every requested asset, preserving probe order.
 * **Example** (Resolve an explicit resource root)
 * ```ts
 * import * as A from "effect/Array"
 * import { resolveBundledResourcesPath } from "./BundledResources.service.js"
 * resolveBundledResourcesPath([], { cwd: () => "/app", resourcesPath: () => "", join: (...parts) => A.join(parts, "/"), exists: () => true }) // => "/app/resources"
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const resolveBundledResourcesPath: {
  (required: ReadonlyArray<string>, host: BundledResourcesHost): string;
  (host: BundledResourcesHost): (required: ReadonlyArray<string>) => string;
} = dual(2, (required: ReadonlyArray<string>, host: BundledResourcesHost): string => {
  const development = host.join(host.cwd(), "resources");
  const candidates = [development];
  if (P.isTruthy(host.resourcesPath()))
    candidates.push(
      host.resourcesPath(),
      host.join(host.resourcesPath(), "app.asar.unpacked", "resources"),
      host.join(host.resourcesPath(), "resources")
    );
  for (const candidate of candidates)
    if (A.every(required, (relative) => host.exists(host.join(candidate, relative)))) return candidate;
  const resources = host.resourcesPath();
  return P.isTruthy(resources) ? resources : development;
});
/** Tests the vendored marker using explicit path observations.
 * **Example** (Observe a marker)
 * ```ts
 * import * as A from "effect/Array"
 * import { isVendoredYtDlpBuild } from "./BundledResources.service.js"
 * isVendoredYtDlpBuild("/bundle", { join: (...parts) => A.join(parts, "/"), exists: path => path === "/bundle/.ytdlp-vendored" }) // => true
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const isVendoredYtDlpBuild: {
  (root: string, host: Pick<BundledResourcesHost, "join" | "exists">): boolean;
  (host: Pick<BundledResourcesHost, "join" | "exists">): (root: string) => boolean;
} = dual(2, (root: string, host: Pick<BundledResourcesHost, "join" | "exists">) =>
  host.exists(host.join(root, ".ytdlp-vendored"))
);
