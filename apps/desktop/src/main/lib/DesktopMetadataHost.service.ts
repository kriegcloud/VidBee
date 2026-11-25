import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { DownloadOptions, PlaylistInfo, VideoInfoCommandResult } from "../../shared/Downloads.model.js";
import type { VideoInfo } from "../../shared/types/index.js";

const $I = $DesktopId.create("main/lib/DesktopMetadataHost.service");

/**
 * Legacy yt-dlp metadata reads injected at the application boundary.
 *
 * **Example** (Read the metadata host contract)
 *
 * ```ts
 * import { DesktopMetadataHost } from "./DesktopMetadataHost.service.js";
 * void DesktopMetadataHost;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopMetadataHost extends Context.Service<
  DesktopMetadataHost,
  {
    readonly fetchVideoInfo: (url: string, signal?: AbortSignal) => Promise<VideoInfo>;
    readonly fetchVideoInfoWithCommand: (url: string) => Promise<VideoInfoCommandResult>;
    readonly fetchPlaylistInfo: (url: string, signal?: AbortSignal) => Promise<PlaylistInfo>;
    readonly hydrateDownloadMetadata: <T extends DownloadOptions>(options: T, signal?: AbortSignal) => Promise<T>;
  }
>()($I`DesktopMetadataHost`) {}
