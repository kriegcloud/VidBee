import { resolveDownloadTaskKind, shouldUseGalleryDl } from "@vidbee/downloader-core";
import { isMappedProfilePostUrl } from "@vidbee/downloader-core/mapped-profile-source";
import { planPlaylistDownloadOrder, playlistEntryGroupKey } from "@vidbee/downloader-core/playlist-plan";
import { resolveSocialSource } from "@vidbee/downloader-core/social-media";
import { isLibraryTaskKind, PRIORITY_USER } from "@vidbee/task-queue/types";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { CountResult, PlaylistDownloadEntry, PlaylistDownloadResult } from "../../shared/Downloads.model.js";
import { toSharedSettings } from "../download-engine/args-builder.js";
import { DesktopMetadata } from "./DesktopMetadata.service.js";
import { Downloads } from "./Downloads.service.js";
import { controlTurn, makeDownloadReads, startHost } from "./DownloadsControl.driver.js";
import { DownloadsFacadeHost } from "./DownloadsFacadeHost.service.js";
import { carry, tryHost, unwrapLegacy } from "./MediaFiles.driver.js";
import type { TaskStatus } from "@vidbee/task-queue/Task.model";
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

const nonTerminal = HashSet.fromIterable<TaskStatus>(["queued", "running", "processing", "paused", "retry-scheduled"]);

const spreadSettings = (value: unknown): object => {
  if (typeof value === "string") return value.length === 0 ? {} : { ...Str.split(value, "") };
  if (typeof value === "function") return { ...value };
  return typeof value === "object" && value !== null ? { ...value } : {};
};

const sanitizePathSegment = (value: string): string =>
  pipe(value, Str.replace(/[\\/:*?"<>|]+/g, " "), Str.replace(/\s+/g, " "), Str.trim, Str.slice(0, 120)) || "Playlist";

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
  const activeDownloads = fromSync("Downloads.getActiveDownloads", reads.getActiveDownloads);
  const cancelDownload = Effect.fn("Downloads.cancelDownload")(function* (id: string) {
    const operation = "Downloads.cancelDownload";
    yield* fromSync(operation, host.restoreActiveDownloads);
    const pending = yield* fromSync(operation, () => host.getPendingStart(id));
    if (pending !== undefined) {
      yield* fromSync(operation, () => {
        pending.cancelled = true;
        host.deletePendingStart(id);
        host.emitCancelled(id);
      });
      return true;
    }
    const task = yield* fromSync(operation, () => host.getTask(id));
    if (task === undefined) return false;
    return yield* tryHost(operation, () => host.cancelTask(id, "user")).pipe(
      Effect.as(true),
      Effect.catch((failure) =>
        fromSync(operation, () => {
          host.error("download-facade: cancelDownload failed", failure.original);
          return false;
        })
      )
    );
  });
  const cancelAllDownloads = Effect.fn("Downloads.cancelAllDownloads")(function* () {
    const active = yield* activeDownloads;
    const ids = yield* fromSync("Downloads.cancelAllDownloads", () =>
      Arr.dedupe([...Arr.map(active, (item) => item.id), ...host.pendingStartIds()])
    );
    let cancelled = 0;
    let failed = 0;
    for (const id of ids) {
      const accepted = yield* cancelDownload(id);
      yield* controlTurn;
      if (accepted) cancelled += 1;
      else {
        const task = yield* fromSync("Downloads.cancelAllDownloads", () => host.getTask(id));
        if (task !== undefined && HashSet.has(nonTerminal, task.status)) failed += 1;
      }
    }
    return { cancelled, failed };
  });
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
      return yield* fromSync("Downloads.mapSocialProfile", () => {
        const map = host.acquireSocialMapper();
        return map(url, category, toSharedSettings(host.readSettings()));
      });
    }),
    stopSocialProfile: Effect.fn("Downloads.stopSocialProfile")(function* (url) {
      return yield* tryHost("Downloads.stopSocialProfile", () => host.stopSocialProfile(url));
    }),
    downloadSocialProfileItems: Effect.fn("Downloads.downloadSocialProfileItems")(function* (input) {
      const operation = "Downloads.downloadSocialProfileItems";
      const profile = yield* fromSync(operation, () => host.getSocialProfile(input.url));
      const items = yield* fromSync(operation, () => {
        const category = profile.categories[input.category];
        const saved = category === undefined || category === null ? [] : category.items;
        const selected = Arr.filter(saved, (item, index) => index in saved && input.ids.includes(item.id));
        if (selected.length !== HashSet.size(HashSet.fromIterable(input.ids))) {
          throw new Error("Some selected posts are no longer in the saved profile map.");
        }
        if (Arr.some(selected, (item) => !isMappedProfilePostUrl(profile.platform, item.url))) {
          throw new Error("Saved profile contains an invalid post URL.");
        }
        return selected;
      });
      const batch = yield* fromSync(operation, () => ({
        id: `social_profile_${host.uuid()}`,
        title: `@${profile.owner}`,
      }));
      if (profile.platform !== "x" && profile.platform !== "tiktok") {
        yield* fromSync(operation, host.restoreActiveDownloads);
        yield* tryHost(operation, () => host.startQueue());
        for (const [index, item] of items.entries()) {
          const id = yield* fromSync(operation, host.uuid);
          yield* tryHost(operation, () => {
            const singleVideo = !shouldUseGalleryDl(item.url) && item.videos > 0;
            const settings = host.readSettings();
            const downloadPath =
              (input.destination === undefined || input.destination === null ? "" : Str.trim(input.destination)) ||
              settings.downloadPath ||
              "";
            return host.addTask({
              id,
              input: {
                url: item.url,
                kind: singleVideo ? "video" : resolveDownloadTaskKind(item.url, "video"),
                subscriptionId: undefined,
                title: item.title,
                thumbnail: undefined,
                options: {
                  type: "video",
                  singleVideo,
                  socialMedia: undefined,
                  sourceMediaKind: resolveSocialSource(item.url) !== null && !singleVideo ? "mixed" : undefined,
                  format: undefined,
                  audioFormat: undefined,
                  audioFormatIds: undefined,
                  startTime: undefined,
                  endTime: undefined,
                  customDownloadPath: input.destination || downloadPath,
                  customFilenameTemplate: undefined,
                  containerFormat: undefined,
                  settings: toSharedSettings(settings),
                  clientId: id,
                  origin: "manual",
                  tags: undefined,
                  downloadPath,
                  description: undefined,
                  channel: undefined,
                  uploader: undefined,
                  viewCount: undefined,
                  duration: undefined,
                  selectedFormat: undefined,
                  batchId: batch.id,
                  batchKind: "social-media",
                  batchTitle: batch.title,
                  batchOrder: index,
                },
              },
              priority: PRIORITY_USER,
            });
          });
        }
        return CountResult.make({ count: items.length });
      }
      let count = 0;
      for (const [index, item] of items.entries()) {
        const request = yield* fromSync(operation, () => ({
          url: item.url,
          customDownloadPath: input.destination,
          settings: toSharedSettings(host.readSettings()),
        }));
        yield* fromSync(operation, host.restoreActiveDownloads);
        yield* tryHost(operation, () => host.startQueue());
        const result = yield* tryHost(operation, () => {
          const enqueue = host.acquireSocialEnqueue();
          return enqueue({ ...request, settings: toSharedSettings(host.readSettings()) }, { ...batch, order: index });
        });
        count += result.ids.length;
      }
      return CountResult.make({ count });
    }),
    inspectSocialMedia: Effect.fn("Downloads.inspectSocialMedia")(function* (url) {
      return yield* tryHost("Downloads.inspectSocialMedia", () => host.inspectSocialMedia(url));
    }),
    downloadSocialMedia: Effect.fn("Downloads.downloadSocialMedia")(function* (request) {
      yield* fromSync("Downloads.downloadSocialMedia", host.restoreActiveDownloads);
      yield* tryHost("Downloads.downloadSocialMedia", () => host.startQueue());
      return yield* tryHost("Downloads.downloadSocialMedia", () => {
        const enqueue = host.acquireSocialEnqueue();
        return enqueue({ ...request, settings: toSharedSettings(host.readSettings()) });
      });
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
      return yield* tryHost("Downloads.fanslyProfileCommand", () => host.fanslyProfileCommand(input));
    }),
    listFanslyProfiles: fromSync("Downloads.listFanslyProfiles", () => host.listFanslyProfiles()),
    downloadFanslyProfile: Effect.fn("Downloads.downloadFanslyProfile")(function* (input) {
      yield* fromSync("Downloads.downloadFanslyProfile", host.restoreActiveDownloads);
      yield* tryHost("Downloads.downloadFanslyProfile", () => host.startQueue());
      return yield* tryHost("Downloads.downloadFanslyProfile", () => host.enqueueFanslyProfile(input));
    }),
    onlyFansProfileCommand: Effect.fn("Downloads.onlyFansProfileCommand")(function* (input) {
      return yield* tryHost("Downloads.onlyFansProfileCommand", () => host.onlyFansProfileCommand(input));
    }),
    listOnlyFansProfiles: fromSync("Downloads.listOnlyFansProfiles", () => host.listOnlyFansProfiles()),
    downloadOnlyFansProfile: Effect.fn("Downloads.downloadOnlyFansProfile")(function* (input) {
      yield* fromSync("Downloads.downloadOnlyFansProfile", host.restoreActiveDownloads);
      yield* tryHost("Downloads.downloadOnlyFansProfile", () => host.startQueue());
      return yield* tryHost("Downloads.downloadOnlyFansProfile", () => host.enqueueOnlyFansProfile(input));
    }),
    listInstagramProfiles: fromSync("Downloads.listInstagramProfiles", () => host.listInstagramProfiles()),
    cancelInstagramProfileMapping: Effect.fn("Downloads.cancelInstagramProfileMapping")(function* (url) {
      return yield* fromSync("Downloads.cancelInstagramProfileMapping", () => host.cancelInstagramProfileMapping(url));
    }),
    inspectInstagramProfile: Effect.fn("Downloads.inspectInstagramProfile")(function* (url, categories) {
      return yield* tryHost("Downloads.inspectInstagramProfile", () =>
        host.inspectInstagramProfile(url, toSharedSettings(host.readSettings()), categories)
      );
    }),
    startDownload: Effect.fn("Downloads.startDownload")(function* (id, options) {
      return yield* fromSync("Downloads.startDownload", () => host.startDownload(id, options));
    }),
    cancelDownload,
    cancelAllDownloads: cancelAllDownloads(),
    pauseDownload: Effect.fn("Downloads.pauseDownload")(function* (id) {
      yield* fromSync("Downloads.pauseDownload", host.restoreActiveDownloads);
      const task = yield* fromSync("Downloads.pauseDownload", () => host.getTask(id));
      if (task === undefined) return false;
      yield* startHost(
        "Downloads.pauseDownload",
        () => host.pauseTask(id, "user"),
        (error) => {
          host.error("download-facade: pauseDownload failed", error);
        }
      );
      return true;
    }),
    resumeDownload: Effect.fn("Downloads.resumeDownload")(function* (id) {
      yield* fromSync("Downloads.resumeDownload", host.restoreActiveDownloads);
      const task = yield* fromSync("Downloads.resumeDownload", () => host.getTask(id));
      if (task === undefined) return false;
      yield* startHost(
        "Downloads.resumeDownload",
        () => host.resumeTask(id),
        (error) => {
          host.error("download-facade: resumeDownload failed", error);
        }
      );
      return true;
    }),
    retryDownload: Effect.fn("Downloads.retryDownload")(function* (id) {
      yield* fromSync("Downloads.retryDownload", host.restoreActiveDownloads);
      yield* tryHost("Downloads.retryDownload", () => host.startQueue());
      const task = yield* fromSync("Downloads.retryDownload", () => host.getTask(id));
      if (task?.kind === "social-media" && task.status === "completed") {
        yield* tryHost("Downloads.retryDownload", () =>
          host.addTask({
            input: { ...task.input, options: { ...task.input.options, settings: host.readRuntimeSettings() } },
            groupKey: task.groupKey,
          })
        );
        return true;
      }
      if (task === undefined || (task.status !== "failed" && task.status !== "cancelled")) return false;
      const saved = yield* fromSync("Downloads.retryDownload", () => {
        const options = task.input.options ?? {};
        return { options, previousSettings: options.settings ?? {} };
      });
      const current = yield* fromSync("Downloads.retryDownload", host.readRuntimeSettings);
      yield* tryHost("Downloads.retryDownload", () =>
        host.retryTask(id, {
          ...saved.options,
          settings: {
            ...spreadSettings(saved.previousSettings),
            browserForCookies: current.browserForCookies,
            cookiesPath: current.cookiesPath,
            proxy: current.proxy,
          },
        })
      );
      return true;
    }),
    getQueueStatus: fromSync("Downloads.getQueueStatus", reads.getQueueStatus),
    getActiveDownloads: activeDownloads,
    updateDownloadInfo: Effect.fn("Downloads.updateDownloadInfo")(function* (id, updates) {
      return yield* fromSync("Downloads.updateDownloadInfo", () => {
        reads.updateDownloadInfo(id, updates);
      });
    }),
    startPlaylistDownload: Effect.fn("Downloads.startPlaylistDownload")(function* (options) {
      const operation = "Downloads.startPlaylistDownload";
      yield* fromSync(operation, host.restoreActiveDownloads);
      yield* tryHost(operation, () => host.startQueue());
      const playlist = yield* metadata.fetchPlaylistInfo(options.url);
      const groupId = yield* fromSync(
        operation,
        () => `playlist_group_${host.now()}_${pipe(host.random().toString(36), Str.slice(2, 8))}`
      );
      if (playlist.entryCount === 0) {
        yield* fromSync(operation, () => host.warn("Playlist has no entries:", options.url));
        return PlaylistDownloadResult.make({
          groupId,
          playlistId: playlist.id,
          playlistTitle: playlist.title,
          type: options.type,
          totalCount: 0,
          startIndex: 0,
          endIndex: 0,
          entries: [],
        });
      }
      const selected = yield* fromSync(operation, () => {
        if (options.entryIds !== undefined && options.entryIds !== null && options.entryIds.length > 0) {
          const ids = HashSet.fromIterable(options.entryIds);
          return Arr.filter(
            playlist.entries,
            (entry, index) => index in playlist.entries && HashSet.has(ids, entry.id)
          );
        }
        const requestedStart = Math.max((options.startIndex ?? 1) - 1, 0);
        const hasEnd = Boolean(options.endIndex);
        const requestedEnd = hasEnd
          ? Math.min((options.endIndex ?? 0) - 1, playlist.entryCount - 1)
          : playlist.entryCount - 1;
        return playlist.entries.slice(
          Math.min(requestedStart, requestedEnd),
          Math.max(requestedStart, requestedEnd) + 1
        );
      });
      const settings = yield* fromSync(operation, host.readSettings);
      const resolvedDownloadPath = yield* fromSync(
        operation,
        () =>
          (options.customDownloadPath === undefined || options.customDownloadPath === null
            ? ""
            : Str.trim(options.customDownloadPath)) ||
          host.joinPath(settings.downloadPath, "Playlists", sanitizePathSegment(playlist.title))
      );
      if (resolvedDownloadPath.length > 0) {
        yield* fromSync(operation, () => host.mkdir(resolvedDownloadPath)).pipe(
          Effect.catch((failure) =>
            fromSync(operation, () =>
              host.warn("download-facade: failed to ensure download directory", failure.original)
            )
          )
        );
      }
      const entries: PlaylistDownloadResult["entries"] = [];
      const ordered = yield* fromSync(operation, () => planPlaylistDownloadOrder(selected));
      for (const entry of ordered) {
        yield* tryHost(operation, () =>
          host.addTask({
            input: {
              url: entry.url,
              kind: options.type === "audio" ? "audio" : "video",
              title: entry.title,
              thumbnail: entry.thumbnail,
              playlistId: groupId,
              playlistIndex: entry.index,
              options: {
                type: options.type,
                format: options.format,
                audioFormat: options.type === "audio" ? options.format : undefined,
                customDownloadPath: resolvedDownloadPath,
                containerFormat: options.containerFormat,
                settings: toSharedSettings(settings),
                title: entry.title,
                thumbnail: entry.thumbnail,
                playlistTitle: playlist.title,
                playlistSize: selected.length,
                mediaKind: entry.mediaKind,
                origin: "manual",
              },
            },
            priority: PRIORITY_USER,
            groupKey: playlistEntryGroupKey(entry, `playlist:${groupId}`),
          })
        ).pipe(
          Effect.flatMap((result) =>
            fromSync(operation, () => {
              entries.push(
                PlaylistDownloadEntry.make({
                  downloadId: result.id,
                  entryId: entry.id,
                  title: entry.title,
                  url: entry.url,
                  index: entry.index,
                })
              );
            })
          ),
          Effect.catch((failure) =>
            fromSync(operation, () =>
              host.error("download-facade: failed to enqueue playlist entry", { entry, err: failure.original })
            )
          )
        );
      }
      return PlaylistDownloadResult.make({
        groupId,
        playlistId: playlist.id,
        playlistTitle: playlist.title,
        type: options.type,
        totalCount: selected.length,
        startIndex: selected[0]?.index ?? 0,
        endIndex: selected.at(-1)?.index ?? 0,
        entries,
      });
    }),
    startInstagramProfileDownload: Effect.fn("Downloads.startInstagramProfileDownload")(function* (input) {
      yield* fromSync("Downloads.startInstagramProfileDownload", host.restoreActiveDownloads);
      yield* tryHost("Downloads.startInstagramProfileDownload", () => host.startQueue());
      return yield* tryHost("Downloads.startInstagramProfileDownload", () =>
        host.enqueueInstagramProfile({ ...input, settings: toSharedSettings(host.readSettings()) })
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
