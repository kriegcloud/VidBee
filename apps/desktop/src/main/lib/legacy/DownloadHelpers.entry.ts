/**
 * Compatibility exports for clock- or default-bearing download helpers after strict ports.
 *
 * **Example** (The module exports the strict path resolver)
 *
 * ```ts
 * import { applyAutoVideoDownloadPath } from "../path-resolver.js";
 * export { applyAutoVideoDownloadPath };
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */

// biome-ignore lint/performance/noBarrelFile: Legacy entry re-exports strict helpers under one import surface.
export { resolveStartupDownloadPath } from '../download-path-policy.js'
export { SurfacedDownloadStatus, shouldSurfaceQueuedDownload } from '../download-queue-events.js'
export {
  applyAutoVideoDownloadPath,
  resolveAutoVideoDownloadPath,
  sanitizeFolderName
} from '../path-resolver.js'
