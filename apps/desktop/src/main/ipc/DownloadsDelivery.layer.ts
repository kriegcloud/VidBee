import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { failure } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import { measureValue } from "../../renderer/src/transport/ElectronRpc.model.js";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import { DownloadsRpcs, procedureDependencies } from "../../shared/Downloads.rpc.js";
import { RendererTraceSelection, traceRendererCall } from "../../shared/RendererTracePolicy.service.js";
import { makeDownloadsStreams } from "../DownloadsStreams.service.js";
import { socialRequestFromWire } from "../lib/Downloads.layer.js";
import { Downloads } from "../lib/Downloads.service.js";
import { DownloadsDeeplinkHost } from "../lib/DownloadsDeeplinkHost.service.js";
import { carry } from "../lib/MediaFiles.driver.js";
import { ApplicationOperations, OperationCohortSelection } from "../runtime/ApplicationOperations.service.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import { observeLegacyOwner } from "./LegacyRejectionBoundary.layer.js";
import { DownloadsFamily } from "./RegistrationPolicy.model.js";
import type { Coalesce } from "../DownloadsStreams.service.js";
import type { LegacyOwnerRejection } from "../lib/LegacyOwnerRejection.model.js";
import type { MainFailure } from "../lib/MainFailure.errors.js";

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
export const makeDownloadsHandlers = ({
  epoch,
  coalesce,
  streams: sharedStreams,
}: {
  readonly epoch: string;
  readonly coalesce: Coalesce;
  readonly streams?: ReturnType<typeof makeDownloadsStreams>;
}) => {
  const handlers = Effect.fnUntraced(function* () {
    const server = yield* ElectronRpcServer;
    const downloads = yield* Downloads;
    const deeplinkHost = yield* DownloadsDeeplinkHost;
    const streams = sharedStreams ?? makeDownloadsStreams({ server, epoch, coalesce });
    const operations = yield* ApplicationOperations;
    const cohort = yield* OperationCohortSelection;
    const run = Effect.fnUntraced(function* <A>(
      procedure: string,
      channel: string,
      headers: Readonly<Record<string, string>>,
      body: () => Effect.Effect<A, MainFailure | LegacyOwnerRejection>
    ) {
      const declaration = O.getOrUndefined(A.findFirst(procedureDependencies, (row) => row.procedure === procedure));
      const bound = yield* streams.bindOptional(headers, declaration?.families ?? []);
      const selection = yield* Effect.serviceOption(RendererTraceSelection);
      const execute = Effect.fnUntraced(function* () {
        if (O.getOrElse(selection, () => "Foundation") === "Foundation") {
          const result = yield* body().pipe(
            Effect.provideService(RendererTraceSelection, "Foundation"),
            Effect.mapError((error) => (error._tag === "MainFailure" ? error : carry(error.operation, error.original))),
            Effect.result
          );
          const exit = Result.isSuccess(result)
            ? ({ _tag: "Success", value: result.success } satisfies { readonly _tag: "Success"; readonly value: A })
            : ({
                _tag: "Failure",
                error: DownloadsFailure.make({
                  operation: result.failure.operation,
                  message: result.failure.legacyMessage,
                  kind: "process",
                }),
              } satisfies { readonly _tag: "Failure"; readonly error: DownloadsFailure });
          return { exit, cuts: yield* bound.capture };
        }
        const exit = yield* observeLegacyOwner({
          operation: channel,
          kind: "process",
          boundary: { channel, kind: "registrar" },
          body,
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed({
              _tag: "Failure",
              error: DownloadsFailure.make({
                operation: error.operation,
                message: error._tag === "MainFailure" ? error.legacyMessage : "Legacy handler rejection",
                kind: "process",
              }),
            } satisfies { readonly _tag: "Failure"; readonly error: DownloadsFailure })
          )
        );
        return { exit, cuts: yield* bound.capture };
      }, traceRendererCall("Downloads.complete"));
      if (O.getOrElse(selection, () => "Foundation") === "Foundation") return yield* execute();
      const lease = yield* server.requestLease(headers);
      const operation = yield* operations.accept<
        Effect.Success<ReturnType<typeof execute>>,
        Effect.Error<ReturnType<typeof execute>>
      >({
        cohort,
        originAccount: Str.split(lease.request.session, "/")[0] ?? "",
        reserveBytes: 4096,
        run: Effect.fnUntraced(function* (handle) {
          const exit = yield* Effect.exit(
            execute().pipe(
              Effect.tap((reply) => {
                const bytes = measureValue(reply);
                return bytes === undefined
                  ? Effect.fail(failure("ObservationCapacity"))
                  : bytes > 4096
                    ? handle.grow(bytes - 4096)
                    : Effect.void;
              })
            )
          );
          yield* handle.complete(exit).pipe(Effect.orDie);
        }),
      });
      return yield* Effect.flatten(operation.logical);
    }, traceRendererCall("Downloads.run"));
    return DownloadsRpcs.of({
      "Downloads.WatchDeeplink": (_payload, options) => streams.watchDeeplink(options.headers, deeplinkHost.listen),
      "Downloads.FanslyProfileCommand": ({ input }, options) =>
        run("Downloads.FanslyProfileCommand", "download.fanslyProfileCommand", options.headers, () =>
          downloads.fanslyProfileCommand(input)
        ),
      "Downloads.ListFanslyProfiles": (_payload, options) =>
        run(
          "Downloads.ListFanslyProfiles",
          "download.listFanslyProfiles",
          options.headers,
          () => downloads.listFanslyProfiles
        ),
      "Downloads.DownloadFanslyProfile": ({ input }, options) =>
        run("Downloads.DownloadFanslyProfile", "download.downloadFanslyProfile", options.headers, () =>
          downloads.downloadFanslyProfile(input)
        ),
      "Downloads.OnlyFansProfileCommand": ({ input }, options) =>
        run("Downloads.OnlyFansProfileCommand", "download.onlyFansProfileCommand", options.headers, () =>
          downloads.onlyFansProfileCommand(input)
        ),
      "Downloads.ListOnlyFansProfiles": (_payload, options) =>
        run(
          "Downloads.ListOnlyFansProfiles",
          "download.listOnlyFansProfiles",
          options.headers,
          () => downloads.listOnlyFansProfiles
        ),
      "Downloads.DownloadOnlyFansProfile": ({ input }, options) =>
        run("Downloads.DownloadOnlyFansProfile", "download.downloadOnlyFansProfile", options.headers, () =>
          downloads.downloadOnlyFansProfile(input)
        ),
      "Downloads.InspectSocialMedia": ({ url }, options) =>
        run("Downloads.InspectSocialMedia", "download.inspectSocialMedia", options.headers, () =>
          downloads.inspectSocialMedia(url)
        ),
      "Downloads.OpenSocialProfileLogin": ({ url }, options) =>
        run("Downloads.OpenSocialProfileLogin", "download.openSocialProfileLogin", options.headers, () =>
          downloads.openSocialProfileLogin(url)
        ),
      "Downloads.GetSocialProfile": ({ url }, options) =>
        run("Downloads.GetSocialProfile", "download.getSocialProfile", options.headers, () =>
          downloads.getSocialProfile(url)
        ),
      "Downloads.StopSocialProfile": ({ url }, options) =>
        run("Downloads.StopSocialProfile", "download.stopSocialProfile", options.headers, () =>
          downloads.stopSocialProfile(url)
        ),
      "Downloads.ResolveUrl": ({ url }, options) =>
        run("Downloads.ResolveUrl", "download.resolveUrl", options.headers, () => downloads.resolveUrl(url)),
      "Downloads.GetVideoInfo": ({ url }, options) =>
        run("Downloads.GetVideoInfo", "download.getVideoInfo", options.headers, () => downloads.getVideoInfo(url)),
      "Downloads.GetVideoInfoWithCommand": ({ url }, options) =>
        run("Downloads.GetVideoInfoWithCommand", "download.getVideoInfoWithCommand", options.headers, () =>
          downloads.getVideoInfoWithCommand(url)
        ),
      "Downloads.GetPlaylistInfo": ({ url }, options) =>
        run("Downloads.GetPlaylistInfo", "download.getPlaylistInfo", options.headers, () =>
          downloads.getPlaylistInfo(url)
        ),
      "Downloads.CancelInstagramProfileMapping": ({ url }, options) =>
        run("Downloads.CancelInstagramProfileMapping", "download.cancelInstagramProfileMapping", options.headers, () =>
          downloads.cancelInstagramProfileMapping(url)
        ),
      "Downloads.ListMappingJobs": (_payload, options) =>
        run("Downloads.ListMappingJobs", "download.listMappingJobs", options.headers, () => downloads.listMappingJobs),
      "Downloads.CancelMappingJob": ({ id }, options) =>
        run("Downloads.CancelMappingJob", "download.cancelMappingJob", options.headers, () =>
          downloads.cancelMappingJob(id)
        ),
      "Downloads.ListSocialProfiles": (_payload, options) =>
        run(
          "Downloads.ListSocialProfiles",
          "download.listSocialProfiles",
          options.headers,
          () => downloads.listSocialProfiles
        ),
      "Downloads.MapSocialProfile": ({ url, category }, options) =>
        run("Downloads.MapSocialProfile", "download.mapSocialProfile", options.headers, () =>
          downloads.mapSocialProfile(url, category)
        ),
      "Downloads.DownloadSocialProfileItems": ({ url, category, ids, destination }, options) =>
        run("Downloads.DownloadSocialProfileItems", "download.downloadSocialProfileItems", options.headers, () =>
          downloads.downloadSocialProfileItems(
            destination === undefined ? { url, category, ids } : { url, category, ids, destination }
          )
        ),
      "Downloads.DownloadSocialMedia": ({ request }, options) =>
        run("Downloads.DownloadSocialMedia", "download.downloadSocialMedia", options.headers, () =>
          downloads.downloadSocialMedia(socialRequestFromWire(request))
        ),
      "Downloads.ListInstagramProfiles": (_payload, options) =>
        run(
          "Downloads.ListInstagramProfiles",
          "download.listInstagramProfiles",
          options.headers,
          () => downloads.listInstagramProfiles
        ),
      "Downloads.InspectInstagramProfile": ({ url, categories }, options) =>
        run("Downloads.InspectInstagramProfile", "download.inspectInstagramProfile", options.headers, () =>
          downloads.inspectInstagramProfile(url, categories)
        ),
      "Downloads.StartDownload": ({ id, options }, invocation) =>
        run("Downloads.StartDownload", "download.startDownload", invocation.headers, () =>
          downloads.startDownload(id, options)
        ),
      "Downloads.CancelDownload": ({ id }, options) =>
        run("Downloads.CancelDownload", "download.cancelDownload", options.headers, () => downloads.cancelDownload(id)),
      "Downloads.PauseDownload": ({ id }, options) =>
        run("Downloads.PauseDownload", "download.pauseDownload", options.headers, () => downloads.pauseDownload(id)),
      "Downloads.ResumeDownload": ({ id }, options) =>
        run("Downloads.ResumeDownload", "download.resumeDownload", options.headers, () => downloads.resumeDownload(id)),
      "Downloads.RetryDownload": ({ id }, options) =>
        run("Downloads.RetryDownload", "download.retryDownload", options.headers, () => downloads.retryDownload(id)),
      "Downloads.CancelAllDownloads": (_payload, options) =>
        run(
          "Downloads.CancelAllDownloads",
          "download.cancelAllDownloads",
          options.headers,
          () => downloads.cancelAllDownloads
        ),
      "Downloads.GetQueueStatus": (_payload, options) =>
        run("Downloads.GetQueueStatus", "download.getQueueStatus", options.headers, () => downloads.getQueueStatus),
      "Downloads.GetActiveDownloads": Effect.fnUntraced(function* ({ token }, options) {
        const subscriptions = yield* streams.owner(options.headers);
        yield* subscriptions.requireFamily(token, DownloadsFamily);
        return yield* run(
          "Downloads.GetActiveDownloads",
          "download.getActiveDownloads",
          options.headers,
          () => downloads.getActiveDownloads
        );
      }, traceRendererCall("Downloads.GetActiveDownloads")),
      "Downloads.UpdateDownloadInfo": ({ id, updates }, options) =>
        run("Downloads.UpdateDownloadInfo", "download.updateDownloadInfo", options.headers, () =>
          downloads.updateDownloadInfo(id, updates)
        ),
      "Downloads.StartPlaylistDownload": ({ options }, invocation) =>
        run("Downloads.StartPlaylistDownload", "download.startPlaylistDownload", invocation.headers, () =>
          downloads.startPlaylistDownload(options)
        ),
      "Downloads.StartInstagramProfileDownload": ({ input }, options) =>
        run("Downloads.StartInstagramProfileDownload", "download.startInstagramProfileDownload", options.headers, () =>
          downloads.startInstagramProfileDownload(input)
        ),
      "Downloads.Watch": (_payload, options) => streams.watch(options.headers, downloads.registerRaw),
    });
  });
  return DownloadsRpcs.toLayer(handlers());
};
