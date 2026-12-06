import type { CookieHealth, InstalledCookieBrowser } from '@vidbee/downloader-core/cookie-setup'
import type { IpcContext } from 'electron-ipc-decorator'
import type { ExtensionCookieConnection } from '../../../shared/extension-cookies'
import type { ShareCardPayload } from '../../../shared/types/share-card'
import type { FilesChannels } from '../../ipc/legacy/Files.entry'
import type { FilesActivationHosts } from '../../ipc/legacy/FilesActivation.entry'
import type { PlayerChannels } from '../../ipc/legacy/Player.entry'
import type { ThumbnailChannels } from '../../ipc/legacy/Thumbnail.entry'
import type { ExportVideoSource } from '../markdown-pdf'

/** Concrete method returns for selected Files entries; registration remains permissive. */
export interface FilesActivationChannels extends FilesChannels {
  frameHosts(): FilesActivationHosts
  sanitizePath(target: string): string
  escapeForPlist(value: string): string
  copyFileToClipboard(context: IpcContext, filePath: string): Promise<boolean>
  deleteFile(context: IpcContext, filePath: string, allowMissing?: boolean): Promise<boolean>
  fileExists(context: IpcContext, filePath: string): Promise<boolean>
  getDefaultDownloadPath(context: IpcContext): string
  openExternal(context: IpcContext, url: string): Promise<boolean>
  openFile(context: IpcContext, filePath: string): Promise<boolean>
  openFileLocation(context: IpcContext, filePath: string): Promise<boolean>
  openMacFilesAndFoldersSettings(context: IpcContext): Promise<boolean>
  readClipboardFilePaths(context: IpcContext): string[]
  saveBinaryFile(
    context: IpcContext,
    options: { data: ArrayBuffer; defaultFileName: string }
  ): Promise<{ path: string } | null>
  saveImageCopy(
    context: IpcContext,
    options: { data: ArrayBuffer; sourcePath: string; extension: 'jpg' | 'png' }
  ): Promise<{ path: string } | null>
  saveMarkdownPdf(
    context: IpcContext,
    options: {
      markdown: string
      defaultFileName: string
      title?: string
      threadId?: string
      thinkingLabel?: string
      source?: ExportVideoSource
    }
  ): { defaultPath: string; filters: Array<{ extensions: string[]; name: string }> }
  saveSplitShareImage(
    context: IpcContext,
    options: { payload: ShareCardPayload; defaultFileName: string; imageCount?: number }
  ): Promise<{ path: string; count: number } | null>
  saveTextFile(
    context: IpcContext,
    options: {
      content: string
      defaultFileName: string
      threadId?: string
      thinkingLabel?: string
      source?: ExportVideoSource
    }
  ): Promise<{ path: string } | null>
  selectDirectory(context: IpcContext): Promise<string | null>
  selectFile(context: IpcContext): Promise<string | null>
  selectMediaFiles(context: IpcContext): Promise<string[]>
  shareFile(context: IpcContext, options: { data: ArrayBuffer; fileName: string }): Promise<boolean>
  showDownloadCompletedNotification(
    context: IpcContext,
    title: string,
    body: string,
    filePaths: readonly string[],
    downloadPath: string
  ): boolean
  validateCookiesFile(
    context: IpcContext,
    filePath: string
  ): Promise<{ valid: boolean; reason?: 'not-found' | 'sqlite' | 'binary' | 'not-netscape' }>
}

/** Cookie positional contract, kept independent of the decorated implementation graph. */
export interface CookieChannels {
  extensionHealth(): CookieHealth | null
  browserHealth(browser: string, profile: string): CookieHealth
  fileHealth(cookiesPath: string): Promise<CookieHealth>
  listInstalledBrowsers(context: IpcContext): InstalledCookieBrowser[]
  getExtensionConnection(context: IpcContext): ExtensionCookieConnection
  setExtensionSourceOrder(context: IpcContext, sourceIds: string[]): ExtensionCookieConnection
  removeExtensionSource(context: IpcContext, sourceId: string): ExtensionCookieConnection
  inspectCookieHealth(
    context: IpcContext,
    input: { browser: string; profile: string; cookiesPath: string }
  ): Promise<CookieHealth>
  getBrowserProfilePath(context: IpcContext, browser: string): string
  validateBrowserProfilePath(
    context: IpcContext,
    browser: string,
    profilePath: string
  ): { valid: boolean; reason?: string }
}

/** Positional entries only; native suppliers continue borrowing the original owners. */
export interface MediaActivation {
  readonly files: FilesActivationChannels
  readonly thumbnail: ThumbnailChannels
  readonly player: PlayerChannels
  readonly cookies: CookieChannels
}

/** Absent for standalone retained execution. No owner is acquired by importing this registry. */
export let mediaActivation: MediaActivation | undefined

/** Retained-module identity used to reject unsupported registry eviction in reload proof. */
export const mediaRegistryIdentity = {}
let preparing = false
let warned = false

const callable = (record: object | null | undefined, names: readonly string[]): boolean =>
  record !== null &&
  record !== undefined &&
  names.every((name) => typeof Reflect.get(record, name) === 'function')

/** Prepare inert entries, validate every callable surface, then publish all four together. */
export const installMediaBindings = (
  prepare: () => MediaActivation,
  diagnostic: (family: string) => void
): MediaActivation => {
  if (mediaActivation !== undefined) {
    if (!warned) {
      warned = true
      for (const family of ['files', 'thumbnail', 'player', 'cookies']) {
        try {
          diagnostic(family)
        } catch {
          /* Diagnostic failure cannot replace the surviving entries. */
        }
      }
    }
    return mediaActivation
  }
  if (preparing) {
    throw new Error('Media activation is already being prepared')
  }
  preparing = true
  try {
    const proposed = prepare()
    if (
      !(
        callable(proposed?.files, [
          'frameHosts',
          'sanitizePath',
          'escapeForPlist',
          'copyFileToClipboard',
          'deleteFile',
          'fileExists',
          'getDefaultDownloadPath',
          'openExternal',
          'openFile',
          'openFileLocation',
          'openMacFilesAndFoldersSettings',
          'readClipboardFilePaths',
          'saveBinaryFile',
          'saveImageCopy',
          'saveMarkdownPdf',
          'saveSplitShareImage',
          'saveTextFile',
          'selectDirectory',
          'selectFile',
          'selectMediaFiles',
          'shareFile',
          'showDownloadCompletedNotification',
          'validateCookiesFile'
        ]) &&
        callable(proposed?.thumbnail, ['getThumbnailPath', 'getLocalPoster']) &&
        callable(proposed?.player, ['attach', 'detach', 'syncIconMenu']) &&
        callable(proposed?.cookies, [
          'extensionHealth',
          'browserHealth',
          'fileHealth',
          'listInstalledBrowsers',
          'getExtensionConnection',
          'setExtensionSourceOrder',
          'removeExtensionSource',
          'inspectCookieHealth',
          'getBrowserProfilePath',
          'validateBrowserProfilePath'
        ])
      )
    ) {
      throw new Error('Incomplete media activation')
    }
    mediaActivation = proposed
    return proposed
  } finally {
    preparing = false
  }
}
