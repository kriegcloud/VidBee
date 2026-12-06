import { FanslyCommandSchema } from "@vidbee/downloader-core/fansly-profile";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import { ExtensionCookieConnection } from "../../../shared/extension-cookies.js";
import { PlaylistDownloadResult, PlaylistInfo } from "../../../shared/types/Desktop.model.js";
import { invokeLegacyCapability } from "../runtime/LegacyCapabilityInvocation.entry.js";
import {
  ActiveDownloadView,
  BrowserValidationView,
  CancellationCountsView,
  CookieValidationView,
  HistoryCountsView,
  HistoryDownloadView,
  QueueStatusView,
  SocialDownloadView,
  SocialInspectionView,
  SplitImageView,
} from "./RendererCapabilities.model.js";
import type { LegacyCapabilityShape } from "../../../shared/types/CapabilityIpc.model.js";
import type { RendererCapabilities } from "../runtime/RendererCapabilities.service.js";
import type { makeRendererDocumentOwner } from "../runtime/RendererInvocation.entry.js";
import type { DocumentMode } from "./RendererCapabilities.model.js";

type PositionalInputs<G extends keyof LegacyCapabilityShape> = {
  readonly [M in keyof LegacyCapabilityShape[G]]: LegacyCapabilityShape[G][M] extends (...args: infer Args) => unknown
    ? (...args: Args) => unknown
    : never;
};
type Services = typeof RendererCapabilities.Service;
type Reply<A> = {
  readonly exit:
    | { readonly _tag: "Success"; readonly value: A }
    | { readonly _tag: "Failure"; readonly error: import("../../../shared/Downloads.model.js").DownloadsFailure };
  readonly cuts: ReadonlyArray<import("../transport/DocumentDelivery.model.js").Cut>;
};
// JSON reconstruction produces mutable arrays. Narrow the observed array itself,
// before invocation settlement, so an AbsentResult still bypasses success projection.
const isMutableArray = <Value>(value: ReadonlyArray<Value>): value is Value[] => A.isArray(value);
const mutableReply = <Value, Error>(reply: Effect.Effect<Reply<ReadonlyArray<Value>>, Error>) =>
  reply.pipe(
    Effect.map((completion): Reply<Value[]> => {
      if (completion.exit._tag === "Failure") return { ...completion, exit: completion.exit };
      const value = completion.exit.value;
      if (!isMutableArray(value)) throw new TypeError("Expected an array observation");
      return { ...completion, exit: { _tag: "Success", value } };
    })
  );
// Decode the view first, then carry the proof to the original wire observation.
// The decode result is deliberately discarded: key order, extra keys and nested
// object identity remain those of the received value.
const viewReply = <View extends S.Constraint, Value, Error>(view: View, reply: Effect.Effect<Reply<Value>, Error>) =>
  reply.pipe(
    Effect.flatMap((completion): Effect.Effect<Reply<View["Type"]>, Error | S.SchemaError> => {
      if (completion.exit._tag === "Failure") return Effect.succeed({ ...completion, exit: completion.exit });
      const value = completion.exit.value;
      return S.decodeUnknownEffect(S.toType(view))(value).pipe(
        Effect.flatMap(() =>
          S.decodeUnknownEffect(S.declare((observed: unknown): observed is View["Type"] => observed === value))(value)
        ),
        Effect.map((observed) => ({ ...completion, exit: { _tag: "Success", value: observed } }))
      );
    })
  );
const weakOrEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === false ||
  value === 0 ||
  (typeof value === "number" && Number.isNaN(value)) ||
  value === "";
/**
 * Creates stable positional wrappers over the document's cached capability client.
 * Local guards and payload construction run inside the invocation Promise. The two
 * all-input exceptions and hidden thumbnail route borrow explicit legacy ports.
 *
 * **Example** (Construct an inert facade)
 * ```ts
 * import { makeCapabilityFacade } from "./RendererCapabilities.entry.js";
 * export const make = makeCapabilityFacade;
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const makeCapabilityFacade = ({
  document,
  services,
  legacy,
  mode = "visible",
}: {
  readonly document: ReturnType<typeof makeRendererDocumentOwner>;
  readonly services: Services;
  readonly legacy: {
    readonly openExternal: LegacyCapabilityShape["fs"]["openExternal"];
    readonly inspectCookieHealth: LegacyCapabilityShape["browserCookies"]["inspectCookieHealth"];
    readonly hiddenThumbnail: LegacyCapabilityShape["thumbnail"]["getThumbnailPath"];
  };
  readonly mode?: typeof DocumentMode.Type;
}) => {
  const client = services.client;
  const call = <A, E>(channel: string, body: () => Effect.Effect<Reply<A>, E>) =>
    invokeLegacyCapability({ document, channel, call: body });
  const local = <A>(value: A): Reply<A> => ({ exit: { _tag: "Success", value }, cuts: [] });
  return {
    download: {
      fanslyProfileCommand: (input) =>
        call("download.fanslyProfileCommand", () =>
          Effect.flatMap(S.decodeUnknownEffect(S.toType(FanslyCommandSchema))(input), (command) =>
            client["Downloads.FanslyProfileCommand"]({ input: command })
          )
        ),
      listFanslyProfiles: () =>
        call("download.listFanslyProfiles", () => mutableReply(client["Downloads.ListFanslyProfiles"]())),
      downloadFanslyProfile: (input) =>
        call("download.downloadFanslyProfile", () => client["Downloads.DownloadFanslyProfile"]({ input })),
      onlyFansProfileCommand: (input) =>
        call("download.onlyFansProfileCommand", () => client["Downloads.OnlyFansProfileCommand"]({ input })),
      listOnlyFansProfiles: () =>
        call("download.listOnlyFansProfiles", () => mutableReply(client["Downloads.ListOnlyFansProfiles"]())),
      downloadOnlyFansProfile: (input) =>
        call("download.downloadOnlyFansProfile", () => client["Downloads.DownloadOnlyFansProfile"]({ input })),
      inspectSocialMedia: (url) =>
        call("download.inspectSocialMedia", () =>
          viewReply(SocialInspectionView, client["Downloads.InspectSocialMedia"]({ url }))
        ),
      openSocialProfileLogin: (url) =>
        call("download.openSocialProfileLogin", () => client["Downloads.OpenSocialProfileLogin"]({ url })),
      getSocialProfile: (url) => call("download.getSocialProfile", () => client["Downloads.GetSocialProfile"]({ url })),
      listSocialProfiles: () =>
        call("download.listSocialProfiles", () => mutableReply(client["Downloads.ListSocialProfiles"]())),
      mapSocialProfile: (url, category) =>
        call("download.mapSocialProfile", () => client["Downloads.MapSocialProfile"]({ url, category })),
      stopSocialProfile: (url) =>
        call("download.stopSocialProfile", () => client["Downloads.StopSocialProfile"]({ url })),
      downloadSocialProfileItems: (
        ...args: Parameters<LegacyCapabilityShape["download"]["downloadSocialProfileItems"]>
      ) =>
        call("download.downloadSocialProfileItems", () => {
          const [url, category, ids, destination] = args;
          return client["Downloads.DownloadSocialProfileItems"]({
            url,
            category,
            ids,
            ...(args.length > 3 ? { destination } : {}),
          });
        }),
      downloadSocialMedia: (request) =>
        call("download.downloadSocialMedia", () =>
          viewReply(SocialDownloadView, client["Downloads.DownloadSocialMedia"]({ request }))
        ),
      getVideoInfo: (url) => call("download.getVideoInfo", () => client["Downloads.GetVideoInfo"]({ url })),
      resolveUrl: (url) => call("download.resolveUrl", () => client["Downloads.ResolveUrl"]({ url })),
      getVideoInfoWithCommand: (url) =>
        call("download.getVideoInfoWithCommand", () => client["Downloads.GetVideoInfoWithCommand"]({ url })),
      getPlaylistInfo: (url) =>
        call("download.getPlaylistInfo", () => viewReply(PlaylistInfo, client["Downloads.GetPlaylistInfo"]({ url }))),
      listInstagramProfiles: () =>
        call("download.listInstagramProfiles", () => mutableReply(client["Downloads.ListInstagramProfiles"]())),
      cancelInstagramProfileMapping: (url) =>
        call("download.cancelInstagramProfileMapping", () =>
          client["Downloads.CancelInstagramProfileMapping"]({ url })
        ),
      listMappingJobs: () =>
        call("download.listMappingJobs", () => mutableReply(client["Downloads.ListMappingJobs"]())),
      cancelMappingJob: (id) => call("download.cancelMappingJob", () => client["Downloads.CancelMappingJob"]({ id })),
      inspectInstagramProfile: (...args: Parameters<LegacyCapabilityShape["download"]["inspectInstagramProfile"]>) =>
        call("download.inspectInstagramProfile", () => {
          const [url, categories] = args;
          return client["Downloads.InspectInstagramProfile"]({ url, ...(args.length > 1 ? { categories } : {}) });
        }),
      startDownload: (id, options) =>
        call("download.startDownload", () => client["Downloads.StartDownload"]({ id, options })),
      cancelDownload: (id) => call("download.cancelDownload", () => client["Downloads.CancelDownload"]({ id })),
      cancelAllDownloads: () =>
        call("download.cancelAllDownloads", () =>
          viewReply(CancellationCountsView, client["Downloads.CancelAllDownloads"]())
        ),
      pauseDownload: (id) => call("download.pauseDownload", () => client["Downloads.PauseDownload"]({ id })),
      resumeDownload: (id) => call("download.resumeDownload", () => client["Downloads.ResumeDownload"]({ id })),
      retryDownload: (id) => call("download.retryDownload", () => client["Downloads.RetryDownload"]({ id })),
      getQueueStatus: () =>
        call("download.getQueueStatus", () => viewReply(QueueStatusView, client["Downloads.GetQueueStatus"]())),
      getActiveDownloads: () =>
        call("download.getActiveDownloads", () =>
          viewReply(
            S.Array(ActiveDownloadView).pipe(S.mutable),
            Effect.flatMap(services.downloadsRegistered, (token) => client["Downloads.GetActiveDownloads"]({ token }))
          )
        ),
      updateDownloadInfo: (id, updates) =>
        call("download.updateDownloadInfo", () => client["Downloads.UpdateDownloadInfo"]({ id, updates })),
      startPlaylistDownload: (options) =>
        call("download.startPlaylistDownload", () =>
          viewReply(PlaylistDownloadResult, client["Downloads.StartPlaylistDownload"]({ options }))
        ),
      startInstagramProfileDownload: (input) =>
        call("download.startInstagramProfileDownload", () =>
          client["Downloads.StartInstagramProfileDownload"]({ input })
        ),
    } satisfies PositionalInputs<"download">,
    history: {
      getHistory: () =>
        call("history.getHistory", () =>
          viewReply(
            S.Array(HistoryDownloadView).pipe(S.mutable),
            Effect.flatMap(services.downloadsRegistered, (token) => client["History.GetHistory"]({ token }))
          )
        ),
      getHistoryById: (id) =>
        call("history.getHistoryById", () =>
          viewReply(S.UndefinedOr(HistoryDownloadView), client["History.GetHistoryById"]({ id }))
        ),
      addHistoryItem: (item) => call("history.addHistoryItem", () => client["History.AddHistoryItem"]({ item })),
      removeHistoryItem: (id) => call("history.removeHistoryItem", () => client["History.RemoveHistoryItem"]({ id })),
      removeHistoryItems: (ids) =>
        call("history.removeHistoryItems", () => client["History.RemoveHistoryItems"]({ ids })),
      removeHistoryByPlaylistId: (playlistId) =>
        call("history.removeHistoryByPlaylistId", () => client["History.RemoveHistoryByPlaylistId"]({ playlistId })),
      clearHistory: () => call("history.clearHistory", () => client["History.ClearHistory"]()),
      getHistoryCount: () =>
        call("history.getHistoryCount", () => viewReply(HistoryCountsView, client["History.GetHistoryCount"]())),
    } satisfies PositionalInputs<"history">,
    fs: {
      readClipboardFilePaths: () =>
        call("fs.readClipboardFilePaths", () => mutableReply(client["Files.ReadClipboardFilePaths"]())),
      selectDirectory: () => call("fs.selectDirectory", () => client["Files.SelectDirectory"]()),
      selectFile: () => call("fs.selectFile", () => client["Files.SelectFile"]()),
      selectMediaFiles: () => call("fs.selectMediaFiles", () => mutableReply(client["Files.SelectMediaFiles"]())),
      saveTextFile: (options) =>
        call("fs.saveTextFile", () =>
          viewReply(
            S.NullOr(S.Struct({ path: S.String.pipe(S.mutableKey) })),
            client["Files.SaveTextFile"]({ options })
          )
        ),
      saveMarkdownPdf: (options) =>
        call("fs.saveMarkdownPdf", () =>
          viewReply(
            S.NullOr(S.Struct({ path: S.String.pipe(S.mutableKey) })),
            client["Files.SaveMarkdownPdf"]({ options })
          )
        ),
      saveBinaryFile: (options) =>
        call("fs.saveBinaryFile", () =>
          viewReply(
            S.NullOr(S.Struct({ path: S.String.pipe(S.mutableKey) })),
            client["Files.SaveBinaryFile"]({ options: { ...options, data: new Uint8Array(options.data) } })
          )
        ),
      saveImageCopy: (options) =>
        call("fs.saveImageCopy", () =>
          viewReply(
            S.NullOr(S.Struct({ path: S.String.pipe(S.mutableKey) })),
            client["Files.SaveImageCopy"]({ options: { ...options, data: new Uint8Array(options.data) } })
          )
        ),
      saveSplitShareImage: (options) =>
        call("fs.saveSplitShareImage", () =>
          viewReply(S.NullOr(SplitImageView), client["Files.SaveSplitShareImage"]({ options }))
        ),
      shareFile: (options) =>
        call("fs.shareFile", () =>
          client["Files.ShareFile"]({ options: { ...options, data: new Uint8Array(options.data) } })
        ),
      validateCookiesFile: (filePath) =>
        call("fs.validateCookiesFile", () =>
          viewReply(
            CookieValidationView,
            weakOrEmpty(filePath)
              ? Effect.succeed(local({ valid: false, reason: "not-found" }))
              : client["Files.ValidateCookiesFile"]({ filePath })
          )
        ),
      getDefaultDownloadPath: () => call("fs.getDefaultDownloadPath", () => client["Files.GetDefaultDownloadPath"]()),
      openFileLocation: (filePath) =>
        call("fs.openFileLocation", () =>
          weakOrEmpty(filePath) ? Effect.succeed(local(false)) : client["Files.OpenFileLocation"]({ filePath })
        ),
      openFile: (filePath) =>
        call("fs.openFile", () =>
          weakOrEmpty(filePath) ? Effect.succeed(local(false)) : client["Files.OpenFile"]({ filePath })
        ),
      copyFileToClipboard: (filePath) =>
        call("fs.copyFileToClipboard", () =>
          weakOrEmpty(filePath) ? Effect.succeed(local(false)) : client["Files.CopyFileToClipboard"]({ filePath })
        ),
      openMacFilesAndFoldersSettings: () =>
        call("fs.openMacFilesAndFoldersSettings", () => client["Files.OpenMacFilesAndFoldersSettings"]()),
      showDownloadCompletedNotification: (title, body, filePaths, downloadPath) =>
        call("fs.showDownloadCompletedNotification", () =>
          client["Files.ShowDownloadCompletedNotification"]({ title, body, filePaths, downloadPath })
        ),
      fileExists: (filePath) =>
        call("fs.fileExists", () =>
          weakOrEmpty(filePath) ? Effect.succeed(local(false)) : client["Files.FileExists"]({ filePath })
        ),
      deleteFile: (...args: Parameters<LegacyCapabilityShape["fs"]["deleteFile"]>) =>
        call("fs.deleteFile", () => {
          const [filePath, allowMissing] = args;
          return weakOrEmpty(filePath)
            ? Effect.succeed(local(false))
            : client["Files.DeleteFile"]({ filePath, ...(args.length > 1 ? { allowMissing } : {}) });
        }),
      openExternal: (url) => legacy.openExternal(url),
    } satisfies PositionalInputs<"fs">,
    player: {
      attach: (input) => call("player.attach", () => client["Player.Attach"]({ input })),
      detach: () => call("player.detach", () => client["Player.Detach"]()),
      syncIconMenu: (state) => call("player.syncIconMenu", () => client["Player.SyncIconMenu"]({ state })),
    } satisfies PositionalInputs<"player">,
    browserCookies: {
      listInstalledBrowsers: () =>
        call("browserCookies.listInstalledBrowsers", () =>
          mutableReply(client["BrowserCookies.ListInstalledBrowsers"]())
        ),
      getExtensionConnection: () =>
        call("browserCookies.getExtensionConnection", () =>
          viewReply(ExtensionCookieConnection, client["BrowserCookies.GetExtensionConnection"]())
        ),
      setExtensionSourceOrder: (sourceIds) =>
        call("browserCookies.setExtensionSourceOrder", () =>
          viewReply(ExtensionCookieConnection, client["BrowserCookies.SetExtensionSourceOrder"]({ sourceIds }))
        ),
      removeExtensionSource: (sourceId) =>
        call("browserCookies.removeExtensionSource", () =>
          viewReply(ExtensionCookieConnection, client["BrowserCookies.RemoveExtensionSource"]({ sourceId }))
        ),
      getBrowserProfilePath: (browser) =>
        call("browserCookies.getBrowserProfilePath", () =>
          weakOrEmpty(browser) ? Effect.succeed(local("")) : client["BrowserCookies.GetBrowserProfilePath"]({ browser })
        ),
      validateBrowserProfilePath: (browser, profilePath) =>
        call("browserCookies.validateBrowserProfilePath", () =>
          viewReply(
            BrowserValidationView,
            weakOrEmpty(browser) || browser === "none"
              ? Effect.succeed(local({ valid: false, reason: "browserUnsupported" }))
              : client["BrowserCookies.ValidateBrowserProfilePath"]({ browser, profilePath })
          )
        ),
      inspectCookieHealth: (input) => legacy.inspectCookieHealth(input),
    } satisfies PositionalInputs<"browserCookies">,
    thumbnail: {
      getThumbnailPath: (url) =>
        mode === "capture"
          ? legacy.hiddenThumbnail(url)
          : call("thumbnail.getThumbnailPath", () =>
              weakOrEmpty(url) ? Effect.succeed(local(null)) : client["Thumbnail.GetThumbnailPath"]({ url })
            ),
      getLocalPoster: (request) =>
        call("thumbnail.getLocalPoster", () =>
          request == null || (weakOrEmpty(request.filePath) && weakOrEmpty(request.directory))
            ? Effect.succeed(local(null))
            : client["Thumbnail.GetLocalPoster"]({ request })
        ),
    } satisfies PositionalInputs<"thumbnail">,
  };
};
