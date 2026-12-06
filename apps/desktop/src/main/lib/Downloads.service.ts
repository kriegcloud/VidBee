import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Context from "effect/Context";
import type * as D from "@vidbee/downloader-core/Download.model";
import type { FanslyCommandSchema } from "@vidbee/downloader-core/fansly-profile";
import type { MappingJob } from "@vidbee/downloader-core/MappingJob.model";
import type * as OF from "@vidbee/downloader-core/onlyfans-profile";
import type * as Profile from "@vidbee/downloader-core/Profile.model";
import type * as Inventory from "@vidbee/downloader-core/ProfilePersistence.model";
import type * as Social from "@vidbee/downloader-core/social-media";
import type * as Effect from "effect/Effect";
import type { ObservedValue } from "../../renderer/src/transport/RpcObservation.model.js";
import type {
  CountResult,
  DownloadItem,
  DownloadOptions,
  DownloadProgress,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfoCommandResult,
} from "../../shared/Downloads.model.js";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/Downloads.service");

type FanslyCommand = typeof FanslyCommandSchema.Encoded;
type OnlyFansCommand = typeof OF.OnlyFansCommandSchema.Encoded;
type OnlyFansProfile = typeof OF.OnlyFansProfileSchema.Type;
type OnlyFansDownload = typeof OF.OnlyFansDownloadSchema.Type;
type SocialProfile = Inventory.SocialMappedProfile;
type SocialInspection = {
  readonly source: typeof Social.SocialSourceSchema.Type;
  readonly preview: typeof Social.SocialMediaPreviewSchema.Type;
};
type SocialItems = {
  readonly url: string;
  readonly category: string;
  readonly ids: ReadonlyArray<string>;
  readonly destination?: string;
};

/**
 * Wire payload for multi-category social bulk download requests.
 *
 * @category models
 * @since 0.0.0
 */
export type SocialRequest = {
  readonly url: string;
  readonly categories?: ReadonlyArray<string> | undefined;
  readonly options?: typeof Social.SocialMediaOptionsSchema.Encoded | undefined;
  readonly customDownloadPath?: string | undefined;
  readonly settings?: D.DownloadRuntimeSettings | undefined;
};
type InstagramSummary = {
  readonly inspectionId: Profile.InstagramProfileInspection["inspectionId"];
  readonly profile: Profile.InstagramProfileInspection["profile"];
  readonly totalSourceCount: number;
  readonly totalAssetCount: number;
  readonly mapping?: Profile.InstagramProfileInspection["mapping"];
};
type Retained = ObservedValue;

/**
 * Names the synchronous facade events. Registration stays on this method and does not become an RPC subscription.
 *
 * **Example** (Accept a known raw event)
 *
 * ```ts
 * import { RawDownloadEventName } from "./Downloads.service.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(RawDownloadEventName)("download-queued");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const RawDownloadEventName = LiteralKit([
  "download-removed",
  "download-updated",
  "download-queued",
  "download-started",
  "download-completed",
  "download-error",
  "download-cancelled",
  "download-progress",
  "download-log",
]).pipe(
  $I.annoteSchema("RawDownloadEventName", { description: "EventEmitter names retained by the download facade." })
);
/**
 * Decoded raw download event name.
 *
 * @category type-level
 * @since 0.0.0
 */
export type RawDownloadEventName = typeof RawDownloadEventName.Type;
/**
 * Callback shapes for the synchronous facade. `download-error` still receives either an Error or a message string.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface RawDownloadListeners {
  readonly "download-cancelled": (id: string) => void;
  readonly "download-completed": (id: string) => void;
  readonly "download-error": (id: string, error: Error | string) => void;
  readonly "download-log": (id: string, chunk: string) => void;
  readonly "download-progress": (id: string, progress: DownloadProgress) => void;
  readonly "download-queued": (item: DownloadItem) => void;
  readonly "download-removed": (id: string) => void;
  readonly "download-started": (id: string) => void;
  readonly "download-updated": (id: string, item: DownloadItem) => void;
}
/**
 * Native download operations. Results are application values. Tokens and `Completion` stay on the enclosing RPC.
 *
 * **Example** (Read the download contract)
 *
 * ```ts
 * import { Downloads } from "./Downloads.service.js"
 * void Downloads
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class Downloads extends Context.Service<
  Downloads,
  {
    readonly prepare: (options: DownloadOptions) => Effect.Effect<DownloadOptions, MainFailure>;
    readonly restoreActive: Effect.Effect<void, MainFailure>;
    readonly flushSession: Effect.Effect<void, MainFailure>;
    readonly updateMaxConcurrent: (max: number) => Effect.Effect<void, MainFailure>;
    readonly registerRaw: <EventName extends RawDownloadEventName>(
      event: EventName,
      listener: RawDownloadListeners[EventName]
    ) => () => void;
    readonly openSocialProfileLogin: (url: string) => Effect.Effect<void, MainFailure | LegacyOwnerRejection>;
    readonly getSocialProfile: (url: string) => Effect.Effect<SocialProfile, MainFailure | LegacyOwnerRejection>;
    readonly listSocialProfiles: Effect.Effect<ReadonlyArray<SocialProfile>, MainFailure | LegacyOwnerRejection>;
    readonly mapSocialProfile: (
      url: string,
      category: string
    ) => Effect.Effect<SocialProfile, MainFailure | LegacyOwnerRejection>;
    readonly stopSocialProfile: (url: string) => Effect.Effect<SocialProfile, MainFailure | LegacyOwnerRejection>;
    readonly downloadSocialProfileItems: (
      input: SocialItems
    ) => Effect.Effect<CountResult, MainFailure | LegacyOwnerRejection>;
    readonly inspectSocialMedia: (url: string) => Effect.Effect<SocialInspection, MainFailure | LegacyOwnerRejection>;
    readonly downloadSocialMedia: (
      request: SocialRequest
    ) => Effect.Effect<
      { readonly groupId: string; readonly ids: ReadonlyArray<string> },
      MainFailure | LegacyOwnerRejection
    >;
    readonly resolveUrl: (url: string) => Effect.Effect<string, MainFailure | LegacyOwnerRejection>;
    readonly getVideoInfo: (url: string) => Effect.Effect<Retained, MainFailure | LegacyOwnerRejection>;
    readonly getVideoInfoWithCommand: (
      url: string
    ) => Effect.Effect<VideoInfoCommandResult, MainFailure | LegacyOwnerRejection>;
    readonly getPlaylistInfo: (url: string) => Effect.Effect<PlaylistInfo, MainFailure | LegacyOwnerRejection>;
    readonly fanslyProfileCommand: (
      input: FanslyCommand
    ) => Effect.Effect<OnlyFansProfile, MainFailure | LegacyOwnerRejection>;
    readonly listFanslyProfiles: Effect.Effect<ReadonlyArray<OnlyFansProfile>, MainFailure | LegacyOwnerRejection>;
    readonly downloadFanslyProfile: (
      input: OnlyFansDownload
    ) => Effect.Effect<{ readonly count: number }, MainFailure | LegacyOwnerRejection>;
    readonly onlyFansProfileCommand: (
      input: OnlyFansCommand
    ) => Effect.Effect<OnlyFansProfile, MainFailure | LegacyOwnerRejection>;
    readonly listOnlyFansProfiles: Effect.Effect<ReadonlyArray<OnlyFansProfile>, MainFailure | LegacyOwnerRejection>;
    readonly downloadOnlyFansProfile: (
      input: OnlyFansDownload
    ) => Effect.Effect<{ readonly count: number }, MainFailure | LegacyOwnerRejection>;
    readonly listInstagramProfiles: Effect.Effect<ReadonlyArray<InstagramSummary>, MainFailure | LegacyOwnerRejection>;
    readonly cancelInstagramProfileMapping: (url: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly listMappingJobs: Effect.Effect<ReadonlyArray<MappingJob>, MainFailure | LegacyOwnerRejection>;
    readonly cancelMappingJob: (id: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly inspectInstagramProfile: (
      url: string,
      categories?: ReadonlyArray<Profile.InstagramProfileCategory>
    ) => Effect.Effect<Profile.InstagramProfileInspection, MainFailure | LegacyOwnerRejection>;
    readonly startDownload: (
      id: string,
      options: DownloadOptions
    ) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly cancelDownload: (id: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly cancelAllDownloads: Effect.Effect<
      { readonly cancelled: number; readonly failed: number },
      MainFailure | LegacyOwnerRejection
    >;
    readonly pauseDownload: (id: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly resumeDownload: (id: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly retryDownload: (id: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly getQueueStatus: Effect.Effect<
      { readonly active: number; readonly pending: number },
      MainFailure | LegacyOwnerRejection
    >;
    readonly getActiveDownloads: Effect.Effect<ReadonlyArray<DownloadItem>, MainFailure | LegacyOwnerRejection>;
    readonly updateDownloadInfo: (
      id: string,
      updates: { readonly [key: string]: Retained }
    ) => Effect.Effect<void, MainFailure | LegacyOwnerRejection>;
    readonly startPlaylistDownload: (
      options: PlaylistDownloadOptions
    ) => Effect.Effect<PlaylistDownloadResult, MainFailure | LegacyOwnerRejection>;
    readonly startInstagramProfileDownload: (
      input: D.InstagramProfileDownloadInput
    ) => Effect.Effect<D.InstagramProfileDownloadResult, MainFailure | LegacyOwnerRejection>;
  }
>()($I`Downloads`) {}
