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

import { resolveStartupDownloadPath } from '../download-path-policy.js'
import { SurfacedDownloadStatus, shouldSurfaceQueuedDownload } from '../download-queue-events.js'
import {
  applyAutoVideoDownloadPath,
  resolveAutoVideoDownloadPath,
  sanitizeFolderName
} from '../path-resolver.js'

export {
  applyAutoVideoDownloadPath,
  resolveAutoVideoDownloadPath,
  resolveStartupDownloadPath,
  SurfacedDownloadStatus,
  sanitizeFolderName,
  shouldSurfaceQueuedDownload
}
