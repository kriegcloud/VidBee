import * as Layer from 'effect/Layer'
import { DesktopMetadataHost } from '../DesktopMetadataHost.service.js'
import { hydrateDownloadMetadata } from '../download-metadata.js'
import { fetchPlaylistInfo, fetchVideoInfo, fetchVideoInfoWithCommand } from '../yt-dlp-info.js'

/**
 * Supplies yt-dlp metadata reads from the legacy stack.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { metadataHostLayer } from "./DesktopMetadataHost.entry.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(metadataHostLayer) === true;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
type MetadataHost = Parameters<typeof DesktopMetadataHost.of>[0]

export const metadataHostLayer = Layer.succeed(
  DesktopMetadataHost,
  DesktopMetadataHost.of({
    fetchVideoInfo,
    fetchVideoInfoWithCommand,
    fetchPlaylistInfo,
    hydrateDownloadMetadata
  } as unknown as MetadataHost)
)
