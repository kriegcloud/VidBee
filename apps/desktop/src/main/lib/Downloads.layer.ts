import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Downloads } from "./Downloads.service.js";
import { DownloadsFacadeHost } from "./DownloadsFacadeHost.service.js";
import { carry, tryHost, unwrapLegacy } from "./MediaFiles.driver.js";
import type * as D from "@vidbee/downloader-core/Download.model";
import type { ObservedValue } from "../../renderer/src/transport/RpcObservation.model.js";
import type { SocialRequest } from "./Downloads.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

const fromSync = <A>(operation: string, run: () => A): Effect.Effect<A, MainFailure> =>
  Effect.try({
    try: run,
    catch: (error) => carry(operation, unwrapLegacy(error)),
  });

/**
 * Decode the RPC social download payload into the native request shape.
 *
 * **Example** (Map a wire payload)
 *
 * ```ts
 * import { socialRequestFromWire } from "./Downloads.layer.js";
 * socialRequestFromWire({ url: "https://example.com" });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const socialRequestFromWire = (request: SocialWire): SocialRequest => ({
  url: request.url,
  ...(request.categories === undefined ? {} : { categories: [...request.categories] }),
  ...(request.options === undefined ? {} : { options: request.options }),
  ...(request.customDownloadPath === undefined ? {} : { customDownloadPath: request.customDownloadPath }),
  ...(request.settings === undefined ? {} : { settings: request.settings }),
});

/**
 * Document-preserving social download fields crossing the RPC boundary.
 *
 * @category models
 * @since 0.0.0
 */
export type SocialWire = {
  readonly url: string;
  readonly categories?: ReadonlyArray<string> | undefined;
  readonly options?: SocialRequest["options"] | undefined;
  readonly customDownloadPath?: string | undefined;
  readonly settings?: SocialRequest["settings"] | undefined;
};

const toObserved = (value: unknown): ObservedValue => value as ObservedValue;

const compose = Effect.fn("Downloads.compose")(function* () {
  const host = yield* DownloadsFacadeHost;
  return Downloads.of({
    prepare: Effect.fn("Downloads.prepare")(function* (options) {
      return yield* tryHost("Downloads.prepare", () => host.prepare(options));
    }),
    restoreActive: fromSync("Downloads.restoreActive", () => {
      host.restoreActiveDownloads();
    }),
    flushSession: fromSync("Downloads.flushSession", () => {
      host.flushDownloadSession();
    }),
    updateMaxConcurrent: Effect.fn("Downloads.updateMaxConcurrent")(function* (max) {
      return yield* fromSync("Downloads.updateMaxConcurrent", () => {
        host.updateMaxConcurrent(max);
      });
    }),
    registerRaw: (event, listener) => {
      host.on(event, listener);
      return () => {
        host.off(event, listener);
      };
    },
    openSocialProfileLogin: Effect.fn("Downloads.openSocialProfileLogin")(function* (url) {
      return yield* tryHost("Downloads.openSocialProfileLogin", () =>
        Promise.resolve(host.openSocialProfileLogin(url))
      );
    }),
    getSocialProfile: Effect.fn("Downloads.getSocialProfile")(function* (url) {
      return yield* tryHost("Downloads.getSocialProfile", () => host.getSocialProfile(url));
    }),
    listSocialProfiles: tryHost("Downloads.listSocialProfiles", () => host.listSocialProfiles()),
    mapSocialProfile: Effect.fn("Downloads.mapSocialProfile")(function* (url, category) {
      return yield* tryHost("Downloads.mapSocialProfile", () => host.mapSocialProfile(url, category));
    }),
    stopSocialProfile: Effect.fn("Downloads.stopSocialProfile")(function* (url) {
      return yield* tryHost("Downloads.stopSocialProfile", () => host.stopSocialProfile(url));
    }),
    downloadSocialProfileItems: Effect.fn("Downloads.downloadSocialProfileItems")(function* (input) {
      const destination = input.destination;
      return yield* tryHost("Downloads.downloadSocialProfileItems", () =>
        destination === undefined
          ? host.downloadSocialProfileItems(input.url, input.category, [...input.ids])
          : host.downloadSocialProfileItems(input.url, input.category, [...input.ids], destination)
      );
    }),
    inspectSocialMedia: Effect.fn("Downloads.inspectSocialMedia")(function* (url) {
      return yield* tryHost("Downloads.inspectSocialMedia", () => host.inspectSocialMedia(url));
    }),
    downloadSocialMedia: Effect.fn("Downloads.downloadSocialMedia")(function* (request) {
      return yield* tryHost("Downloads.downloadSocialMedia", () => host.downloadSocialMedia(request));
    }),
    resolveUrl: Effect.fn("Downloads.resolveUrl")(function* (url) {
      return yield* tryHost("Downloads.resolveUrl", () => host.resolveUrl(url));
    }),
    getVideoInfo: Effect.fn("Downloads.getVideoInfo")(function* (url) {
      return yield* tryHost("Downloads.getVideoInfo", () => host.getVideoInfo(url).then(toObserved));
    }),
    getVideoInfoWithCommand: Effect.fn("Downloads.getVideoInfoWithCommand")(function* (url) {
      return yield* tryHost("Downloads.getVideoInfoWithCommand", () => host.getVideoInfoWithCommand(url));
    }),
    getPlaylistInfo: Effect.fn("Downloads.getPlaylistInfo")(function* (url) {
      return yield* tryHost("Downloads.getPlaylistInfo", () => host.getPlaylistInfo(url));
    }),
    fanslyProfileCommand: Effect.fn("Downloads.fanslyProfileCommand")(function* (input) {
      return yield* tryHost("Downloads.fanslyProfileCommand", () => host.fanslyProfileCommand(input));
    }),
    listFanslyProfiles: tryHost("Downloads.listFanslyProfiles", () => host.listFanslyProfiles()),
    downloadFanslyProfile: Effect.fn("Downloads.downloadFanslyProfile")(function* (input) {
      return yield* tryHost("Downloads.downloadFanslyProfile", () => host.downloadFanslyProfile(input));
    }),
    onlyFansProfileCommand: Effect.fn("Downloads.onlyFansProfileCommand")(function* (input) {
      return yield* tryHost("Downloads.onlyFansProfileCommand", () => host.onlyFansProfileCommand(input));
    }),
    listOnlyFansProfiles: tryHost("Downloads.listOnlyFansProfiles", () => host.listOnlyFansProfiles()),
    downloadOnlyFansProfile: Effect.fn("Downloads.downloadOnlyFansProfile")(function* (input) {
      return yield* tryHost("Downloads.downloadOnlyFansProfile", () => host.downloadOnlyFansProfile(input));
    }),
    listInstagramProfiles: tryHost("Downloads.listInstagramProfiles", () => host.listInstagramProfiles()),
    cancelInstagramProfileMapping: Effect.fn("Downloads.cancelInstagramProfileMapping")(function* (url) {
      return yield* fromSync("Downloads.cancelInstagramProfileMapping", () => host.cancelInstagramProfileMapping(url));
    }),
    inspectInstagramProfile: Effect.fn("Downloads.inspectInstagramProfile")(function* (url, categories) {
      return yield* tryHost("Downloads.inspectInstagramProfile", () => host.inspectInstagramProfile(url, categories));
    }),
    startDownload: Effect.fn("Downloads.startDownload")(function* (id, options) {
      return yield* fromSync("Downloads.startDownload", () => host.startDownload(id, options));
    }),
    cancelDownload: Effect.fn("Downloads.cancelDownload")(function* (id) {
      return yield* tryHost("Downloads.cancelDownload", () => host.cancelDownload(id));
    }),
    cancelAllDownloads: tryHost("Downloads.cancelAllDownloads", () => host.cancelAllDownloads()),
    pauseDownload: Effect.fn("Downloads.pauseDownload")(function* (id) {
      return yield* fromSync("Downloads.pauseDownload", () => host.pauseDownload(id));
    }),
    resumeDownload: Effect.fn("Downloads.resumeDownload")(function* (id) {
      return yield* fromSync("Downloads.resumeDownload", () => host.resumeDownload(id));
    }),
    retryDownload: Effect.fn("Downloads.retryDownload")(function* (id) {
      return yield* tryHost("Downloads.retryDownload", () => host.retryDownload(id));
    }),
    getQueueStatus: fromSync("Downloads.getQueueStatus", () => host.getQueueStatus()),
    getActiveDownloads: fromSync("Downloads.getActiveDownloads", () => host.getActiveDownloads()),
    updateDownloadInfo: Effect.fn("Downloads.updateDownloadInfo")(function* (id, updates) {
      return yield* fromSync("Downloads.updateDownloadInfo", () => {
        host.updateDownloadInfo(id, updates as Partial<import("../../shared/Downloads.model.js").DownloadItem>);
      });
    }),
    startPlaylistDownload: Effect.fn("Downloads.startPlaylistDownload")(function* (options) {
      return yield* tryHost("Downloads.startPlaylistDownload", () => host.startPlaylistDownload(options));
    }),
    startInstagramProfileDownload: Effect.fn("Downloads.startInstagramProfileDownload")(function* (input) {
      return yield* tryHost("Downloads.startInstagramProfileDownload", () =>
        host.startInstagramProfileDownload(input as D.InstagramProfileDownloadInput)
      );
    }),
  });
});

/**
 * Native downloads service over the injected facade host.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./Downloads.layer.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(layer) === true;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(Downloads, compose().pipe(Effect.withSpan("Downloads.compose")));
