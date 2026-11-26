import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as Result from "effect/Result";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import { DownloadsRpcs, procedureDependencies } from "../../shared/Downloads.rpc.js";
import { makeDownloadsStreams } from "../DownloadsStreams.service.js";
import { socialRequestFromWire } from "../lib/Downloads.layer.js";
import { Downloads } from "../lib/Downloads.service.js";
import { DownloadsDeeplinkHost } from "../lib/DownloadsDeeplinkHost.service.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import { DownloadsFamily } from "./RegistrationPolicy.model.js";
import type { Coalesce } from "../DownloadsStreams.service.js";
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
 * export const handlers = (options: Parameters<typeof makeDownloadsHandlers>[0]) => makeDownloadsHandlers(options);
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const makeDownloadsHandlers = ({ epoch, coalesce }: { readonly epoch: string; readonly coalesce: Coalesce }) =>
  DownloadsRpcs.toLayer(
    Effect.gen(function* () {
      const server = yield* ElectronRpcServer;
      const downloads = yield* Downloads;
      const deeplinkHost = yield* DownloadsDeeplinkHost;
      const streams = makeDownloadsStreams({ server, epoch, coalesce });
      const complete = Effect.fn("Downloads.complete")(function* <A, E>(
        effect: Effect.Effect<A, E>,
        bound: {
          readonly capture: import("effect/Effect").Effect<
            ReadonlyArray<import("../../renderer/src/transport/DocumentDelivery.model.js").Cut>,
            import("../../renderer/src/transport/DocumentDelivery.errors.js").DeliveryError
          >;
        }
      ) {
        const result = yield* Effect.result(effect);
        return {
          exit: Result.isSuccess(result)
            ? ({ _tag: "Success", value: result.success } satisfies { readonly _tag: "Success"; readonly value: A })
            : ({ _tag: "Failure", error: result.failure } satisfies { readonly _tag: "Failure"; readonly error: E }),
          cuts: yield* bound.capture,
        };
      });
      const run = Effect.fn("Downloads.run")(function* <A>(
        procedure: string,
        headers: Readonly<Record<string, string>>,
        body: () => Effect.Effect<A, MainFailure>
      ) {
        const declaration = O.getOrUndefined(A.findFirst(procedureDependencies, (row) => row.procedure === procedure));
        const bound = yield* streams.bindOptional(headers, declaration?.families ?? []);
        return yield* complete(body().pipe(Effect.mapError(adaptDownloadsFailure)), bound);
      });
      return {
        "Downloads.WatchDeeplink": (_payload, options) => streams.watchDeeplink(options.headers, deeplinkHost.listen),
        "Downloads.FanslyProfileCommand": ({ input }, options) =>
          run("Downloads.FanslyProfileCommand", options.headers, () => downloads.fanslyProfileCommand(input)),
        "Downloads.ListFanslyProfiles": (_payload, options) =>
          run("Downloads.ListFanslyProfiles", options.headers, () => downloads.listFanslyProfiles),
        "Downloads.DownloadFanslyProfile": ({ input }, options) =>
          run("Downloads.DownloadFanslyProfile", options.headers, () => downloads.downloadFanslyProfile(input)),
        "Downloads.OnlyFansProfileCommand": ({ input }, options) =>
          run("Downloads.OnlyFansProfileCommand", options.headers, () => downloads.onlyFansProfileCommand(input)),
        "Downloads.ListOnlyFansProfiles": (_payload, options) =>
          run("Downloads.ListOnlyFansProfiles", options.headers, () => downloads.listOnlyFansProfiles),
        "Downloads.DownloadOnlyFansProfile": ({ input }, options) =>
          run("Downloads.DownloadOnlyFansProfile", options.headers, () => downloads.downloadOnlyFansProfile(input)),
        "Downloads.InspectSocialMedia": ({ url }, options) =>
          run("Downloads.InspectSocialMedia", options.headers, () => downloads.inspectSocialMedia(url)),
        "Downloads.OpenSocialProfileLogin": ({ url }, options) =>
          run("Downloads.OpenSocialProfileLogin", options.headers, () => downloads.openSocialProfileLogin(url)),
        "Downloads.GetSocialProfile": ({ url }, options) =>
          run("Downloads.GetSocialProfile", options.headers, () => downloads.getSocialProfile(url)),
        "Downloads.StopSocialProfile": ({ url }, options) =>
          run("Downloads.StopSocialProfile", options.headers, () => downloads.stopSocialProfile(url)),
        "Downloads.ResolveUrl": ({ url }, options) =>
          run("Downloads.ResolveUrl", options.headers, () => downloads.resolveUrl(url)),
        "Downloads.GetVideoInfo": ({ url }, options) =>
          run("Downloads.GetVideoInfo", options.headers, () => downloads.getVideoInfo(url)),
        "Downloads.GetVideoInfoWithCommand": ({ url }, options) =>
          run("Downloads.GetVideoInfoWithCommand", options.headers, () => downloads.getVideoInfoWithCommand(url)),
        "Downloads.GetPlaylistInfo": ({ url }, options) =>
          run("Downloads.GetPlaylistInfo", options.headers, () => downloads.getPlaylistInfo(url)),
        "Downloads.CancelInstagramProfileMapping": ({ url }, options) =>
          run("Downloads.CancelInstagramProfileMapping", options.headers, () =>
            downloads.cancelInstagramProfileMapping(url)
          ),
        "Downloads.ListSocialProfiles": (_payload, options) =>
          run("Downloads.ListSocialProfiles", options.headers, () => downloads.listSocialProfiles),
        "Downloads.MapSocialProfile": ({ url, category }, options) =>
          run("Downloads.MapSocialProfile", options.headers, () => downloads.mapSocialProfile(url, category)),
        "Downloads.DownloadSocialProfileItems": ({ url, category, ids, destination }, options) =>
          run("Downloads.DownloadSocialProfileItems", options.headers, () =>
            downloads.downloadSocialProfileItems(
              destination === undefined ? { url, category, ids } : { url, category, ids, destination }
            )
          ),
        "Downloads.DownloadSocialMedia": ({ request }, options) =>
          run("Downloads.DownloadSocialMedia", options.headers, () =>
            downloads.downloadSocialMedia(socialRequestFromWire(request))
          ),
        "Downloads.ListInstagramProfiles": (_payload, options) =>
          run("Downloads.ListInstagramProfiles", options.headers, () => downloads.listInstagramProfiles),
        "Downloads.InspectInstagramProfile": ({ url, categories }, options) =>
          run("Downloads.InspectInstagramProfile", options.headers, () =>
            downloads.inspectInstagramProfile(url, categories)
          ),
        "Downloads.StartDownload": ({ id, options }, invocation) =>
          run("Downloads.StartDownload", invocation.headers, () => downloads.startDownload(id, options)),
        "Downloads.CancelDownload": ({ id }, options) =>
          run("Downloads.CancelDownload", options.headers, () => downloads.cancelDownload(id)),
        "Downloads.PauseDownload": ({ id }, options) =>
          run("Downloads.PauseDownload", options.headers, () => downloads.pauseDownload(id)),
        "Downloads.ResumeDownload": ({ id }, options) =>
          run("Downloads.ResumeDownload", options.headers, () => downloads.resumeDownload(id)),
        "Downloads.RetryDownload": ({ id }, options) =>
          run("Downloads.RetryDownload", options.headers, () => downloads.retryDownload(id)),
        "Downloads.CancelAllDownloads": (_payload, options) =>
          run("Downloads.CancelAllDownloads", options.headers, () => downloads.cancelAllDownloads),
        "Downloads.GetQueueStatus": (_payload, options) =>
          run("Downloads.GetQueueStatus", options.headers, () => downloads.getQueueStatus),
        "Downloads.GetActiveDownloads": Effect.fn("Downloads.GetActiveDownloads")(function* ({ token }, options) {
          const subscriptions = yield* streams.owner(options.headers);
          yield* subscriptions.requireFamily(token, DownloadsFamily);
          return yield* run("Downloads.GetActiveDownloads", options.headers, () => downloads.getActiveDownloads);
        }),
        "Downloads.UpdateDownloadInfo": ({ id, updates }, options) =>
          run("Downloads.UpdateDownloadInfo", options.headers, () => downloads.updateDownloadInfo(id, updates)),
        "Downloads.StartPlaylistDownload": ({ options }, invocation) =>
          run("Downloads.StartPlaylistDownload", invocation.headers, () => downloads.startPlaylistDownload(options)),
        "Downloads.StartInstagramProfileDownload": ({ input }, options) =>
          run("Downloads.StartInstagramProfileDownload", options.headers, () =>
            downloads.startInstagramProfileDownload(input)
          ),
        "Downloads.Watch": (_payload, options) => streams.watch(options.headers, downloads.registerRaw),
      };
    })
  );
