import type {
  InstagramProfileCategory,
  InstagramProfileDownloadInput,
  InstagramProfileDownloadResult,
  InstagramProfileInspection,
} from "@vidbee/downloader-core";
import type { CookieHealth, InstalledCookieBrowser } from "@vidbee/downloader-core/cookie-setup";
import type { OnlyFansCommand, OnlyFansDownload } from "@vidbee/downloader-core/onlyfans-profile";
import type { SocialMediaDownloadRequest } from "@vidbee/downloader-core/social-media-service";

/** Mutable playback availability accepted by the legacy positional method.
 * @category type-level
 * @since 0.0.0
 */
export interface AppIconMenuState {
  canNext: boolean;
  canPrevious: boolean;
  canToggle: boolean;
  playing: boolean;
}

import type {
  PlayerAttachInput as NativePlayerInput,
  PlayerAttachResult as NativePlayerResult,
} from "../Downloads.model";
import type { ExtensionCookieConnection } from "../extension-cookies";
import type {
  DownloadHistoryItem,
  DownloadItem,
  DownloadOptions,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfo,
  VideoInfoCommandResult,
} from "../types";

/** Structural legacy player signature projected from the existing strict schema.
 * @category type-level
 * @since 0.0.0
 */
export type PlayerAttachInput = Pick<NativePlayerInput, "filePath">;
/** Structural legacy player signature projected from the existing strict schema.
 * @category type-level
 * @since 0.0.0
 */
export type PlayerAttachResult = Pick<NativePlayerResult, "playablePath" | "reason">;

import type { ShareCardPayload } from "./share-card";

interface IpcContext {
  readonly event: unknown;
  readonly sender: unknown;
}
/** Nullish local poster inputs accepted by the legacy positional method.
 * @category type-level
 * @since 0.0.0
 */
export interface LocalPosterRequest {
  /** A collection output directory when there is no single file. */
  directory?: string | null;
  /** The saved file resolved by the renderer. */
  filePath?: string | null;
}
/** Optional source attribution retained by legacy file exports.
 * @category type-level
 * @since 0.0.0
 */
export interface ExportVideoSource {
  label?: string;
  url: string;
}
/** Existing main capability signatures, shared without importing later-domain IPC contracts.
 * @category type-level
 * @since 0.0.0
 */
export interface LegacyCapabilityServices {
  browserCookies: {
    listInstalledBrowsers(_context: IpcContext): InstalledCookieBrowser[];
    getExtensionConnection(_context: IpcContext): ExtensionCookieConnection;
    setExtensionSourceOrder(_context: IpcContext, sourceIds: string[]): ExtensionCookieConnection;
    removeExtensionSource(_context: IpcContext, sourceId: string): ExtensionCookieConnection;
    inspectCookieHealth(
      _context: IpcContext,
      input: {
        browser: string;
        profile: string;
        cookiesPath: string;
      }
    ): Promise<CookieHealth>;
    getBrowserProfilePath(_context: IpcContext, browser: string): string;
    validateBrowserProfilePath(
      _context: IpcContext,
      browser: string,
      profilePath: string
    ): {
      valid: boolean;
      reason?: string;
    };
  };
  download: {
    fanslyProfileCommand(
      _context: IpcContext,
      input: OnlyFansCommand
    ): Promise<{
      username: string;
      profileUrl: string;
      chatId?: string | undefined;
      chatRoute?: "gallery" | "messages" | "opened" | "photos" | "purchased" | "videos" | undefined;
      purchasedUserId?: string | undefined;
      purchasedRoute?: "all" | "messages" | "photos" | "posts" | "videos" | undefined;
      creatorUsername?: string | undefined;
      linkedChatId?: string | undefined;
      state: "auth-required" | "complete" | "error" | "idle" | "mapping" | "partial";
      category?: "media" | "photos" | "posts" | "videos" | undefined;
      updatedAt: number;
      pages: number;
      items: {
        id: string;
        postId: string;
        category: "photos" | "videos";
        state: "available" | "drm" | "locked" | "unsupported";
        downloaded: boolean;
      }[];
      error?: string | undefined;
    }>;
    listFanslyProfiles(_context: IpcContext): {
      username: string;
      profileUrl: string;
      chatId?: string | undefined;
      chatRoute?: "gallery" | "messages" | "opened" | "photos" | "purchased" | "videos" | undefined;
      purchasedUserId?: string | undefined;
      purchasedRoute?: "all" | "messages" | "photos" | "posts" | "videos" | undefined;
      creatorUsername?: string | undefined;
      linkedChatId?: string | undefined;
      state: "auth-required" | "complete" | "error" | "idle" | "mapping" | "partial";
      category?: "media" | "photos" | "posts" | "videos" | undefined;
      updatedAt: number;
      pages: number;
      items: {
        id: string;
        postId: string;
        category: "photos" | "videos";
        state: "available" | "drm" | "locked" | "unsupported";
        downloaded: boolean;
      }[];
      error?: string | undefined;
    }[];
    downloadFanslyProfile(
      _context: IpcContext,
      input: OnlyFansDownload
    ): Promise<{
      count: number;
    }>;
    onlyFansProfileCommand(
      _context: IpcContext,
      input: OnlyFansCommand
    ): Promise<{
      username: string;
      profileUrl: string;
      chatId?: string | undefined;
      chatRoute?: "gallery" | "messages" | "opened" | "photos" | "purchased" | "videos" | undefined;
      purchasedUserId?: string | undefined;
      purchasedRoute?: "all" | "messages" | "photos" | "posts" | "videos" | undefined;
      creatorUsername?: string | undefined;
      linkedChatId?: string | undefined;
      state: "auth-required" | "complete" | "error" | "idle" | "mapping" | "partial";
      category?: "media" | "photos" | "posts" | "videos" | undefined;
      updatedAt: number;
      pages: number;
      items: {
        id: string;
        postId: string;
        category: "photos" | "videos";
        state: "available" | "drm" | "locked" | "unsupported";
        downloaded: boolean;
      }[];
      error?: string | undefined;
    }>;
    listOnlyFansProfiles(_context: IpcContext): {
      username: string;
      profileUrl: string;
      chatId?: string | undefined;
      chatRoute?: "gallery" | "messages" | "opened" | "photos" | "purchased" | "videos" | undefined;
      purchasedUserId?: string | undefined;
      purchasedRoute?: "all" | "messages" | "photos" | "posts" | "videos" | undefined;
      creatorUsername?: string | undefined;
      linkedChatId?: string | undefined;
      state: "auth-required" | "complete" | "error" | "idle" | "mapping" | "partial";
      category?: "media" | "photos" | "posts" | "videos" | undefined;
      updatedAt: number;
      pages: number;
      items: {
        id: string;
        postId: string;
        category: "photos" | "videos";
        state: "available" | "drm" | "locked" | "unsupported";
        downloaded: boolean;
      }[];
      error?: string | undefined;
    }[];
    downloadOnlyFansProfile(
      _context: IpcContext,
      input: OnlyFansDownload
    ): Promise<{
      count: number;
    }>;
    inspectSocialMedia(
      _context: IpcContext,
      url: string
    ): Promise<{
      source: {
        platform: "instagram" | "reddit" | "tiktok" | "x";
        url: string;
        kind: "feed" | "image" | "post" | "profile" | "unsupported";
        category: string;
        owner: string;
        supportsThread: boolean;
        requiresAuth: boolean;
        categories: {
          key: string;
          url: string;
          requiresAuth: boolean;
        }[];
      };
      preview: {
        posts: number;
        images: number;
        videos: number;
        limited: boolean;
      };
    }>;
    openSocialProfileLogin(_context: IpcContext, url: string): Promise<void>;
    getSocialProfile(
      _context: IpcContext,
      url: string
    ): import("@vidbee/downloader-core/social-media-service").SocialMappedProfile;
    listSocialProfiles(
      _context: IpcContext
    ): import("@vidbee/downloader-core/social-media-service").SocialMappedProfile[];
    mapSocialProfile(
      _context: IpcContext,
      url: string,
      category: string
    ): import("@vidbee/downloader-core/social-media-service").SocialMappedProfile;
    stopSocialProfile(
      _context: IpcContext,
      url: string
    ): Promise<import("@vidbee/downloader-core/social-media-service").SocialMappedProfile>;
    downloadSocialProfileItems(
      _context: IpcContext,
      url: string,
      category: string,
      ids: string[],
      destination?: string
    ): Promise<{
      count: number;
    }>;
    downloadSocialMedia(
      _context: IpcContext,
      request: SocialMediaDownloadRequest
    ): Promise<{
      groupId: string;
      ids: string[];
    }>;
    getVideoInfo(_context: IpcContext, url: string): Promise<VideoInfo>;
    resolveUrl(_context: IpcContext, url: string): Promise<string>;
    getVideoInfoWithCommand(_context: IpcContext, url: string): Promise<VideoInfoCommandResult>;
    getPlaylistInfo(_context: IpcContext, url: string): Promise<PlaylistInfo>;
    listInstagramProfiles(
      _context: IpcContext
    ): import("@vidbee/downloader-core/instagram-profile").InstagramInspectionListEntry[];
    cancelInstagramProfileMapping(_context: IpcContext, url: string): boolean;
    listMappingJobs(_context: IpcContext): import("@vidbee/downloader-core/MappingJob.model").MappingJob[];
    cancelMappingJob(_context: IpcContext, id: string): Promise<boolean>;
    inspectInstagramProfile(
      _context: IpcContext,
      url: string,
      categories?: InstagramProfileCategory[]
    ): Promise<InstagramProfileInspection>;
    startDownload(_context: IpcContext, id: string, options: DownloadOptions): boolean;
    cancelDownload(_context: IpcContext, id: string): Promise<boolean>;
    cancelAllDownloads(_context: IpcContext): Promise<{
      cancelled: number;
      failed: number;
    }>;
    pauseDownload(_context: IpcContext, id: string): boolean;
    resumeDownload(_context: IpcContext, id: string): boolean;
    retryDownload(_context: IpcContext, id: string): Promise<boolean>;
    getQueueStatus(_context: IpcContext): {
      active: number;
      pending: number;
    };
    getActiveDownloads(_context: IpcContext): DownloadItem[];
    updateDownloadInfo(_context: IpcContext, id: string, updates: Partial<DownloadItem>): void;
    startPlaylistDownload(_context: IpcContext, options: PlaylistDownloadOptions): Promise<PlaylistDownloadResult>;
    startInstagramProfileDownload(
      _context: IpcContext,
      input: InstagramProfileDownloadInput
    ): Promise<InstagramProfileDownloadResult>;
  };
  fs: {
    readClipboardFilePaths(_context: IpcContext): string[];
    selectDirectory(_context: IpcContext): Promise<string | null>;
    selectFile(_context: IpcContext): Promise<string | null>;
    selectMediaFiles(_context: IpcContext): Promise<string[]>;
    saveTextFile(
      _context: IpcContext,
      options: {
        content: string;
        defaultFileName: string;
        threadId?: string;
        thinkingLabel?: string;
        source?: ExportVideoSource;
      }
    ): Promise<{
      path: string;
    } | null>;
    saveMarkdownPdf(
      _context: IpcContext,
      options: {
        markdown: string;
        defaultFileName: string;
        title?: string;
        threadId?: string;
        thinkingLabel?: string;
        source?: ExportVideoSource;
      }
    ): Promise<{
      path: string;
    } | null>;
    saveBinaryFile(
      _context: IpcContext,
      options: {
        data: ArrayBuffer;
        defaultFileName: string;
      }
    ): Promise<{
      path: string;
    } | null>;
    saveImageCopy(
      _context: IpcContext,
      options: {
        data: ArrayBuffer;
        sourcePath: string;
        extension: "jpg" | "png";
      }
    ): Promise<{
      path: string;
    } | null>;
    saveSplitShareImage(
      _context: IpcContext,
      options: {
        payload: ShareCardPayload;
        defaultFileName: string;
        imageCount?: number;
      }
    ): Promise<{
      path: string;
      count: number;
    } | null>;
    shareFile(
      _context: IpcContext,
      options: {
        data: ArrayBuffer;
        fileName: string;
      }
    ): Promise<boolean>;
    validateCookiesFile(
      _context: IpcContext,
      filePath: string
    ): Promise<{
      valid: boolean;
      reason?: "not-found" | "sqlite" | "binary" | "not-netscape";
    }>;
    getDefaultDownloadPath(_context: IpcContext): string;
    openFileLocation(_context: IpcContext, filePath: string): Promise<boolean>;
    openFile(_context: IpcContext, filePath: string): Promise<boolean>;
    copyFileToClipboard(_context: IpcContext, filePath: string): Promise<boolean>;
    openExternal(_context: IpcContext, url: string): Promise<boolean>;
    openMacFilesAndFoldersSettings(_context: IpcContext): Promise<boolean>;
    showDownloadCompletedNotification(
      _context: IpcContext,
      title: string,
      body: string,
      filePaths: string[],
      downloadPath: string
    ): boolean;
    fileExists(_context: IpcContext, filePath: string): Promise<boolean>;
    deleteFile(_context: IpcContext, filePath: string, allowMissing?: boolean): Promise<boolean>;
  };
  history: {
    getHistory(_context: IpcContext): DownloadHistoryItem[];
    getHistoryById(_context: IpcContext, id: string): Promise<DownloadHistoryItem | undefined>;
    addHistoryItem(_context: IpcContext, item: DownloadHistoryItem): void;
    removeHistoryItem(_context: IpcContext, id: string): Promise<boolean>;
    removeHistoryItems(_context: IpcContext, ids: string[]): Promise<number>;
    removeHistoryByPlaylistId(_context: IpcContext, playlistId: string): Promise<number>;
    clearHistory(_context: IpcContext): Promise<void>;
    getHistoryCount(_context: IpcContext): {
      active: number;
      completed: number;
      error: number;
      cancelled: number;
      total: number;
    };
  };
  player: {
    attach(_context: IpcContext, input: PlayerAttachInput): Promise<PlayerAttachResult>;
    detach(_context: IpcContext): Promise<void>;
    syncIconMenu(_context: IpcContext, state: AppIconMenuState): void;
  };
  thumbnail: {
    getThumbnailPath(_context: IpcContext, url: string | null | undefined): Promise<string | null>;
    getLocalPoster(_context: IpcContext, request: LocalPosterRequest | null | undefined): Promise<string | null>;
  };
}
/** Positional Promise transformation used by the legacy proxy for the six capability families.
 * @category type-level
 * @since 0.0.0
 */
export type LegacyCapabilityShape = {
  [G in keyof LegacyCapabilityServices]: {
    [M in keyof LegacyCapabilityServices[G]]: LegacyCapabilityServices[G][M] extends (
      context: IpcContext,
      ...args: infer Args
    ) => infer Output
      ? (...args: Args) => Promise<Awaited<Output>>
      : never;
  };
};

type FormatObservation = typeof import("../../renderer/src/transport/RpcObservation.model.js").ObservedValue.Type;
type PersistedRowFields =
  | "title"
  | "thumbnail"
  | "playlistId"
  | "playlistIndex"
  | "subscriptionId"
  | "selectedFormat"
  | "description"
  | "sourceMediaKind"
  | "channel"
  | "uploader"
  | "viewCount"
  | "tags"
  | "duration"
  | "playlistTitle"
  | "playlistSize"
  | "mediaKind"
  | "batchId"
  | "batchKind"
  | "batchTitle"
  | "batchCategory"
  | "batchOrder"
  | "batchSourceCount"
  | "batchAssetCount"
  | "fileSize"
  | "startedAt"
  | "completedAt";
type ActiveObservation = Omit<DownloadItem, PersistedRowFields> &
  Pick<import("../Downloads.model.js").DownloadItem, PersistedRowFields>;
type PersistedHistoryFields = PersistedRowFields | "downloadPath" | "downloadedAt" | "url" | "taskKind";
type HistoryObservation = Omit<DownloadHistoryItem, PersistedHistoryFields> &
  Pick<import("../Downloads.model.js").DownloadHistoryItem, PersistedHistoryFields>;

/**
 * Positional bindings preserve the actual wire observations for video metadata,
 * active downloads and history, including weak persisted values.
 * @category type-level
 * @since 0.0.0
 */
export type RendererCapabilityShape = Omit<LegacyCapabilityShape, "download" | "history"> & {
  download: Omit<
    LegacyCapabilityShape["download"],
    "getVideoInfo" | "getVideoInfoWithCommand" | "getActiveDownloads"
  > & {
    getVideoInfo(...args: Parameters<LegacyCapabilityShape["download"]["getVideoInfo"]>): Promise<FormatObservation>;
    getVideoInfoWithCommand(
      ...args: Parameters<LegacyCapabilityShape["download"]["getVideoInfoWithCommand"]>
    ): Promise<
      Pick<
        import("effect/Schema").Schema.Type<typeof import("../Downloads.model.js").VideoInfoCommandResult>,
        "info" | "ytDlpCommand" | "error"
      >
    >;
    getActiveDownloads(): Promise<ActiveObservation[]>;
  };
  history: Omit<LegacyCapabilityShape["history"], "getHistory" | "getHistoryById"> & {
    getHistory(): Promise<HistoryObservation[]>;
    getHistoryById(
      ...args: Parameters<LegacyCapabilityShape["history"]["getHistoryById"]>
    ): Promise<HistoryObservation | undefined>;
  };
};

/**
 * Describes the legacy assignment target under the accepted exceptions for the
 * two video metadata methods and the proven persisted row fields.
 * @category type-level
 * @since 0.0.0
 */
export type LegacyBridgeableCapabilityShape = Omit<LegacyCapabilityShape, "download" | "history"> & {
  download: Omit<
    LegacyCapabilityShape["download"],
    "getVideoInfo" | "getVideoInfoWithCommand" | "getActiveDownloads"
  > & {
    getActiveDownloads(): Promise<ActiveObservation[]>;
  };
  history: Omit<LegacyCapabilityShape["history"], "getHistory" | "getHistoryById"> & {
    getHistory(): Promise<HistoryObservation[]>;
    getHistoryById(
      ...args: Parameters<LegacyCapabilityShape["history"]["getHistoryById"]>
    ): Promise<HistoryObservation | undefined>;
  };
};
