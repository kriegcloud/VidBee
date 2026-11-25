import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DesktopMetadata } from "./DesktopMetadata.service.js";
import { DesktopMetadataHost } from "./DesktopMetadataHost.service.js";
import { tryHost } from "./MediaFiles.driver.js";
import type { ObservedValue } from "../../renderer/src/transport/RpcObservation.model.js";

const toObserved = (value: unknown): ObservedValue => value as ObservedValue;

const compose = Effect.fn("DesktopMetadata.compose")(function* () {
  const host = yield* DesktopMetadataHost;
  return DesktopMetadata.of({
    fetchVideoInfo: Effect.fn("DesktopMetadata.fetchVideoInfo")(function* (url, signal) {
      return yield* tryHost("DesktopMetadata.fetchVideoInfo", () => host.fetchVideoInfo(url, signal).then(toObserved));
    }),
    fetchVideoInfoWithCommand: Effect.fn("DesktopMetadata.fetchVideoInfoWithCommand")(function* (url) {
      return yield* tryHost("DesktopMetadata.fetchVideoInfoWithCommand", () => host.fetchVideoInfoWithCommand(url));
    }),
    fetchPlaylistInfo: Effect.fn("DesktopMetadata.fetchPlaylistInfo")(function* (url, signal) {
      return yield* tryHost("DesktopMetadata.fetchPlaylistInfo", () => host.fetchPlaylistInfo(url, signal));
    }),
    hydrateDownloadMetadata: Effect.fn("DesktopMetadata.hydrateDownloadMetadata")(function* (options, signal) {
      return yield* tryHost("DesktopMetadata.hydrateDownloadMetadata", () =>
        host.hydrateDownloadMetadata(options, signal)
      );
    }),
  });
});

/**
 * Metadata service over the injected legacy metadata host (JsonSyntax).
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./DesktopMetadata.layer.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(layer) === true;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(DesktopMetadata, compose().pipe(Effect.withSpan("DesktopMetadata.compose")));
