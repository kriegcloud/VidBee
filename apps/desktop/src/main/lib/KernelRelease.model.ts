import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Str from "effect/String";
import { KernelFailure } from "./Kernel.errors.js";

const HOUR_MS = 60 * 60 * 1000;
const MAX_RETRY_DELAY_MS = 24 * HOUR_MS;
/** Selects a release asset while retaining the deliberate unsupported-platform failure.
 * **Example** (Describe an asset selection)
 * ```ts
 * import { getYtDlpReleaseAssetName } from "./KernelRelease.model.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(getYtDlpReleaseAssetName("linux")) // => true
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const getYtDlpReleaseAssetName = Effect.fnUntraced(function* (platform: string) {
  if (platform === "win32") return "yt-dlp.exe";
  if (platform === "darwin") return "yt-dlp_macos";
  if (platform === "linux") return "yt-dlp_linux";
  return yield* KernelFailure.make({ legacyMessage: `Unsupported platform: ${platform}` });
});
/** Compares dotted numeric version parts with the original parseInt and zero-padding rules.
 * **Example** (Compare versions)
 * ```ts
 * import { compareYtDlpVersions } from "./KernelRelease.model.js"
 * compareYtDlpVersions("2026.08", "2026.09") // => -1
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const compareYtDlpVersions: {
  (left: string, right: string): number;
  (right: string): (left: string) => number;
} = dual(2, (left: string, right: string): number => {
  const parts = (version: string) =>
    A.map(Str.split(version, "."), (part) => {
      const value = Number.parseInt(part, 10);
      return Number.isFinite(value) ? value : 0;
    });
  const a = parts(left);
  const b = parts(right);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
});
/** Retains one-based exponential retry backoff, including its saturation point.
 * **Example** (Inspect the first retry)
 * ```ts
 * import { getRetryDelayMs } from "./KernelRelease.model.js"
 * getRetryDelayMs(1) // => 3600000
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const getRetryDelayMs = (failureCount: number): number => {
  const exponent = Math.max(0, Math.floor(failureCount) - 1);
  return exponent >= 4 ? MAX_RETRY_DELAY_MS : Math.min(2 ** exponent * HOUR_MS, MAX_RETRY_DELAY_MS);
};
/** Qualified path operations supplied by the platform composition.
 * @category services
 * @since 0.0.0
 */
export interface KernelPathHost {
  readonly isAbsolute: (path: string) => boolean;
  readonly relative: (root: string, target: string) => string;
  readonly resolve: (...parts: ReadonlyArray<string>) => string;
}
/** Resolves only relative paths lexically contained in the kernel root.
 * **Example** (Use explicit path primitives)
 * ```ts
 * import * as A from "effect/Array"
 * import { resolveKernelRelativePath } from "./KernelRelease.model.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(resolveKernelRelativePath("/root", "file", { resolve: (...parts) => A.join(parts, "/"), relative: () => "file", isAbsolute: () => false })) // => true
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const resolveKernelRelativePath = Effect.fnUntraced(function* (
  root: string,
  relative: string,
  host: KernelPathHost
) {
  if (host.isAbsolute(relative))
    return yield* KernelFailure.make({ legacyMessage: "Kernel state must contain a relative path" });
  const resolvedRoot = host.resolve(root);
  const resolved = host.resolve(resolvedRoot, relative);
  const fromRoot = host.relative(resolvedRoot, resolved);
  if (Str.startsWith("..")(fromRoot) || host.isAbsolute(fromRoot))
    return yield* KernelFailure.make({ legacyMessage: "Kernel state path resolves outside kernel root" });
  return resolved;
});
