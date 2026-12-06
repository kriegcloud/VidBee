import * as Effect from "effect/Effect";
import { FilesRpcs } from "../../shared/Files.rpc.js";
import { Files } from "../lib/Files.service.js";
import { makeCompletionRpc } from "./CompletionRpc.layer.js";

/**
 * Adapts the native Files service to completion replies without activating it.
 *
 * **Example** (Read the makeFilesHandlers adapter)
 *
 * ```ts
 * import { makeFilesHandlers } from "./FilesRpc.layer.js";
 * void makeFilesHandlers;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const makeFilesHandlers = FilesRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* Files;
    const complete = yield* makeCompletionRpc();
    return FilesRpcs.of({
      "Files.ReadClipboardFilePaths": (_payload, invocation) =>
        complete(invocation.headers, () => service.readClipboardFilePaths, "file", {
          channel: "fs.readClipboardFilePaths",
          kind: "registrar",
        }),
      "Files.SelectDirectory": (_payload, invocation) =>
        complete(invocation.headers, () => service.selectDirectory, "file", {
          channel: "fs.selectDirectory",
          kind: "registrar",
        }),
      "Files.SelectFile": (_payload, invocation) =>
        complete(invocation.headers, () => service.selectFile, "file", { channel: "fs.selectFile", kind: "registrar" }),
      "Files.SelectMediaFiles": (_payload, invocation) =>
        complete(invocation.headers, () => service.selectMediaFiles, "file", {
          channel: "fs.selectMediaFiles",
          kind: "registrar",
        }),
      "Files.GetDefaultDownloadPath": (_payload, invocation) =>
        complete(invocation.headers, () => service.getDefaultDownloadPath, "file", {
          channel: "fs.getDefaultDownloadPath",
          kind: "registrar",
        }),
      "Files.OpenMacFilesAndFoldersSettings": (_payload, invocation) =>
        complete(invocation.headers, () => service.openMacFilesAndFoldersSettings, "file", {
          channel: "fs.openMacFilesAndFoldersSettings",
          kind: "registrar",
        }),
      "Files.OpenFileLocation": ({ filePath }, invocation) =>
        complete(
          invocation.headers,
          () => service.openFileLocation(typeof filePath === "string" ? filePath : ""),
          "file",
          { channel: "fs.openFileLocation", kind: "registrar" }
        ),
      "Files.OpenFile": ({ filePath }, invocation) =>
        complete(invocation.headers, () => service.openFile(typeof filePath === "string" ? filePath : ""), "file", {
          channel: "fs.openFile",
          kind: "registrar",
        }),
      "Files.CopyFileToClipboard": ({ filePath }, invocation) =>
        complete(
          invocation.headers,
          () => service.copyFileToClipboard(typeof filePath === "string" ? filePath : ""),
          "file",
          { channel: "fs.copyFileToClipboard", kind: "registrar" }
        ),
      "Files.FileExists": ({ filePath }, invocation) =>
        complete(invocation.headers, () => service.fileExists(typeof filePath === "string" ? filePath : ""), "file", {
          channel: "fs.fileExists",
          kind: "registrar",
        }),
      "Files.ValidateCookiesFile": ({ filePath }, invocation) =>
        complete(
          invocation.headers,
          () => service.validateCookiesFile(typeof filePath === "string" ? filePath : ""),
          "file",
          { channel: "fs.validateCookiesFile", kind: "registrar" }
        ),
      "Files.DeleteFile": ({ filePath, allowMissing }, invocation) =>
        complete(
          invocation.headers,
          () => service.deleteFile(typeof filePath === "string" ? filePath : "", allowMissing),
          "file",
          { channel: "fs.deleteFile", kind: "registrar" }
        ),
      "Files.OpenExternal": ({ url }, invocation) =>
        complete(invocation.headers, () => service.openExternal(typeof url === "string" ? url : ""), "file", {
          channel: "fs.openExternal",
          kind: "registrar",
        }),
      "Files.SaveTextFile": ({ options }, invocation) =>
        complete(invocation.headers, () => service.saveTextFile(options), "file", {
          channel: "fs.saveTextFile",
          kind: "registrar",
        }),
      "Files.SaveMarkdownPdf": ({ options }, invocation) =>
        complete(invocation.headers, () => service.saveMarkdownPdf(options), "file", {
          channel: "fs.saveMarkdownPdf",
          kind: "directOverride",
        }),
      "Files.SaveBinaryFile": ({ options }, invocation) =>
        complete(invocation.headers, () => service.saveBinaryFile(options), "file", {
          channel: "fs.saveBinaryFile",
          kind: "registrar",
        }),
      "Files.SaveImageCopy": ({ options }, invocation) =>
        complete(invocation.headers, () => service.saveImageCopy(options), "file", {
          channel: "fs.saveImageCopy",
          kind: "registrar",
        }),
      "Files.SaveSplitShareImage": ({ options }, invocation) =>
        complete(invocation.headers, () => service.saveSplitShareImage(options), "file", {
          channel: "fs.saveSplitShareImage",
          kind: "registrar",
        }),
      "Files.ShareFile": ({ options }, invocation) =>
        complete(invocation.headers, () => service.shareFile(options), "file", {
          channel: "fs.shareFile",
          kind: "registrar",
        }),
      "Files.ShowDownloadCompletedNotification": (input, invocation) =>
        complete(invocation.headers, () => service.showDownloadCompletedNotification(input), "file", {
          channel: "fs.showDownloadCompletedNotification",
          kind: "registrar",
        }),
    });
  })
);
