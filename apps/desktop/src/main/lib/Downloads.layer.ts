import { resolveDownloadTaskKind } from "@vidbee/downloader-core";
import { resolveSocialSource } from "@vidbee/downloader-core/social-media";
import { isLibraryTaskKind, PRIORITY_USER } from "@vidbee/task-queue/types";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import { CountResult, PlaylistDownloadEntry, PlaylistDownloadResult } from "../../shared/Downloads.model.js";
import { RendererTraceSelection, traceRendererCall } from "../../shared/RendererTracePolicy.service.js";
import { toSharedSettings } from "../download-engine/args-builder.js";
import { DesktopMetadata } from "./DesktopMetadata.service.js";
import { Downloads } from "./Downloads.service.js";
import {
  admitProfileDownload as admitNativeProfileDownload,
  admitProfileDownloadRaw,
  buildDownloadTaskInput,
  cancelAllDownloadTasksRaw,
  cancelAllDownloadTasks as cancelAllNativeDownloadTasks,
  cancelDownloadTask,
  cancelDownloadTaskRaw,
  controlTurn,
  downloadSavedProfileTasks as downloadNativeSavedProfileTasks,
  downloadSavedProfileTasksRaw,
  makeDownloadReads,
  makeProfileCommand,
  makeProfileInspection,
  makeProfileMapping,
  pauseOrResumeDownload,
  retryDownloadTask,
  retryDownloadTaskRaw,
  startInteractiveDownload,
  startPlaylistDownloadTask as startNativePlaylistDownloadTask,
  startPlaylistDownloadTaskRaw,
} from "./DownloadsControl.driver.js";
import { DownloadsFacadeHost } from "./DownloadsFacadeHost.service.js";
import { tryLegacyHost, tryLegacySync } from "./LegacyRejection.driver.js";
import { carry, tryHost as tryNativeHost, unwrapLegacy } from "./MediaFiles.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { DownloadItem } from "../../shared/Downloads.model.js";
import type { SocialRequest } from "./Downloads.service.js";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const fromNativeSync = <A>(operation: string, run: () => A): Effect.Effect<A, MainFailure> =>
  Effect.try({
    try: () => run(),
    catch: (error) => carry(operation, unwrapLegacy(error)),
  });

const nativeAdoption = Effect.map(Effect.serviceOption(RendererTraceSelection), (policy) =>
  O.contains(policy, "Foundation")
);

const chooseAdoption = <A>(
  native: () => Effect.Effect<A, MainFailure>,
  legacy: () => Effect.Effect<A, LegacyOwnerRejection>
) =>
  Effect.flatMap(
    nativeAdoption,
    (useNative): Effect.Effect<A, MainFailure | LegacyOwnerRejection> => (useNative ? native() : legacy())
  );

const fromSync = <A>(operation: string, body: () => A) =>
  chooseAdoption(
    () => fromNativeSync(operation, body),
    () => tryLegacySync({ operation, body })
  );
const tryHost = <A>(operation: string, body: () => Promise<A>) =>
  chooseAdoption(
    () => tryNativeHost(operation, body),
    () => tryLegacyHost({ operation, body })
  );

/**
 * Forward the decoded RPC social request without reading fields or copying retained arrays.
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
export const socialRequestFromWire = (request: SocialWire): SocialRequest => request;

/**
 * Document-preserving social download fields crossing the RPC boundary.
 *
 * @category models
 * @since 0.0.0
 */
export type SocialWire = SocialRequest;

const compose = Effect.fn("Downloads.compose")(function* () {
  const host = yield* DownloadsFacadeHost;
  const metadata = yield* DesktopMetadata;
  const reads = makeDownloadReads<DownloadItem>({
    stats: () => host.queueStats(),
    list: (options) => host.queueList(options),
    isLibrary: (kind) => isLibraryTaskKind(kind),
    project: (task) => host.projectActive(task),
    applyConcurrency: () => host.applyConcurrency(),
    debug: (message, details) => host.debug(message, details),
  });
  const controls = {
    restore: () => host.restoreActiveDownloads(),
    completedSocial: (task: Readonly<Task> | undefined) => task?.kind === "social-media" && task.status === "completed",
    getTask: (id: string) => host.getTask(id),
    pause: (id: string, reason: string) => host.pauseTask(id, reason),
    resume: (id: string) => host.resumeTask(id),
    start: () => host.startQueue(),
    add: (request: Parameters<typeof host.addTask>[0]) => host.addTask(request),
    retry: (id: string, options: Task["input"]["options"]) => host.retryTask(id, options),
    settings: () => host.readRuntimeSettings(),
    error: (message: string, original: unknown) => host.error(message, original),
  };
  const activeDownloads = fromSync("Downloads.getActiveDownloads", reads.getActiveDownloads);
  const cancellation = {
    restore: () => host.restoreActiveDownloads(),
    pending: (id: string) => host.getPendingStart(id),
    deletePending: (id: string) => host.deletePendingStart(id),
    emitCancelled: (id: string) => host.emitCancelled(id),
    getTask: (id: string) => host.getTask(id),
    cancel: (id: string, reason: string) => host.cancelTask(id, reason),
    error: (message: string, original: unknown) => host.error(message, original),
  };
  const traceCancellation = traceRendererCall("Downloads.cancelDownload");
  const cancelDownload = (id: string) =>
    traceCancellation(
      chooseAdoption(
        () => cancelDownloadTask(id, cancellation),
        () => cancelDownloadTaskRaw(id, cancellation)
      )
    );
  const cancellationReads = {
    active: reads.getActiveDownloads,
    pendingIds: () => host.pendingStartIds(),
    getTask: (id: string) => host.getTask(id),
  };
  const awaitCancellation = Effect.fnUntraced(function* (id: string) {
    const accepted = yield* cancelDownload(id);
    yield* controlTurn;
    return accepted;
  }, traceRendererCall("Downloads.awaitCancellation"));
  const cancelAllDownloads = Effect.flatMap(nativeAdoption, (useNative) =>
    (useNative ? cancelAllNativeDownloadTasks : cancelAllDownloadTasksRaw)(cancellationReads, awaitCancellation)
  );
  return Downloads.of({
    prepare: Effect.fn("Downloads.prepare")(function* (options) {
      return yield* metadata.hydrateDownloadMetadata(options);
    }),
    restoreActive: fromNativeSync("Downloads.restoreActive", () => {
      host.restoreActiveDownloads();
    }),
    flushSession: Effect.void,
    updateMaxConcurrent: Effect.fn("Downloads.updateMaxConcurrent")(function* (max) {
      return yield* fromNativeSync("Downloads.updateMaxConcurrent", () => {
        reads.updateMaxConcurrent(max);
      });
    }),
    registerRaw: (event, listener) => {
      host.on(event, listener);
      return () => {
        host.off(event, listener);
      };
    },
    openSocialProfileLogin: Effect.fnUntraced(function* (url) {
      return yield* tryHost("Downloads.openSocialProfileLogin", () =>
        Promise.resolve(host.openSocialProfileLogin(url))
      );
    }, traceRendererCall("Downloads.openSocialProfileLogin")),
    getSocialProfile: Effect.fnUntraced(function* (url) {
      return yield* fromSync("Downloads.getSocialProfile", () => host.getSocialProfile(url));
    }, traceRendererCall("Downloads.getSocialProfile")),
    listSocialProfiles: fromSync("Downloads.listSocialProfiles", () => host.listSocialProfiles()),
    mapSocialProfile: Effect.fnUntraced(function* (url, category) {
      return yield* fromSync("Downloads.mapSocialProfile", () =>
        makeProfileMapping({
          readSettings: () => host.readSettings(),
          runtimeSettings: toSharedSettings,
          acquire: () => host.acquireSocialMapper(),
        }).run(url, category)
      );
    }, traceRendererCall("Downloads.mapSocialProfile")),
    stopSocialProfile: Effect.fnUntraced(function* (url) {
      return yield* tryHost("Downloads.stopSocialProfile", () => Promise.resolve(host.stopSocialProfile(url)));
    }, traceRendererCall("Downloads.stopSocialProfile")),
    downloadSocialProfileItems: Effect.fnUntraced(function* (input) {
      const useNative = yield* nativeAdoption;
      const downloadSavedProfileTasks = useNative ? downloadNativeSavedProfileTasks : downloadSavedProfileTasksRaw;
      const admitProfileDownload = useNative ? admitNativeProfileDownload : admitProfileDownloadRaw;
      const result = yield* downloadSavedProfileTasks(
        input,
        {
          getProfile: (url) => host.getSocialProfile(url),
          uuid: () => host.uuid(),
          restore: () => host.restoreActiveDownloads(),
          start: () => host.startQueue(),
          acquireAdd: () => host.addTask,
          buildInput: (id, options) =>
            buildDownloadTaskInput(id, options, {
              readSettings: () => host.readSettings(),
              runtimeSettings: toSharedSettings,
              resolveKind: resolveDownloadTaskKind,
              resolveSource: resolveSocialSource,
              parseSocialOptions: (value) => host.parseSocialOptions(value),
            }),
          runtimeSettings: () => toSharedSettings(host.readSettings()),
          priority: PRIORITY_USER,
        },
        () =>
          Effect.fnUntraced(function* (request, batch) {
            const pending = yield* admitProfileDownload(
              "Downloads.downloadSocialProfileItems",
              () => host.restoreActiveDownloads(),
              () => host.startQueue(),
              () => host.acquireSocialEnqueue()({ ...request, settings: toSharedSettings(host.readSettings()) }, batch)
            );
            return yield* tryHost("Downloads.downloadSocialProfileItems", () => pending.pending);
          }, traceRendererCall("Downloads.enqueueSavedSocial"))
      );
      return CountResult.make(result);
    }, traceRendererCall("Downloads.downloadSocialProfileItems")),
    inspectSocialMedia: Effect.fnUntraced(function* (url) {
      return yield* tryHost("Downloads.inspectSocialMedia", () => host.inspectSocialMedia(url));
    }, traceRendererCall("Downloads.inspectSocialMedia")),
    downloadSocialMedia: Effect.fnUntraced(function* (request) {
      const useNative = yield* nativeAdoption;
      const admitProfileDownload = useNative ? admitNativeProfileDownload : admitProfileDownloadRaw;
      const pending = yield* admitProfileDownload(
        "Downloads.downloadSocialMedia",
        () => host.restoreActiveDownloads(),
        () => host.startQueue(),
        () => {
          const enqueue = host.acquireSocialEnqueue();
          return enqueue({ ...request, settings: toSharedSettings(host.readSettings()) });
        }
      );
      return yield* tryHost("Downloads.downloadSocialMedia", () => pending.pending);
    }, traceRendererCall("Downloads.downloadSocialMedia")),
    resolveUrl: Effect.fnUntraced(function* (url) {
      return yield* tryHost("Downloads.resolveUrl", () => host.resolveUrl(url));
    }, traceRendererCall("Downloads.resolveUrl")),
    getVideoInfo: Effect.fnUntraced(function* (url) {
      return yield* chooseAdoption(
        () => metadata.fetchVideoInfo(url),
        () => metadata.fetchVideoInfoRaw(url)
      );
    }, traceRendererCall("Downloads.getVideoInfo")),
    getVideoInfoWithCommand: Effect.fnUntraced(function* (url) {
      return yield* chooseAdoption(
        () => metadata.fetchVideoInfoWithCommand(url),
        () => metadata.fetchVideoInfoWithCommandRaw(url)
      );
    }, traceRendererCall("Downloads.getVideoInfoWithCommand")),
    getPlaylistInfo: Effect.fnUntraced(function* (url) {
      return yield* chooseAdoption(
        () => metadata.fetchPlaylistInfo(url),
        () => metadata.fetchPlaylistInfoRaw(url)
      );
    }, traceRendererCall("Downloads.getPlaylistInfo")),
    fanslyProfileCommand: Effect.fnUntraced(function* (input) {
      return yield* tryHost("Downloads.fanslyProfileCommand", () =>
        Promise.resolve(
          makeProfileCommand({
            acquire: () => host.acquireFanslyCommand(),
            parse: (value: Parameters<typeof host.parseFanslyCommand>[0]) => host.parseFanslyCommand(value),
          }).run(input)
        )
      );
    }, traceRendererCall("Downloads.fanslyProfileCommand")),
    listFanslyProfiles: fromSync("Downloads.listFanslyProfiles", () => host.listFanslyProfiles()),
    downloadFanslyProfile: Effect.fnUntraced(function* (input) {
      const useNative = yield* nativeAdoption;
      const admitProfileDownload = useNative ? admitNativeProfileDownload : admitProfileDownloadRaw;
      const pending = yield* admitProfileDownload(
        "Downloads.downloadFanslyProfile",
        () => host.restoreActiveDownloads(),
        () => host.startQueue(),
        () => host.enqueueFanslyProfile(input)
      );
      return yield* tryHost("Downloads.downloadFanslyProfile", () => pending.pending);
    }, traceRendererCall("Downloads.downloadFanslyProfile")),
    onlyFansProfileCommand: Effect.fnUntraced(function* (input) {
      return yield* tryHost("Downloads.onlyFansProfileCommand", () =>
        Promise.resolve(
          makeProfileCommand({
            acquire: () => host.acquireOnlyFansCommand(),
            parse: (value: Parameters<ReturnType<typeof host.acquireOnlyFansCommand>>[0]) => value,
          }).run(input)
        )
      );
    }, traceRendererCall("Downloads.onlyFansProfileCommand")),
    listOnlyFansProfiles: fromSync("Downloads.listOnlyFansProfiles", () => host.listOnlyFansProfiles()),
    downloadOnlyFansProfile: Effect.fnUntraced(function* (input) {
      const useNative = yield* nativeAdoption;
      const admitProfileDownload = useNative ? admitNativeProfileDownload : admitProfileDownloadRaw;
      const pending = yield* admitProfileDownload(
        "Downloads.downloadOnlyFansProfile",
        () => host.restoreActiveDownloads(),
        () => host.startQueue(),
        () => host.enqueueOnlyFansProfile(input)
      );
      return yield* tryHost("Downloads.downloadOnlyFansProfile", () => pending.pending);
    }, traceRendererCall("Downloads.downloadOnlyFansProfile")),
    listInstagramProfiles: fromSync("Downloads.listInstagramProfiles", () => host.listInstagramProfiles()),
    cancelInstagramProfileMapping: Effect.fnUntraced(function* (url) {
      return yield* fromSync("Downloads.cancelInstagramProfileMapping", () => host.cancelInstagramProfileMapping(url));
    }, traceRendererCall("Downloads.cancelInstagramProfileMapping")),
    listMappingJobs: fromSync("Downloads.listMappingJobs", () => host.listMappingJobs()),
    cancelMappingJob: Effect.fnUntraced(function* (id) {
      return yield* tryHost("Downloads.cancelMappingJob", () => host.cancelMappingJob(id));
    }, traceRendererCall("Downloads.cancelMappingJob")),
    inspectInstagramProfile: Effect.fnUntraced(function* (url, categories) {
      return yield* tryHost("Downloads.inspectInstagramProfile", () =>
        Promise.resolve(
          makeProfileInspection({
            readSettings: () => host.readSettings(),
            runtimeSettings: toSharedSettings,
            acquire: () => host.acquireInstagramInspect(),
          }).run(url, categories)
        )
      );
    }, traceRendererCall("Downloads.inspectInstagramProfile")),
    startDownload: Effect.fnUntraced(function* (id, options) {
      return yield* fromSync("Downloads.startDownload", () =>
        startInteractiveDownload(id, options, host.interactiveStartHost())
      );
    }, traceRendererCall("Downloads.startDownload")),
    cancelDownload,
    cancelAllDownloads,
    pauseDownload: Effect.fnUntraced(function* (id) {
      return yield* fromSync("Downloads.pauseDownload", () => pauseOrResumeDownload(id, true, controls));
    }, traceRendererCall("Downloads.pauseDownload")),
    resumeDownload: Effect.fnUntraced(function* (id) {
      return yield* fromSync("Downloads.resumeDownload", () => pauseOrResumeDownload(id, false, controls));
    }, traceRendererCall("Downloads.resumeDownload")),
    retryDownload: Effect.fnUntraced(function* (id) {
      return yield* chooseAdoption(
        () => retryDownloadTask(id, controls),
        () => retryDownloadTaskRaw(id, controls)
      );
    }, traceRendererCall("Downloads.retryDownload")),
    getQueueStatus: fromSync("Downloads.getQueueStatus", reads.getQueueStatus),
    getActiveDownloads: activeDownloads,
    updateDownloadInfo: Effect.fnUntraced(function* (id, updates) {
      return yield* fromSync("Downloads.updateDownloadInfo", () => {
        reads.updateDownloadInfo(id, updates);
      });
    }, traceRendererCall("Downloads.updateDownloadInfo")),
    startPlaylistDownload: Effect.fnUntraced(function* (options) {
      const useNative = yield* nativeAdoption;
      const startPlaylistDownloadTask = useNative ? startNativePlaylistDownloadTask : startPlaylistDownloadTaskRaw;
      const result = yield* startPlaylistDownloadTask(
        options,
        {
          restore: () => host.restoreActiveDownloads(),
          start: () => host.startQueue(),
          now: () => host.now(),
          random: () => host.random(),
          readSettings: () => host.readSettings(),
          joinPath: (...parts) => host.joinPath(...parts),
          mkdir: (directory) => host.mkdir(directory),
          warn: (message, original) => host.warn(message, original),
          error: (message, original) => host.error(message, original),
          acquireAdd: () => host.addTask,
          runtimeSettings: toSharedSettings,
          priority: PRIORITY_USER,
        },
        () => (url) =>
          chooseAdoption(
            () => metadata.fetchPlaylistInfo(url),
            () => metadata.fetchPlaylistInfoRaw(url)
          )
      );
      return PlaylistDownloadResult.make({
        ...result,
        entries: Arr.map(result.entries, (entry) => PlaylistDownloadEntry.make(entry)),
      });
    }, traceRendererCall("Downloads.startPlaylistDownload")),
    startInstagramProfileDownload: Effect.fnUntraced(function* (input) {
      const useNative = yield* nativeAdoption;
      const admitProfileDownload = useNative ? admitNativeProfileDownload : admitProfileDownloadRaw;
      const pending = yield* admitProfileDownload(
        "Downloads.startInstagramProfileDownload",
        () => host.restoreActiveDownloads(),
        () => host.startQueue(),
        () => host.enqueueInstagramProfile({ ...input, settings: toSharedSettings(host.readSettings()) })
      );
      return yield* tryHost("Downloads.startInstagramProfileDownload", () => pending.pending);
    }, traceRendererCall("Downloads.startInstagramProfileDownload")),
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
