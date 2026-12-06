import * as D from "@vidbee/downloader-core/Download.model";
import { FanslyCommandSchema as NativeFanslyCommand } from "@vidbee/downloader-core/fansly-profile";
import { MappingJob } from "@vidbee/downloader-core/MappingJob.model";
import * as OF from "@vidbee/downloader-core/onlyfans-profile";
import * as Profile from "@vidbee/downloader-core/Profile.model";
import * as Inventory from "@vidbee/downloader-core/ProfilePersistence.model";
import * as Social from "@vidbee/downloader-core/social-media";
import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import { DeliveryError } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { Completion, Subscription, Token } from "../renderer/src/transport/DocumentDelivery.model.js";
import { RpcArray, RpcOptional } from "../renderer/src/transport/RpcField.model.js";
import { ObservedValue, RpcObserved } from "../renderer/src/transport/RpcObservation.model.js";
import {
  CountResult,
  DownloadEvent,
  DownloadItem,
  DownloadOptions,
  DownloadsFailure,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfoCommandResult,
} from "./Downloads.model.js";

/**
 * Declares the frozen RPC surface for download commands and live task observations; share this group between handler layers and clients to keep payload, completion and stream contracts aligned.
 *
 * **Example** (Use DownloadsRpcs with its owner)
 *
 * ```ts
 * import { DownloadsRpcs } from "./Downloads.rpc.js"
 * import * as RpcClient from "effect/rpc/RpcClient"
 * export const make = RpcClient.make(DownloadsRpcs);
 * // Provide the document-owned RpcClient.Protocol and run make in the client scope.
 * // The resulting typed client exposes only this capability group's declared commands.
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadsRpcs = RpcGroup.make(
  Rpc.make("Downloads.WatchDeeplink", {
    success: S.Struct({ url: S.String, type: S.Literals(["single", "playlist"]) }).pipe(RpcObserved, Subscription),
    error: S.Union([DownloadsFailure, DeliveryError]),
    stream: true,
  }),
  Rpc.make("Downloads.FanslyProfileCommand", {
    payload: { input: NativeFanslyCommand.pipe(S.toEncoded, RpcObserved) },
    success: Completion({ success: OF.OnlyFansProfileSchema.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.ListFanslyProfiles", {
    success: Completion({ success: RpcArray(OF.OnlyFansProfileSchema).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.DownloadFanslyProfile", {
    payload: { input: OF.OnlyFansDownloadSchema.pipe(RpcObserved) },
    success: Completion({ success: CountResult.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.OnlyFansProfileCommand", {
    payload: { input: OF.OnlyFansCommandSchema.pipe(S.toEncoded, RpcObserved) },
    success: Completion({ success: OF.OnlyFansProfileSchema.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.ListOnlyFansProfiles", {
    success: Completion({ success: RpcArray(OF.OnlyFansProfileSchema).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.DownloadOnlyFansProfile", {
    payload: { input: OF.OnlyFansDownloadSchema.pipe(RpcObserved) },
    success: Completion({ success: CountResult.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.InspectSocialMedia", {
    payload: { url: S.String },
    success: Completion({
      success: S.Struct({ source: Social.SocialSourceSchema, preview: Social.SocialMediaPreviewSchema }).pipe(
        RpcObserved
      ),
      error: DownloadsFailure,
    }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.OpenSocialProfileLogin", {
    payload: { url: S.String },
    success: Completion({ success: S.Void.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.GetSocialProfile", {
    payload: { url: S.String },
    success: Completion({ success: Inventory.SocialMappedProfile.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.StopSocialProfile", {
    payload: { url: S.String },
    success: Completion({ success: Inventory.SocialMappedProfile.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.ResolveUrl", {
    payload: { url: S.String },
    success: Completion({ success: S.String.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.GetVideoInfo", {
    payload: { url: S.String },
    success: Completion({ success: ObservedValue.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.GetVideoInfoWithCommand", {
    payload: { url: S.String },
    success: Completion({ success: VideoInfoCommandResult.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.GetPlaylistInfo", {
    payload: { url: S.String },
    success: Completion({ success: PlaylistInfo.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.CancelInstagramProfileMapping", {
    payload: { url: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  // Owner-approved surface addition (PLAN.md amendments 2026-12-05): the profile-mapping job queue.
  Rpc.make("Downloads.ListMappingJobs", {
    success: Completion({ success: RpcArray(MappingJob).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.CancelMappingJob", {
    payload: { id: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.ListSocialProfiles", {
    success: Completion({
      success: RpcArray(Inventory.SocialMappedProfile).pipe(RpcObserved),
      error: DownloadsFailure,
    }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.MapSocialProfile", {
    payload: { url: S.String, category: S.String },
    success: Completion({ success: Inventory.SocialMappedProfile.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.DownloadSocialProfileItems", {
    payload: { url: S.String, category: S.String, ids: RpcArray(S.String), destination: S.String.pipe(RpcOptional) },
    success: Completion({ success: CountResult.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.DownloadSocialMedia", {
    payload: {
      request: S.Struct({
        url: S.String,
        categories: RpcArray(S.String).pipe(RpcOptional),
        options: Social.SocialMediaOptionsSchema.pipe(S.toEncoded, RpcObserved, RpcOptional),
        customDownloadPath: S.String.pipe(RpcOptional),
        settings: D.DownloadRuntimeSettings.pipe(RpcObserved, RpcOptional),
      }),
    },
    success: Completion({
      success: S.Struct({ groupId: S.String, ids: RpcArray(S.String) }).pipe(RpcObserved),
      error: DownloadsFailure,
    }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.ListInstagramProfiles", {
    success: Completion({
      success: RpcArray(
        S.Struct({
          inspectionId: Profile.InstagramProfileInspection.fields.inspectionId,
          profile: Profile.InstagramProfileInspection.fields.profile,
          totalSourceCount: S.Finite,
          totalAssetCount: S.Finite,
          mapping: Profile.InstagramProfileInspection.fields.mapping,
        })
      ).pipe(RpcObserved),
      error: DownloadsFailure,
    }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.InspectInstagramProfile", {
    payload: { url: S.String, categories: RpcArray(Profile.InstagramProfileCategory).pipe(RpcOptional) },
    success: Completion({ success: Profile.InstagramProfileInspection.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.StartDownload", {
    payload: { id: S.String, options: DownloadOptions },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.CancelDownload", {
    payload: { id: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.PauseDownload", {
    payload: { id: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.ResumeDownload", {
    payload: { id: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.RetryDownload", {
    payload: { id: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.CancelAllDownloads", {
    success: Completion({
      success: S.Struct({ cancelled: S.Finite, failed: S.Finite }).pipe(RpcObserved),
      error: DownloadsFailure,
    }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.GetQueueStatus", {
    success: Completion({
      success: S.Struct({ active: S.Finite, pending: S.Finite }).pipe(RpcObserved),
      error: DownloadsFailure,
    }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.GetActiveDownloads", {
    payload: { token: Token },
    success: Completion({ success: RpcArray(DownloadItem).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.UpdateDownloadInfo", {
    payload: { id: S.String, updates: S.Record(S.String, ObservedValue) },
    success: Completion({ success: S.Void.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.StartPlaylistDownload", {
    payload: { options: PlaylistDownloadOptions },
    success: Completion({ success: PlaylistDownloadResult.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.StartInstagramProfileDownload", {
    payload: { input: D.InstagramProfileDownloadInput.pipe(RpcObserved) },
    success: Completion({ success: D.InstagramProfileDownloadResult.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Downloads.Watch", {
    success: DownloadEvent.pipe(RpcObserved, Subscription),
    error: S.Union([DownloadsFailure, DeliveryError]),
    stream: true,
  })
);

const $Dependency = $DesktopId.create("shared/Downloads.rpc");

/**
 * Names a publication family an admitted operation can already have emitted.
 *
 * **Example** (Accept a known family)
 *
 * ```ts
 * import { PublicationFamily } from "./Downloads.rpc.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(PublicationFamily)("downloads");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PublicationFamily = LiteralKit(["downloads", "transcript"]).pipe(
  $Dependency.annoteSchema("PublicationFamily", {
    description: "Download or transcript publication already admitted before acknowledgement.",
  })
);
/**
 * Decoded publication family.
 *
 * @category type-level
 * @since 0.0.0
 */
export type PublicationFamily = typeof PublicationFamily.Type;
/**
 * Names a registration token an enclosing RPC validates before native work.
 *
 * **Example** (Accept a known token family)
 *
 * ```ts
 * import { RegistrationTokenFamily } from "./Downloads.rpc.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(RegistrationTokenFamily)("downloads");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const RegistrationTokenFamily = LiteralKit(["downloads", "capture-card", "capture-mermaid"]).pipe(
  $Dependency.annoteSchema("RegistrationTokenFamily", {
    description: "Token family required before the native method runs.",
  })
);
/**
 * Decoded registration token family.
 *
 * @category type-level
 * @since 0.0.0
 */
export type RegistrationTokenFamily = typeof RegistrationTokenFamily.Type;
/**
 * Records one unary procedure's publication families and required tokens. This ledger is not an RPC payload.
 *
 * **Example** (Read one dependency row)
 *
 * ```ts
 * import { ProcedureDependency } from "./Downloads.rpc.js"
 * void ProcedureDependency
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ProcedureDependency extends S.Class<ProcedureDependency, { readonly brand: unique symbol }>(
  $Dependency`ProcedureDependency`
)(
  {
    procedure: S.String,
    families: S.Array(PublicationFamily),
    requiredTokens: S.Array(RegistrationTokenFamily),
  },
  $Dependency.annoteClass("ProcedureDependency", {
    description: "Unary publication families and required registration tokens.",
  })
) {}
/**
 * Records one stream's observation channel. Streams are not unary dependency rows.
 *
 * **Example** (Read one stream row)
 *
 * ```ts
 * import { StreamDependency } from "./Downloads.rpc.js"
 * void StreamDependency
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class StreamDependency extends S.Class<StreamDependency, { readonly brand: unique symbol }>(
  $Dependency`StreamDependency`
)(
  {
    procedure: S.String,
  },
  $Dependency.annoteClass("StreamDependency", { description: "Live observation stream in this capability." })
) {}

/**
 * Unary dependency ledger for the 72 download procedures. Families are downloads and transcript only when section 5 says the operation already published them.
 *
 * **Example** (Count the unary ledger)
 *
 * ```ts
 * import { procedureDependencies } from "./Downloads.rpc.js"
 * procedureDependencies.length // => 72
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const procedureDependencies = [
  { procedure: "Downloads.FanslyProfileCommand", families: [], requiredTokens: [] },
  { procedure: "Downloads.ListFanslyProfiles", families: [], requiredTokens: [] },
  { procedure: "Downloads.DownloadFanslyProfile", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.OnlyFansProfileCommand", families: [], requiredTokens: [] },
  { procedure: "Downloads.ListOnlyFansProfiles", families: [], requiredTokens: [] },
  { procedure: "Downloads.DownloadOnlyFansProfile", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.InspectSocialMedia", families: [], requiredTokens: [] },
  { procedure: "Downloads.OpenSocialProfileLogin", families: [], requiredTokens: [] },
  { procedure: "Downloads.GetSocialProfile", families: [], requiredTokens: [] },
  { procedure: "Downloads.StopSocialProfile", families: [], requiredTokens: [] },
  { procedure: "Downloads.ResolveUrl", families: [], requiredTokens: [] },
  { procedure: "Downloads.GetVideoInfo", families: [], requiredTokens: [] },
  { procedure: "Downloads.GetVideoInfoWithCommand", families: [], requiredTokens: [] },
  { procedure: "Downloads.GetPlaylistInfo", families: [], requiredTokens: [] },
  { procedure: "Downloads.CancelInstagramProfileMapping", families: [], requiredTokens: [] },
  { procedure: "Downloads.ListMappingJobs", families: [], requiredTokens: [] },
  { procedure: "Downloads.CancelMappingJob", families: [], requiredTokens: [] },
  { procedure: "Downloads.ListSocialProfiles", families: [], requiredTokens: [] },
  { procedure: "Downloads.MapSocialProfile", families: [], requiredTokens: [] },
  { procedure: "Downloads.DownloadSocialProfileItems", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.DownloadSocialMedia", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.ListInstagramProfiles", families: [], requiredTokens: [] },
  { procedure: "Downloads.InspectInstagramProfile", families: [], requiredTokens: [] },
  { procedure: "Downloads.StartDownload", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.CancelDownload", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.PauseDownload", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.ResumeDownload", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.RetryDownload", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.CancelAllDownloads", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.GetQueueStatus", families: [], requiredTokens: [] },
  { procedure: "Downloads.GetActiveDownloads", families: [], requiredTokens: ["downloads"] },
  { procedure: "Downloads.UpdateDownloadInfo", families: [], requiredTokens: [] },
  { procedure: "Downloads.StartPlaylistDownload", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "Downloads.StartInstagramProfileDownload", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "History.GetHistory", families: [], requiredTokens: ["downloads"] },
  { procedure: "History.GetHistoryById", families: [], requiredTokens: [] },
  { procedure: "History.AddHistoryItem", families: [], requiredTokens: [] },
  { procedure: "History.RemoveHistoryItem", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "History.RemoveHistoryItems", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "History.RemoveHistoryByPlaylistId", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "History.ClearHistory", families: ["downloads", "transcript"], requiredTokens: [] },
  { procedure: "History.GetHistoryCount", families: [], requiredTokens: [] },
  { procedure: "Thumbnail.GetThumbnailPath", families: [], requiredTokens: [] },
  { procedure: "Thumbnail.GetLocalPoster", families: [], requiredTokens: [] },
  { procedure: "Player.Attach", families: [], requiredTokens: [] },
  { procedure: "Player.Detach", families: [], requiredTokens: [] },
  { procedure: "Player.SyncIconMenu", families: [], requiredTokens: [] },
  { procedure: "Files.ReadClipboardFilePaths", families: [], requiredTokens: [] },
  { procedure: "Files.SelectDirectory", families: [], requiredTokens: [] },
  { procedure: "Files.SelectFile", families: [], requiredTokens: [] },
  { procedure: "Files.SelectMediaFiles", families: [], requiredTokens: [] },
  { procedure: "Files.GetDefaultDownloadPath", families: [], requiredTokens: [] },
  { procedure: "Files.OpenMacFilesAndFoldersSettings", families: [], requiredTokens: [] },
  { procedure: "Files.OpenFileLocation", families: [], requiredTokens: [] },
  { procedure: "Files.OpenFile", families: [], requiredTokens: [] },
  { procedure: "Files.CopyFileToClipboard", families: [], requiredTokens: [] },
  { procedure: "Files.FileExists", families: [], requiredTokens: [] },
  { procedure: "Files.DeleteFile", families: [], requiredTokens: [] },
  { procedure: "Files.OpenExternal", families: [], requiredTokens: [] },
  { procedure: "Files.ValidateCookiesFile", families: [], requiredTokens: [] },
  { procedure: "Files.SaveTextFile", families: [], requiredTokens: [] },
  { procedure: "Files.SaveMarkdownPdf", families: [], requiredTokens: [] },
  { procedure: "Files.SaveBinaryFile", families: [], requiredTokens: [] },
  { procedure: "Files.SaveImageCopy", families: [], requiredTokens: [] },
  { procedure: "Files.SaveSplitShareImage", families: [], requiredTokens: [] },
  { procedure: "Files.ShareFile", families: [], requiredTokens: [] },
  { procedure: "Files.ShowDownloadCompletedNotification", families: [], requiredTokens: [] },
  { procedure: "BrowserCookies.ListInstalledBrowsers", families: [], requiredTokens: [] },
  { procedure: "BrowserCookies.GetExtensionConnection", families: [], requiredTokens: [] },
  { procedure: "BrowserCookies.SetExtensionSourceOrder", families: [], requiredTokens: [] },
  { procedure: "BrowserCookies.RemoveExtensionSource", families: [], requiredTokens: [] },
  { procedure: "BrowserCookies.InspectCookieHealth", families: [], requiredTokens: [] },
  { procedure: "BrowserCookies.GetBrowserProfilePath", families: [], requiredTokens: [] },
  { procedure: "BrowserCookies.ValidateBrowserProfilePath", families: [], requiredTokens: [] },
  { procedure: "ShareCapture.Ready", families: [], requiredTokens: ["capture-card", "capture-mermaid"] },
] as const;
/**
 * Stream ledger for the five live observation procedures.
 *
 * **Example** (Count the stream ledger)
 *
 * ```ts
 * import { streamDependencies } from "./Downloads.rpc.js"
 * streamDependencies.length // => 5
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const streamDependencies = [
  { procedure: "Downloads.WatchDeeplink" },
  { procedure: "Downloads.Watch" },
  { procedure: "Player.WatchIconMenu" },
  { procedure: "ShareCapture.Watch" },
  { procedure: "ShareCapture.WatchMermaid" },
] as const;
