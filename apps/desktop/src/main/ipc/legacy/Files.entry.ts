import type { IpcContext } from 'electron-ipc-decorator'
import { registerLegacy } from '../../legacy/registrar.js'
import type { FileSystemService } from '../services/file-system-service.js'

/** Keeps the historical decorator text without recording decorator metadata. */
export function IpcMethod() {
  return (_target, _key, descriptor) => descriptor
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
export const bindFiles = (service: FileSystemService): void => {
  once('fs.readClipboardFilePaths', (context: IpcContext) =>
    service.readClipboardFilePaths(context)
  )
  once('fs.selectDirectory', (context: IpcContext) => service.selectDirectory(context))
  once('fs.selectFile', (context: IpcContext) => service.selectFile(context))
  once('fs.selectMediaFiles', (context: IpcContext) => service.selectMediaFiles(context))
  once(
    'fs.saveTextFile',
    (context: IpcContext, options: Parameters<FileSystemService['saveTextFile']>[1]) =>
      service.saveTextFile(context, options)
  )
  once(
    'fs.saveMarkdownPdf',
    (context: IpcContext, options: Parameters<FileSystemService['saveMarkdownPdf']>[1]) =>
      service.saveMarkdownPdf(context, options)
  )
  once(
    'fs.saveBinaryFile',
    (context: IpcContext, options: Parameters<FileSystemService['saveBinaryFile']>[1]) =>
      service.saveBinaryFile(context, options)
  )
  once(
    'fs.saveSplitShareImage',
    (context: IpcContext, options: Parameters<FileSystemService['saveSplitShareImage']>[1]) =>
      service.saveSplitShareImage(context, options)
  )
  once(
    'fs.shareFile',
    (context: IpcContext, options: Parameters<FileSystemService['shareFile']>[1]) =>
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
