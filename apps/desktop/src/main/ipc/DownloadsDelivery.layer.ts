import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import { DownloadsRpcs } from "../../shared/Downloads.rpc.js";
import { makeDownloadsStreams } from "../DownloadsStreams.service.js";
import { socialRequestFromWire } from "../lib/Downloads.layer.js";
import { Downloads } from "../lib/Downloads.service.js";
import { DownloadsDeeplinkHost } from "../lib/DownloadsDeeplinkHost.service.js";
import { carry } from "../lib/MediaFiles.driver.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import { DownloadsFamily } from "./RegistrationPolicy.model.js";
import type { MainFailure } from "../lib/MainFailure.errors.js";

const adaptDownloadsFailure = (error: MainFailure): DownloadsFailure =>
  DownloadsFailure.make({ operation: error.operation, message: error.legacyMessage, kind: "process" });

/**
 * Mounts download RPC handlers over the legacy facade bridge until admission is strict.
 *
 * **Example** (Construct handler layer)
 *
 * ```ts
 * import { makeDownloadsHandlers } from "./DownloadsDelivery.layer.js";
 * makeDownloadsHandlers({ epoch: "epoch" });
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const makeDownloadsHandlers = ({ epoch }: { readonly epoch: string }) =>
  DownloadsRpcs.toLayer(
    Effect.gen(function* () {
      const server = yield* ElectronRpcServer;
      const downloads = yield* Downloads;
      const deeplinkHost = yield* DownloadsDeeplinkHost;
      const streams = makeDownloadsStreams({ server, epoch });
      const complete = Effect.fn("Downloads.complete")(function* <A, E>(effect: Effect.Effect<A, E>) {
        const result = yield* Effect.result(effect);
        return {
          exit: Result.isSuccess(result)
            ? ({ _tag: "Success", value: result.success } satisfies { readonly _tag: "Success"; readonly value: A })
            : ({ _tag: "Failure", error: result.failure } satisfies { readonly _tag: "Failure"; readonly error: E }),
          cuts: [],
        };
      });
      const run = <A>(body: () => Effect.Effect<A, MainFailure>) =>
        complete(body().pipe(Effect.mapError(adaptDownloadsFailure)));
      return {
        "Downloads.WatchDeeplink": (_payload, options) => streams.watchDeeplink(options.headers, deeplinkHost.listen),
        "Downloads.FanslyProfileCommand": ({ input }) => run(() => downloads.fanslyProfileCommand(input)),
        "Downloads.ListFanslyProfiles": () => run(() => downloads.listFanslyProfiles),
        "Downloads.DownloadFanslyProfile": ({ input }) => run(() => downloads.downloadFanslyProfile(input)),
        "Downloads.OnlyFansProfileCommand": ({ input }) => run(() => downloads.onlyFansProfileCommand(input)),
        "Downloads.ListOnlyFansProfiles": () => run(() => downloads.listOnlyFansProfiles),
        "Downloads.DownloadOnlyFansProfile": ({ input }) => run(() => downloads.downloadOnlyFansProfile(input)),
        "Downloads.InspectSocialMedia": ({ url }) => run(() => downloads.inspectSocialMedia(url)),
        "Downloads.OpenSocialProfileLogin": ({ url }) => run(() => downloads.openSocialProfileLogin(url)),
        "Downloads.GetSocialProfile": ({ url }) => run(() => downloads.getSocialProfile(url)),
        "Downloads.StopSocialProfile": ({ url }) => run(() => downloads.stopSocialProfile(url)),
        "Downloads.ResolveUrl": ({ url }) => run(() => downloads.resolveUrl(url)),
        "Downloads.GetVideoInfo": ({ url }) => run(() => downloads.getVideoInfo(url)),
        "Downloads.GetVideoInfoWithCommand": ({ url }) => run(() => downloads.getVideoInfoWithCommand(url)),
        "Downloads.GetPlaylistInfo": ({ url }) => run(() => downloads.getPlaylistInfo(url)),
        "Downloads.CancelInstagramProfileMapping": ({ url }) => run(() => downloads.cancelInstagramProfileMapping(url)),
        "Downloads.ListSocialProfiles": () => run(() => downloads.listSocialProfiles),
        "Downloads.MapSocialProfile": ({ url, category }) => run(() => downloads.mapSocialProfile(url, category)),
        "Downloads.DownloadSocialProfileItems": ({ url, category, ids, destination }) =>
          run(() =>
            downloads.downloadSocialProfileItems(
              destination === undefined ? { url, category, ids } : { url, category, ids, destination }
            )
          ),
        "Downloads.DownloadSocialMedia": ({ request }) =>
          run(() => downloads.downloadSocialMedia(socialRequestFromWire(request))),
        "Downloads.ListInstagramProfiles": () => run(() => downloads.listInstagramProfiles),
        "Downloads.InspectInstagramProfile": ({ url, categories }) =>
          run(() => downloads.inspectInstagramProfile(url, categories)),
        "Downloads.StartDownload": ({ id, options }) => run(() => downloads.startDownload(id, options)),
        "Downloads.CancelDownload": ({ id }) => run(() => downloads.cancelDownload(id)),
        "Downloads.PauseDownload": ({ id }) => run(() => downloads.pauseDownload(id)),
        "Downloads.ResumeDownload": ({ id }) => run(() => downloads.resumeDownload(id)),
        "Downloads.RetryDownload": ({ id }) => run(() => downloads.retryDownload(id)),
        "Downloads.CancelAllDownloads": () => run(() => downloads.cancelAllDownloads),
        "Downloads.GetQueueStatus": () => run(() => downloads.getQueueStatus),
        "Downloads.GetActiveDownloads": ({ token }, options) =>
          run(() =>
            Effect.gen(function* () {
              const subscriptions = yield* streams
                .owner(options.headers)
                .pipe(Effect.mapError((error) => carry("Downloads.GetActiveDownloads", error)));
              yield* subscriptions
                .requireFamily(token, DownloadsFamily)
                .pipe(Effect.mapError((error) => carry("Downloads.GetActiveDownloads", error)));
              return yield* downloads.getActiveDownloads;
            })
          ),
        "Downloads.UpdateDownloadInfo": ({ id, updates }) => run(() => downloads.updateDownloadInfo(id, updates)),
        "Downloads.StartPlaylistDownload": ({ options }) => run(() => downloads.startPlaylistDownload(options)),
        "Downloads.StartInstagramProfileDownload": ({ input }) =>
          run(() => downloads.startInstagramProfileDownload(input)),
        "Downloads.Watch": (_payload, options) => streams.watch(options.headers, downloads.registerRaw),
      };
    })
  );
