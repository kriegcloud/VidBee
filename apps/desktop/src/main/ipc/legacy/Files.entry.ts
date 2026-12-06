import type { IpcContext } from 'electron-ipc-decorator'
import type { ShareCardPayload } from '../../../shared/types/share-card'
import { registerLegacy } from '../../legacy/registrar.js'

/** Channels registered for the historical file service. */
export interface FilesChannels {
  copyFileToClipboard(context: IpcContext, filePath: string): unknown
  deleteFile(context: IpcContext, filePath: string, allowMissing?: boolean): unknown
  fileExists(context: IpcContext, filePath: string): unknown
  getDefaultDownloadPath(context: IpcContext): unknown
  openExternal(context: IpcContext, url: string): unknown
  openFile(context: IpcContext, filePath: string): unknown
  openFileLocation(context: IpcContext, filePath: string): unknown
  openMacFilesAndFoldersSettings(context: IpcContext): unknown
  readClipboardFilePaths(context: IpcContext): unknown
  saveBinaryFile(
    context: IpcContext,
    options: { data: ArrayBuffer; defaultFileName: string }
  ): unknown
  saveImageCopy(
    context: IpcContext,
    options: { data: ArrayBuffer; sourcePath: string; extension: 'jpg' | 'png' }
  ): unknown
  saveMarkdownPdf(
    context: IpcContext,
    options: { markdown: string; defaultFileName: string }
  ): unknown
  saveSplitShareImage(
    context: IpcContext,
    options: { payload: ShareCardPayload; defaultFileName: string; imageCount?: number }
  ): unknown
  saveTextFile(context: IpcContext, options: { content: string; defaultFileName: string }): unknown
  selectDirectory(context: IpcContext): unknown
  selectFile(context: IpcContext): unknown
  selectMediaFiles(context: IpcContext): unknown
  shareFile(context: IpcContext, options: { data: ArrayBuffer; fileName: string }): unknown
  showDownloadCompletedNotification(
    context: IpcContext,
    title: string,
    body: string,
    filePaths: readonly string[],
    downloadPath: string
  ): unknown
  validateCookiesFile(context: IpcContext, filePath: string): unknown
}

/** Keeps the historical decorator text without recording decorator metadata. */
export function IpcMethod() {
  return (_target: object, _key: string | symbol, descriptor: PropertyDescriptor) => descriptor
}

const registered: string[] = []

const once = <A extends unknown[], R>(
  channel: string,
  handler: (context: IpcContext, ...args: A) => R
): void => {
  if (registered.includes(channel)) {
    return
  }
  registered.push(channel)
  registerLegacy(channel, handler)
}

/**
 * Registers the historical `fs.*` channels with the decorator's async wrapper.
 *
 * **Example** (The binder is a function)
 *
 * ```ts
 * import { bindFiles } from "./Files.entry.js"
 * bindFiles.name === "bindFiles"
 * ```
 *
 * @category registration
 * @since 0.0.0
 */
export const bindFiles = (service: FilesChannels): void => {
  once('fs.readClipboardFilePaths', (context: IpcContext) =>
    service.readClipboardFilePaths(context)
  )
  once('fs.selectDirectory', (context: IpcContext) => service.selectDirectory(context))
  once('fs.selectFile', (context: IpcContext) => service.selectFile(context))
  once('fs.selectMediaFiles', (context: IpcContext) => service.selectMediaFiles(context))
  once(
    'fs.saveTextFile',
    (context: IpcContext, options: { content: string; defaultFileName: string }) =>
      service.saveTextFile(context, options)
  )
  once(
    'fs.saveMarkdownPdf',
    (context: IpcContext, options: { markdown: string; defaultFileName: string }) =>
      service.saveMarkdownPdf(context, options)
  )
  once(
    'fs.saveBinaryFile',
    (context: IpcContext, options: { data: ArrayBuffer; defaultFileName: string }) =>
      service.saveBinaryFile(context, options)
  )
  once(
    'fs.saveImageCopy',
    (
      context: IpcContext,
      options: { data: ArrayBuffer; sourcePath: string; extension: 'jpg' | 'png' }
    ) => service.saveImageCopy(context, options)
  )
  once(
    'fs.saveSplitShareImage',
    (
      context: IpcContext,
      options: { payload: ShareCardPayload; defaultFileName: string; imageCount?: number }
    ) => service.saveSplitShareImage(context, options)
  )
  once('fs.shareFile', (context: IpcContext, options: { data: ArrayBuffer; fileName: string }) =>
    service.shareFile(context, options)
  )
  once('fs.validateCookiesFile', (context: IpcContext, filePath: string) =>
    service.validateCookiesFile(context, filePath)
  )
  once('fs.getDefaultDownloadPath', (context: IpcContext) =>
    service.getDefaultDownloadPath(context)
  )
  once('fs.openFileLocation', (context: IpcContext, filePath: string) =>
    service.openFileLocation(context, filePath)
  )
  once('fs.openFile', (context: IpcContext, filePath: string) =>
    service.openFile(context, filePath)
  )
  once('fs.copyFileToClipboard', (context: IpcContext, filePath: string) =>
    service.copyFileToClipboard(context, filePath)
  )
  once('fs.openExternal', (context: IpcContext, url: string) => service.openExternal(context, url))
  once('fs.openMacFilesAndFoldersSettings', (context: IpcContext) =>
    service.openMacFilesAndFoldersSettings(context)
  )
  once(
    'fs.showDownloadCompletedNotification',
    (context: IpcContext, title: string, body: string, filePaths: string[], downloadPath: string) =>
      service.showDownloadCompletedNotification(context, title, body, filePaths, downloadPath)
  )
  once('fs.fileExists', (context: IpcContext, filePath: string) =>
    service.fileExists(context, filePath)
  )
  once('fs.deleteFile', (context: IpcContext, filePath: string, allowMissing?: boolean) =>
    service.deleteFile(context, filePath, allowMissing)
  )
}
