import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { ObservedValue } from "../../renderer/src/transport/RpcObservation.model.js";
import type { DownloadOptions, PlaylistInfo, VideoInfoCommandResult } from "../../shared/Downloads.model.js";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DesktopMetadata.service");

type Retained = ObservedValue;

/**
 * Video, command, playlist and hydration reads. The optional signal is the caller's signal, not a new deadline.
 *
 * **Example** (Read the metadata contract)
 *
 * ```ts
 * import { DesktopMetadata } from "./DesktopMetadata.service.js"
 * void DesktopMetadata
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopMetadata extends Context.Service<
  DesktopMetadata,
  {
    readonly fetchVideoInfo: (url: string, signal?: AbortSignal) => Effect.Effect<Retained, MainFailure>;
    readonly fetchVideoInfoWithCommand: (url: string) => Effect.Effect<VideoInfoCommandResult, MainFailure>;
    readonly fetchPlaylistInfo: (url: string, signal?: AbortSignal) => Effect.Effect<PlaylistInfo, MainFailure>;
    readonly fetchVideoInfoRaw: (url: string, signal?: AbortSignal) => Effect.Effect<Retained, LegacyOwnerRejection>;
    readonly fetchVideoInfoWithCommandRaw: (url: string) => Effect.Effect<VideoInfoCommandResult, LegacyOwnerRejection>;
    readonly fetchPlaylistInfoRaw: (
      url: string,
      signal?: AbortSignal
    ) => Effect.Effect<PlaylistInfo, LegacyOwnerRejection>;
    readonly hydrateDownloadMetadata: (
      options: DownloadOptions,
      signal?: AbortSignal
    ) => Effect.Effect<DownloadOptions, MainFailure>;
  }
>()($I`DesktopMetadata`) {}
