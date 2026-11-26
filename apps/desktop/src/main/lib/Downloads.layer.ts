import { resolveDownloadTaskKind } from "@vidbee/downloader-core";
import { resolveSocialSource } from "@vidbee/downloader-core/social-media";
import { isLibraryTaskKind, PRIORITY_USER } from "@vidbee/task-queue/types";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CountResult, PlaylistDownloadEntry, PlaylistDownloadResult } from "../../shared/Downloads.model.js";
import { toSharedSettings } from "../download-engine/args-builder.js";
import { DesktopMetadata } from "./DesktopMetadata.service.js";
import { Downloads } from "./Downloads.service.js";
import {
  admitProfileDownload,
  buildDownloadTaskInput,
  cancelAllDownloadTasks,
  cancelDownloadTask,
  controlTurn,
  downloadSavedProfileTasks,
  makeDownloadReads,
  makeProfileCommand,
  makeProfileInspection,
  makeProfileMapping,
  pauseOrResumeDownload,
  retryDownloadTask,
  startPlaylistDownloadTask,
} from "./DownloadsControl.driver.js";
import { DownloadsFacadeHost } from "./DownloadsFacadeHost.service.js";
import { carry, tryHost, unwrapLegacy } from "./MediaFiles.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { DownloadItem } from "../../shared/Downloads.model.js";
import type { SocialRequest } from "./Downloads.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

const fromSync = <A>(operation: string, run: () => A): Effect.Effect<A, MainFailure> =>
  Effect.try({
    try: () => run(),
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
  const cancelDownload = Effect.fn("Downloads.cancelDownload")((id: string) => cancelDownloadTask(id, cancellation));
  const cancelAllDownloads = cancelAllDownloadTasks(
    {
      active: reads.getActiveDownloads,
      pendingIds: () => host.pendingStartIds(),
      getTask: (id) => host.getTask(id),
    },
    Effect.fn("Downloads.awaitCancellation")(function* (id) {
      const accepted = yield* cancelDownload(id);
      yield* controlTurn;
      return accepted;
    })
  );
  return Downloads.of({
    prepare: Effect.fn("Downloads.prepare")(function* (options) {
      return yield* metadata.hydrateDownloadMetadata(options);
    }),
    restoreActive: fromSync("Downloads.restoreActive", () => {
      host.restoreActiveDownloads();
    }),
    flushSession: Effect.void,
    updateMaxConcurrent: Effect.fn("Downloads.updateMaxConcurrent")(function* (max) {
      return yield* fromSync("Downloads.updateMaxConcurrent", () => {
        reads.updateMaxConcurrent(max);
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
      return yield* fromSync("Downloads.getSocialProfile", () => host.getSocialProfile(url));
    }),
    listSocialProfiles: fromSync("Downloads.listSocialProfiles", () => host.listSocialProfiles()),
    mapSocialProfile: Effect.fn("Downloads.mapSocialProfile")(function* (url, category) {
      return yield* fromSync("Downloads.mapSocialProfile", () =>
        makeProfileMapping({
          readSettings: () => host.readSettings(),
          runtimeSettings: toSharedSettings,
          acquire: () => host.acquireSocialMapper(),
        }).run(url, category)
      );
    }),
    stopSocialProfile: Effect.fn("Downloads.stopSocialProfile")(function* (url) {
      return yield* tryHost("Downloads.stopSocialProfile", () => host.stopSocialProfile(url));
    }),
    downloadSocialProfileItems: Effect.fn("Downloads.downloadSocialProfileItems")(function* (input) {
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
          Effect.fn("Downloads.enqueueSavedSocial")(function* (request, batch) {
            const pending = yield* admitProfileDownload(
              "Downloads.downloadSocialProfileItems",
              () => host.restoreActiveDownloads(),
              () => host.startQueue(),
              () => host.acquireSocialEnqueue()({ ...request, settings: toSharedSettings(host.readSettings()) }, batch)
            );
            return yield* tryHost("Downloads.downloadSocialProfileItems", () => pending.pending);
          })
      );
      return CountResult.make(result);
    }),
    inspectSocialMedia: Effect.fn("Downloads.inspectSocialMedia")(function* (url) {
      return yield* tryHost("Downloads.inspectSocialMedia", () => host.inspectSocialMedia(url));
    }),
    downloadSocialMedia: Effect.fn("Downloads.downloadSocialMedia")(function* (request) {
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
    }),
    resolveUrl: Effect.fn("Downloads.resolveUrl")(function* (url) {
      return yield* tryHost("Downloads.resolveUrl", () => host.resolveUrl(url));
    }),
    getVideoInfo: Effect.fn("Downloads.getVideoInfo")(function* (url) {
      return yield* metadata.fetchVideoInfo(url);
    }),
    getVideoInfoWithCommand: Effect.fn("Downloads.getVideoInfoWithCommand")(function* (url) {
      return yield* metadata.fetchVideoInfoWithCommand(url);
    }),
    getPlaylistInfo: Effect.fn("Downloads.getPlaylistInfo")(function* (url) {
      return yield* metadata.fetchPlaylistInfo(url);
    }),
    fanslyProfileCommand: Effect.fn("Downloads.fanslyProfileCommand")(function* (input) {
      return yield* tryHost("Downloads.fanslyProfileCommand", () =>
        Promise.resolve(
          makeProfileCommand({
            acquire: () => host.acquireFanslyCommand(),
            parse: (value: Parameters<typeof host.parseFanslyCommand>[0]) => host.parseFanslyCommand(value),
          }).run(input)
        )
      );
    }),
    listFanslyProfiles: fromSync("Downloads.listFanslyProfiles", () => host.listFanslyProfiles()),
    downloadFanslyProfile: Effect.fn("Downloads.downloadFanslyProfile")(function* (input) {
      const pending = yield* admitProfileDownload(
        "Downloads.downloadFanslyProfile",
        () => host.restoreActiveDownloads(),
        () => host.startQueue(),
        () => host.enqueueFanslyProfile(input)
      );
      return yield* tryHost("Downloads.downloadFanslyProfile", () => pending.pending);
    }),
    onlyFansProfileCommand: Effect.fn("Downloads.onlyFansProfileCommand")(function* (input) {
      return yield* tryHost("Downloads.onlyFansProfileCommand", () =>
        Promise.resolve(
          makeProfileCommand({
            acquire: () => host.acquireOnlyFansCommand(),
            parse: (value: Parameters<ReturnType<typeof host.acquireOnlyFansCommand>>[0]) => value,
          }).run(input)
        )
      );
    }),
    listOnlyFansProfiles: fromSync("Downloads.listOnlyFansProfiles", () => host.listOnlyFansProfiles()),
    downloadOnlyFansProfile: Effect.fn("Downloads.downloadOnlyFansProfile")(function* (input) {
      const pending = yield* admitProfileDownload(
        "Downloads.downloadOnlyFansProfile",
        () => host.restoreActiveDownloads(),
        () => host.startQueue(),
        () => host.enqueueOnlyFansProfile(input)
      );
      return yield* tryHost("Downloads.downloadOnlyFansProfile", () => pending.pending);
    }),
    listInstagramProfiles: fromSync("Downloads.listInstagramProfiles", () => host.listInstagramProfiles()),
    cancelInstagramProfileMapping: Effect.fn("Downloads.cancelInstagramProfileMapping")(function* (url) {
      return yield* fromSync("Downloads.cancelInstagramProfileMapping", () => host.cancelInstagramProfileMapping(url));
    }),
    inspectInstagramProfile: Effect.fn("Downloads.inspectInstagramProfile")(function* (url, categories) {
      return yield* tryHost("Downloads.inspectInstagramProfile", () =>
        Promise.resolve(
          makeProfileInspection({
            readSettings: () => host.readSettings(),
            runtimeSettings: toSharedSettings,
            acquire: () => host.acquireInstagramInspect(),
          }).run(url, categories)
        )
      );
    }),
    startDownload: Effect.fn("Downloads.startDownload")(function* (id, options) {
      return yield* fromSync("Downloads.startDownload", () => host.startDownload(id, options));
    }),
    cancelDownload,
    cancelAllDownloads,
    pauseDownload: Effect.fn("Downloads.pauseDownload")((id) =>
      fromSync("Downloads.pauseDownload", () => pauseOrResumeDownload(id, true, controls))
    ),
    resumeDownload: Effect.fn("Downloads.resumeDownload")((id) =>
      fromSync("Downloads.resumeDownload", () => pauseOrResumeDownload(id, false, controls))
    ),
    retryDownload: Effect.fn("Downloads.retryDownload")((id) => retryDownloadTask(id, controls)),
    getQueueStatus: fromSync("Downloads.getQueueStatus", reads.getQueueStatus),
    getActiveDownloads: activeDownloads,
    updateDownloadInfo: Effect.fn("Downloads.updateDownloadInfo")(function* (id, updates) {
      return yield* fromSync("Downloads.updateDownloadInfo", () => {
        reads.updateDownloadInfo(id, updates);
      });
    }),
    startPlaylistDownload: Effect.fn("Downloads.startPlaylistDownload")(function* (options) {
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
        () => (url) => metadata.fetchPlaylistInfo(url)
      );
      return PlaylistDownloadResult.make({
        ...result,
        entries: Arr.map(result.entries, (entry) => PlaylistDownloadEntry.make(entry)),
      });
    }),
    startInstagramProfileDownload: Effect.fn("Downloads.startInstagramProfileDownload")(function* (input) {
      const pending = yield* admitProfileDownload(
        "Downloads.startInstagramProfileDownload",
        () => host.restoreActiveDownloads(),
        () => host.startQueue(),
        () => host.enqueueInstagramProfile({ ...input, settings: toSharedSettings(host.readSettings()) })
      );
      return yield* tryHost("Downloads.startInstagramProfileDownload", () => pending.pending);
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
