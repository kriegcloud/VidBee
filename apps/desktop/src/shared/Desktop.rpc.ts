import { AppRpcs } from "./App.rpc.js";
import { BrowserCookiesRpcs } from "./BrowserCookies.rpc.js";
import { DownloadsRpcs } from "./Downloads.rpc.js";
import { FilesRpcs } from "./Files.rpc.js";
import { HistoryRpcs } from "./History.rpc.js";
import { PlayerRpcs } from "./Player.rpc.js";
import { SettingsRpcs } from "./Settings.rpc.js";
import { ShareCaptureRpcs } from "./ShareCapture.rpc.js";
import { SubscriptionRpcs } from "./subscriptions/Subscription.rpc.js";
import { ThumbnailRpcs } from "./Thumbnail.rpc.js";
import { WindowRpcs } from "./Window.rpc.js";

/** The single mounted foundation group contains all application, settings and window procedures.
 * **Example** (Inspect complete foundation membership)
 * ```ts
 * import { DesktopRpcs } from './Desktop.rpc.js'
 * DesktopRpcs.requests.has('Settings.GetAll') // => true
 * DesktopRpcs.requests.has('Window.Close') // => true
 * ```
 * @category rpc
 * @since 0.0.0
 */
export const DesktopRpcs = SettingsRpcs.merge(AppRpcs, WindowRpcs).merge(
  DownloadsRpcs,
  HistoryRpcs,
  FilesRpcs,
  PlayerRpcs,
  ThumbnailRpcs,
  BrowserCookiesRpcs,
  ShareCaptureRpcs
);

/** Expanded production group including subscription operations.
 *
 * **Example** (Inspect subscription membership)
 *
 * ```ts
 * import { DesktopSubscriptionsRpcs } from "./Desktop.rpc.js"
 * DesktopSubscriptionsRpcs.requests.has("Subscriptions.List") // => true
 * ```
 *
 * @category rpc
 * @since 0.0.0
 */
export const DesktopSubscriptionsRpcs = DesktopRpcs.merge(SubscriptionRpcs);
