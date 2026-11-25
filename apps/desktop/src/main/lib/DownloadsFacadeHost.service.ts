import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as D from "@vidbee/downloader-core/Download.model";
import type { FanslyCommandSchema } from "@vidbee/downloader-core/fansly-profile";
import type * as OF from "@vidbee/downloader-core/onlyfans-profile";
import type * as Profile from "@vidbee/downloader-core/Profile.model";
import type * as Inventory from "@vidbee/downloader-core/ProfilePersistence.model";
import type * as Social from "@vidbee/downloader-core/social-media";
import type {
  CountResult,
  DownloadItem,
  DownloadOptions,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfo,
  VideoInfoCommandResult,
} from "../../shared/Downloads.model.js";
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
    readonly prepare: (options: DownloadOptions) => Promise<DownloadOptions>;
    readonly restoreActiveDownloads: () => void;
    readonly flushDownloadSession: () => void;
    readonly updateMaxConcurrent: (max: number) => void;
    readonly on: <EventName extends RawDownloadEventName>(
      event: EventName,
      listener: RawDownloadListeners[EventName]
    ) => void;
    readonly off: <EventName extends RawDownloadEventName>(
      event: EventName,
      listener: RawDownloadListeners[EventName]
    ) => void;
    readonly openSocialProfileLogin: (url: string) => void | Promise<void>;
    readonly getSocialProfile: (url: string) => Promise<Inventory.SocialMappedProfile>;
    readonly listSocialProfiles: () => Promise<ReadonlyArray<Inventory.SocialMappedProfile>>;
    readonly mapSocialProfile: (url: string, category: string) => Promise<Inventory.SocialMappedProfile>;
    readonly stopSocialProfile: (url: string) => Promise<Inventory.SocialMappedProfile>;
    readonly downloadSocialProfileItems: (
      url: string,
      category: string,
      ids: string[],
      destination?: string
    ) => Promise<CountResult>;
    readonly inspectSocialMedia: (url: string) => Promise<{
      readonly source: typeof Social.SocialSourceSchema.Type;
      readonly preview: typeof Social.SocialMediaPreviewSchema.Type;
    }>;
    readonly downloadSocialMedia: (request: SocialRequest) => Promise<{
      readonly groupId: string;
      readonly ids: ReadonlyArray<string>;
    }>;
    readonly resolveUrl: (url: string) => Promise<string>;
    readonly getVideoInfo: (url: string) => Promise<VideoInfo>;
    readonly getVideoInfoWithCommand: (url: string) => Promise<VideoInfoCommandResult>;
    readonly getPlaylistInfo: (url: string) => Promise<PlaylistInfo>;
    readonly fanslyProfileCommand: (input: FanslyCommand) => Promise<OnlyFansProfile>;
    readonly listFanslyProfiles: () => Promise<ReadonlyArray<OnlyFansProfile>>;
    readonly downloadFanslyProfile: (input: OnlyFansDownload) => Promise<CountResult>;
    readonly onlyFansProfileCommand: (input: OnlyFansCommand) => Promise<OnlyFansProfile>;
    readonly listOnlyFansProfiles: () => Promise<ReadonlyArray<OnlyFansProfile>>;
    readonly downloadOnlyFansProfile: (input: OnlyFansDownload) => Promise<CountResult>;
    readonly listInstagramProfiles: () => Promise<
      ReadonlyArray<{
        readonly inspectionId: Profile.InstagramProfileInspection["inspectionId"];
        readonly profile: Profile.InstagramProfileInspection["profile"];
        readonly totalSourceCount: number;
        readonly totalAssetCount: number;
        readonly mapping: Profile.InstagramProfileInspection["mapping"];
      }>
    >;
    readonly cancelInstagramProfileMapping: (url: string) => boolean;
    readonly inspectInstagramProfile: (
      url: string,
      categories?: ReadonlyArray<Profile.InstagramProfileCategory>
    ) => Promise<Profile.InstagramProfileInspection>;
    readonly startDownload: (id: string, options: DownloadOptions) => boolean;
    readonly cancelDownload: (id: string) => Promise<boolean>;
    readonly cancelAllDownloads: () => Promise<{ readonly cancelled: number; readonly failed: number }>;
    readonly pauseDownload: (id: string) => boolean;
    readonly resumeDownload: (id: string) => boolean;
    readonly retryDownload: (id: string) => Promise<boolean>;
    readonly getQueueStatus: () => { readonly active: number; readonly pending: number };
    readonly getActiveDownloads: () => ReadonlyArray<DownloadItem>;
    readonly updateDownloadInfo: (id: string, updates: Partial<DownloadItem>) => void;
    readonly startPlaylistDownload: (options: PlaylistDownloadOptions) => Promise<PlaylistDownloadResult>;
    readonly startInstagramProfileDownload: (
      input: D.InstagramProfileDownloadInput
    ) => Promise<D.InstagramProfileDownloadResult>;
  }
>()($I`DownloadsFacadeHost`) {}
