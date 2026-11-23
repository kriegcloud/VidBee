/**
 * Re-exports the frozen downloads census. Schema objects live in the shared contract modules and keep the `shared/Downloads.model` identity.
 *
 * **Example** (Import the frozen downloads group)
 *
 * ```ts
 * import { DownloadsRpcs } from "./Downloads.rpc.js"
 * void DownloadsRpcs
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */

/**
 * Browser-cookie procedures from the same census, in declaration order.
 *
 * **Example** (Import the browser-cookie group)
 *
 * ```ts
 * import { BrowserCookiesRpcs } from "./Downloads.rpc.js"
 * void BrowserCookiesRpcs
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export { BrowserCookiesRpcs } from "../../../../shared/BrowserCookies.rpc.js";
export * from "../../../../shared/Downloads.model.js";
export { DownloadsRpcs, procedureDependencies, streamDependencies } from "../../../../shared/Downloads.rpc.js";
/**
 * File procedures from the same census, in declaration order.
 *
 * **Example** (Import the files group)
 *
 * ```ts
 * import { FilesRpcs } from "./Downloads.rpc.js"
 * void FilesRpcs
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export { FilesRpcs } from "../../../../shared/Files.rpc.js";
/**
 * History procedures from the same census, in declaration order.
 *
 * **Example** (Import the history group)
 *
 * ```ts
 * import { HistoryRpcs } from "./Downloads.rpc.js"
 * void HistoryRpcs
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export { HistoryRpcs } from "../../../../shared/History.rpc.js";
/**
 * Player procedures from the same census, in declaration order.
 *
 * **Example** (Import the player group)
 *
 * ```ts
 * import { PlayerRpcs } from "./Downloads.rpc.js"
 * void PlayerRpcs
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export { PlayerRpcs } from "../../../../shared/Player.rpc.js";
/**
 * Share-capture procedures from the same census, in declaration order.
 *
 * **Example** (Import the share-capture group)
 *
 * ```ts
 * import { ShareCaptureRpcs } from "./Downloads.rpc.js"
 * void ShareCaptureRpcs
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export { ShareCaptureRpcs } from "../../../../shared/ShareCapture.rpc.js";
/**
 * Thumbnail procedures from the same census, in declaration order.
 *
 * **Example** (Import the thumbnail group)
 *
 * ```ts
 * import { ThumbnailRpcs } from "./Downloads.rpc.js"
 * void ThumbnailRpcs
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export { ThumbnailRpcs } from "../../../../shared/Thumbnail.rpc.js";
