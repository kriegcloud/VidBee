import { dual } from 'effect/Function'
import type { DownloadDeeplinkPayload } from './DownloadsDeeplinkHost.service.js'

const fanoutBody = (
  send: (data: DownloadDeeplinkPayload) => void,
  publish: (data: DownloadDeeplinkPayload) => void,
  data: DownloadDeeplinkPayload
): void => {
  send(data)
  publish(data)
}

/**
 * Preserve legacy renderer IPC before the strict deeplink publication hook.
 *
 * **Example** (Send then publish)
 *
 * ```ts
 * import { fanoutDownloadDeeplink } from "./DesktopDeepLinkFanout.js";
 * const trace: string[] = [];
 * fanoutDownloadDeeplink(
 *   () => trace.push("send"),
 *   () => trace.push("publish"),
 *   { url: "https://example.test", type: "single" }
 * );
 * trace.length === 2;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const fanoutDownloadDeeplink: {
  (
    send: (data: DownloadDeeplinkPayload) => void,
    publish: (data: DownloadDeeplinkPayload) => void,
    data: DownloadDeeplinkPayload
  ): void
  (
    send: (data: DownloadDeeplinkPayload) => void,
    publish: (data: DownloadDeeplinkPayload) => void
  ): (data: DownloadDeeplinkPayload) => void
} = dual(3, fanoutBody)
