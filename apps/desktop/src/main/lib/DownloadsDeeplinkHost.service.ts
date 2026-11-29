import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";

const $I = $DesktopId.create("main/lib/DownloadsDeeplinkHost.service");

/**
 * Deep-link notification delivered to `Downloads.WatchDeeplink` subscribers.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadDeeplinkPayload = {
  readonly url: string;
  readonly type: "single" | "playlist";
};

/**
 * Legacy deep-link publication surface for `Downloads.WatchDeeplink`.
 *
 * **Example** (Read the host contract)
 *
 * ```ts
 * import { DownloadsDeeplinkHost } from "./DownloadsDeeplinkHost.service.js";
 * void DownloadsDeeplinkHost;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DownloadsDeeplinkHost extends Context.Service<
  DownloadsDeeplinkHost,
  {
    readonly listen: (listener: (payload: DownloadDeeplinkPayload) => void) => () => void;
  }
>()($I`DownloadsDeeplinkHost`) {}
