import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as D from "@vidbee/downloader-core/Download.model";
import type { FanslyCommandSchema } from "@vidbee/downloader-core/fansly-profile";
import type { MappingJob } from "@vidbee/downloader-core/MappingJob.model";
import type * as OF from "@vidbee/downloader-core/onlyfans-profile";
import type * as Profile from "@vidbee/downloader-core/Profile.model";
import type * as Inventory from "@vidbee/downloader-core/ProfilePersistence.model";
import type * as Social from "@vidbee/downloader-core/social-media";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { AddTaskRequest } from "@vidbee/task-queue/TaskQueue.model";
import type { DownloadItem, DownloadOptions } from "../../shared/Downloads.model.js";
import type { AppSettings } from "../../shared/types/index.js";
import type { RawDownloadEventName, RawDownloadListeners, SocialRequest } from "./Downloads.service.js";

const $I = $DesktopId.create("main/lib/DownloadsFacadeHost.service");

type FanslyCommand = typeof FanslyCommandSchema.Encoded;
type OnlyFansCommand = typeof OF.OnlyFansCommandSchema.Encoded;
type OnlyFansProfile = typeof OF.OnlyFansProfileSchema.Type;
type OnlyFansDownload = typeof OF.OnlyFansDownloadSchema.Type;

/**
 * Native download-engine surface supplied by the legacy facade entry. Strict code never imports the facade module.
 *
 * **Example** (Read the host contract)
 *
 * ```ts
 * import { DownloadsFacadeHost } from "./DownloadsFacadeHost.service.js";
 * void DownloadsFacadeHost;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DownloadsFacadeHost extends Context.Service<
  DownloadsFacadeHost,
  {
    readonly restoreActiveDownloads: () => void;
    readonly applyConcurrency: () => void;
    readonly queueStats: () => { readonly running: number; readonly queued: number };
    readonly queueList: (options: { readonly limit: number; readonly cursor: string | null }) => {
      readonly tasks: ReadonlyArray<Readonly<Task>>;
      readonly nextCursor: string | null;
    };
    readonly projectActive: (task: Readonly<Task>) => DownloadItem;
    readonly debug: (
      message: string,
      details: { readonly id: string; readonly updates: Partial<DownloadItem> }
    ) => void;
    readonly on: <EventName extends RawDownloadEventName>(
      event: EventName,
      listener: RawDownloadListeners[EventName]
    ) => void;
    readonly off: <EventName extends RawDownloadEventName>(
      event: EventName,
      listener: RawDownloadListeners[EventName]
    ) => void;
    readonly openSocialProfileLogin: (url: string) => void | Promise<void>;
    readonly getSocialProfile: (url: string) => Inventory.SocialMappedProfile;
    readonly listSocialProfiles: () => ReadonlyArray<Inventory.SocialMappedProfile>;
    readonly acquireSocialMapper: () => (
      url: string,
      category: string,
      settings: D.DownloadRuntimeSettings
    ) => Inventory.SocialMappedProfile;
    readonly stopSocialProfile: (url: string) => Inventory.SocialMappedProfile | Promise<Inventory.SocialMappedProfile>;
    readonly inspectSocialMedia: (url: string) => Promise<{
      readonly source: typeof Social.SocialSourceSchema.Type;
      readonly preview: typeof Social.SocialMediaPreviewSchema.Type;
    }>;
    readonly acquireSocialEnqueue: () => (
      request: Omit<SocialRequest, "customDownloadPath"> & { readonly customDownloadPath?: string | undefined },
      batch?: { readonly id: string; readonly title: string; readonly order: number }
    ) => Promise<{
      readonly groupId: string;
      readonly ids: ReadonlyArray<string>;
    }>;
    readonly resolveUrl: (url: string) => Promise<string>;
    readonly acquireFanslyCommand: () => (input: typeof FanslyCommandSchema.Type) => Promise<OnlyFansProfile>;
    readonly parseFanslyCommand: (input: FanslyCommand) => typeof FanslyCommandSchema.Type;
    readonly listFanslyProfiles: () => ReadonlyArray<OnlyFansProfile>;
    readonly enqueueFanslyProfile: (input: OnlyFansDownload) => Promise<{ readonly count: number }>;
    readonly acquireOnlyFansCommand: () => (input: OnlyFansCommand) => Promise<OnlyFansProfile>;
    readonly listOnlyFansProfiles: () => ReadonlyArray<OnlyFansProfile>;
    readonly enqueueOnlyFansProfile: (input: OnlyFansDownload) => Promise<{ readonly count: number }>;
    readonly listInstagramProfiles: () => ReadonlyArray<{
      readonly inspectionId: Profile.InstagramProfileInspection["inspectionId"];
      readonly profile: Profile.InstagramProfileInspection["profile"];
      readonly totalSourceCount: number;
      readonly totalAssetCount: number;
      readonly mapping?: Profile.InstagramProfileInspection["mapping"];
    }>;
    readonly cancelInstagramProfileMapping: (url: string) => boolean;
    readonly listMappingJobs: () => ReadonlyArray<MappingJob>;
    readonly cancelMappingJob: (id: string) => Promise<boolean>;
    readonly acquireInstagramInspect: () => (
      url: string,
      settings: D.DownloadRuntimeSettings,
      categories?: ReadonlyArray<Profile.InstagramProfileCategory>
    ) => Promise<Profile.InstagramProfileInspection>;
    readonly interactiveStartHost: () => import("./DownloadsControl.driver.js").InteractiveStartHost<DownloadOptions>;
    readonly getPendingStart: (id: string) => { cancelled: boolean; readonly identity: string | null } | undefined;
    readonly deletePendingStart: (id: string) => void;
    readonly pendingStartIds: () => ReadonlyArray<string>;
    readonly emitCancelled: (id: string) => void;
    readonly cancelTask: (id: string, reason: string) => Promise<void>;
    readonly pauseTask: (id: string, reason: string) => Promise<void>;
    readonly resumeTask: (id: string) => Promise<void>;
    readonly error: (message: string, original: unknown) => void;
    readonly startQueue: () => Promise<void>;
    readonly getTask: (id: string) => Readonly<Task> | undefined;
    readonly addTask: (request: AddTaskRequest) => Promise<{ readonly id: string }>;
    readonly retryTask: (id: string, options: Task["input"]["options"]) => Promise<void>;
    readonly parseSocialOptions: (value: unknown) => typeof Social.SocialMediaOptionsSchema.Type;
    readonly readRuntimeSettings: () => D.DownloadRuntimeSettings;
    readonly readSettings: () => AppSettings;
    readonly uuid: () => string;
    readonly now: () => number;
    readonly random: () => number;
    readonly joinPath: (...parts: string[]) => string;
    readonly mkdir: (directory: string) => void;
    readonly warn: (message: string, original: unknown) => void;
    readonly enqueueInstagramProfile: (
      input: D.InstagramProfileDownloadInput & { readonly settings: D.DownloadRuntimeSettings }
    ) => Promise<D.InstagramProfileDownloadResult>;
  }
>()($I`DownloadsFacadeHost`) {}
