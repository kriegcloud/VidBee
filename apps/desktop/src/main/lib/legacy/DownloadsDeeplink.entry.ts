import * as Layer from 'effect/Layer'
import {
  type DownloadDeeplinkPayload,
  DownloadsDeeplinkHost
} from '../DownloadsDeeplinkHost.service.js'

const listeners = new Set<(payload: DownloadDeeplinkPayload) => void>()

/**
 * Publishes a deep link to active `Downloads.WatchDeeplink` registrations.
 *
 * **Example** (Invoke after the historical IPC send)
 *
 * ```ts
 * import { publishDownloadDeeplink } from "./DownloadsDeeplink.entry.js";
 * publishDownloadDeeplink({ url: "https://example.test/watch", type: "single" });
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const publishDownloadDeeplink = (payload: DownloadDeeplinkPayload): void => {
  for (const listener of listeners) {
    listener(payload)
  }
}

type DeeplinkHost = Parameters<typeof DownloadsDeeplinkHost.of>[0]

export const deeplinkHostLayer = Layer.succeed(
  DownloadsDeeplinkHost,
  DownloadsDeeplinkHost.of({
    listen: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  } as unknown as DeeplinkHost)
)
