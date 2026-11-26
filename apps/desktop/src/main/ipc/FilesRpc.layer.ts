import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import { ExportVideoSource } from "../../shared/Downloads.model.js";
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
        complete(invocation.headers, () => service.readClipboardFilePaths, "file"),
      "Files.SelectDirectory": (_payload, invocation) =>
        complete(invocation.headers, () => service.selectDirectory, "file"),
      "Files.SelectFile": (_payload, invocation) => complete(invocation.headers, () => service.selectFile, "file"),
      "Files.SelectMediaFiles": (_payload, invocation) =>
        complete(invocation.headers, () => service.selectMediaFiles, "file"),
      "Files.GetDefaultDownloadPath": (_payload, invocation) =>
        complete(invocation.headers, () => service.getDefaultDownloadPath, "file"),
      "Files.OpenMacFilesAndFoldersSettings": (_payload, invocation) =>
        complete(invocation.headers, () => service.openMacFilesAndFoldersSettings, "file"),
      "Files.OpenFileLocation": ({ filePath }, invocation) =>
        complete(invocation.headers, () => service.openFileLocation(filePath), "file"),
      "Files.OpenFile": ({ filePath }, invocation) =>
        complete(invocation.headers, () => service.openFile(filePath), "file"),
      "Files.CopyFileToClipboard": ({ filePath }, invocation) =>
        complete(invocation.headers, () => service.copyFileToClipboard(filePath), "file"),
      "Files.FileExists": ({ filePath }, invocation) =>
        complete(invocation.headers, () => service.fileExists(filePath), "file"),
      "Files.ValidateCookiesFile": ({ filePath }, invocation) =>
        complete(invocation.headers, () => service.validateCookiesFile(filePath), "file"),
      "Files.DeleteFile": ({ filePath, allowMissing }, invocation) =>
        complete(invocation.headers, () => service.deleteFile(filePath, allowMissing), "file"),
      "Files.OpenExternal": ({ url }, invocation) =>
        complete(invocation.headers, () => service.openExternal(url), "file"),
      "Files.SaveTextFile": ({ options }, invocation) =>
        complete(
          invocation.headers,
          () =>
            service.saveTextFile({
              content: options.content,
              defaultFileName: options.defaultFileName,
              ...(S.is(ExportVideoSource)(options.source) ? { source: options.source } : {}),
              ...(options.thinkingLabel === undefined ? {} : { thinkingLabel: options.thinkingLabel }),
              ...(options.threadId === undefined ? {} : { threadId: options.threadId }),
            }),
          "file"
        ),
      "Files.SaveMarkdownPdf": ({ options }, invocation) =>
        complete(
          invocation.headers,
          () =>
            service.saveMarkdownPdf({
              markdown: options.markdown,
              defaultFileName: options.defaultFileName,
              ...(S.is(ExportVideoSource)(options.source) ? { source: options.source } : {}),
              ...(options.thinkingLabel === undefined ? {} : { thinkingLabel: options.thinkingLabel }),
              ...(options.threadId === undefined ? {} : { threadId: options.threadId }),
              ...(options.title === undefined ? {} : { title: options.title }),
            }),
          "file"
        ),
      "Files.SaveBinaryFile": ({ options }, invocation) =>
        complete(invocation.headers, () => service.saveBinaryFile(options), "file"),
      "Files.SaveSplitShareImage": ({ options }, invocation) =>
        complete(
          invocation.headers,
          () =>
            service.saveSplitShareImage({
              payload: options.payload,
              defaultFileName: options.defaultFileName,
              ...(options.imageCount === undefined ? {} : { imageCount: options.imageCount }),
            }),
          "file"
        ),
      "Files.ShareFile": ({ options }, invocation) =>
        complete(invocation.headers, () => service.shareFile(options), "file"),
      "Files.ShowDownloadCompletedNotification": (input, invocation) =>
        complete(invocation.headers, () => service.showDownloadCompletedNotification(input), "file"),
    });
  })
);
