import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import { DeliveryError } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { Completion } from "../renderer/src/transport/DocumentDelivery.model.js";
import { RpcArray, RpcOptional } from "../renderer/src/transport/RpcField.model.js";
import { RpcObserved } from "../renderer/src/transport/RpcObservation.model.js";
import { DownloadsFailure, ExportVideoSource, PathResult, SharePayload, Validation } from "./Downloads.model.js";

/**
 * Declares the frozen RPC surface for clipboard, path and export operations; share this group between handler layers and clients to keep payload, completion and stream contracts aligned.
 *
 * **Example** (Use FilesRpcs with its owner)
 *
 * ```ts
 * import { FilesRpcs } from "./Files.rpc.js"
 * import * as RpcClient from "effect/rpc/RpcClient"
 * export const make = RpcClient.make(FilesRpcs);
 * // Provide the document-owned RpcClient.Protocol and run make in the client scope.
 * // The resulting typed client exposes only this capability group's declared commands.
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FilesRpcs = RpcGroup.make(
  Rpc.make("Files.ReadClipboardFilePaths", {
    success: Completion({ success: RpcArray(S.String).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.SelectDirectory", {
    success: Completion({ success: S.NullOr(S.String).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.SelectFile", {
    success: Completion({ success: S.NullOr(S.String).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.SelectMediaFiles", {
    success: Completion({ success: RpcArray(S.String).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.GetDefaultDownloadPath", {
    success: Completion({ success: S.String.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.OpenMacFilesAndFoldersSettings", {
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.OpenFileLocation", {
    payload: { filePath: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.OpenFile", {
    payload: { filePath: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.CopyFileToClipboard", {
    payload: { filePath: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.FileExists", {
    payload: { filePath: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.DeleteFile", {
    payload: { filePath: S.String, allowMissing: S.Boolean.pipe(RpcOptional) },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.OpenExternal", {
    payload: { url: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.ValidateCookiesFile", {
    payload: { filePath: S.String },
    success: Completion({ success: Validation.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.SaveTextFile", {
    payload: {
      options: S.Struct({
        content: S.String,
        defaultFileName: S.String,
        threadId: S.String.pipe(RpcOptional),
        thinkingLabel: S.String.pipe(RpcOptional),
        source: ExportVideoSource.pipe(RpcOptional),
      }),
    },
    success: Completion({ success: S.NullOr(PathResult).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.SaveMarkdownPdf", {
    payload: {
      options: S.Struct({
        markdown: S.String,
        defaultFileName: S.String,
        title: S.String.pipe(RpcOptional),
        threadId: S.String.pipe(RpcOptional),
        thinkingLabel: S.String.pipe(RpcOptional),
        source: ExportVideoSource.pipe(RpcOptional),
      }),
    },
    success: Completion({ success: S.NullOr(PathResult).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.SaveBinaryFile", {
    payload: { options: S.Struct({ data: S.Uint8ArrayFromBase64, defaultFileName: S.String }) },
    success: Completion({ success: S.NullOr(PathResult).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  // Owner-approved surface addition (PLAN.md amendments 2026-12-06): an edited image saved beside its source.
  Rpc.make("Files.SaveImageCopy", {
    payload: {
      options: S.Struct({
        data: S.Uint8ArrayFromBase64,
        sourcePath: S.String,
        extension: S.Literals(["jpg", "png"]),
      }),
    },
    success: Completion({ success: S.NullOr(PathResult).pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.SaveSplitShareImage", {
    payload: {
      options: S.Struct({ payload: SharePayload, defaultFileName: S.String, imageCount: S.Finite.pipe(RpcOptional) }),
    },
    success: Completion({
      success: S.NullOr(S.Struct({ path: S.String, count: S.Finite })).pipe(RpcObserved),
      error: DownloadsFailure,
    }),
    error: DeliveryError,
  }),
  Rpc.make("Files.ShareFile", {
    payload: { options: S.Struct({ data: S.Uint8ArrayFromBase64, fileName: S.String }) },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  }),
  Rpc.make("Files.ShowDownloadCompletedNotification", {
    payload: { title: S.String, body: S.String, filePaths: RpcArray(S.String), downloadPath: S.String },
    success: Completion({ success: S.Boolean.pipe(RpcObserved), error: DownloadsFailure }),
    error: DeliveryError,
  })
);
