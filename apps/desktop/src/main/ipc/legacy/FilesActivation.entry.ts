import type { execSync as ExecSync } from 'node:child_process'
import type * as FileSystem from 'node:fs/promises'
import type * as OperatingSystem from 'node:os'
import type * as NodePath from 'node:path'
import type { fileURLToPath as FileURLToPath, pathToFileURL as PathToFileURL } from 'node:url'
import type {
  clipboard as ClipboardHost,
  dialog as DialogHost,
  Notification as NotificationHost,
  ShareMenu as ShareMenuHost,
  shell as ShellHost,
  BrowserWindow as WindowHost
} from 'electron'
import type { IpcContext } from 'electron-ipc-decorator'
import type { ShareCardPayload } from '../../../shared/types/share-card'
import {
  ascii,
  clipboardCopyFailure,
  clipboardPlist,
  cookieValidationFailure,
  directoryDialogProperties,
  escapePlist,
  fileDialogProperties,
  fileErrorCode,
  fileSaveFilters,
  macFilesSettingsUrls,
  mediaDialogOptions,
  sanitizePath,
  utf8,
  utf16le,
  validateCookieSample,
  windowsClipboardCommand
} from '../../lib/FilesPolicy.model'
import type { FilesActivationChannels } from '../../lib/legacy/MediaActivationRegistry'
import type * as MarkdownPdf from '../../lib/markdown-pdf'
import type { ExportVideoSource } from '../../lib/markdown-pdf'

/** Raw objects preserve host receivers; functions preserve the original bare-call boundary. */
export interface FilesActivationHosts {
  readonly fs: typeof FileSystem
  readonly os: typeof OperatingSystem
  readonly path: typeof NodePath
  readonly process: Pick<NodeJS.Process, 'platform' | 'pid'>
  readonly clock: Pick<DateConstructor, 'now'>
  readonly fileURLToPath: typeof FileURLToPath
  readonly pathToFileURL: typeof PathToFileURL
  readonly execSync: typeof ExecSync
  readonly execFileAsync: (command: string, args: string[]) => Promise<unknown>
  readonly BrowserWindow: typeof WindowHost
  readonly clipboard: typeof ClipboardHost
  readonly dialog: typeof DialogHost
  readonly Notification: typeof NotificationHost
  readonly ShareMenu: typeof ShareMenuHost
  readonly shell: typeof ShellHost
  readonly isBrowserOpenableUrl: (url: string) => boolean
  readonly getPortableDownloadsPath: () => string
  readonly isPortableMode: boolean
  readonly scopedLoggers: {
    readonly system: {
      error(message: string, ...args: unknown[]): void
      warn(message: string, ...args: unknown[]): void
    }
  }
  readonly markdownWithEmbeddedImages: (content: string, threadId?: string) => Promise<string>
  readonly writeMarkdownPdf: (
    target: string,
    options: Parameters<FilesActivationChannels['saveMarkdownPdf']>[1]
  ) => Promise<void>
  readonly withVidBeeExportAttribution: typeof MarkdownPdf.withVidBeeExportAttribution
  readonly withVideoSourceLink: typeof MarkdownPdf.withVideoSourceLink
  readonly captureShareCardPages: (
    payload: ShareCardPayload,
    imageCount?: number
  ) => Promise<Buffer[]>
  readonly saveSplitShareImageFiles: (
    directory: string,
    options: { images: Buffer[]; defaultFileName: string }
  ) => Promise<{ path: string; count: number }>
}

/** Retain all public and private Files frames over the existing raw resources and shared policies. */
export const makeFilesEntry = (hosts: FilesActivationHosts): FilesActivationChannels => {
  const {
    fs,
    os,
    path,
    process,
    fileURLToPath,
    pathToFileURL,
    execSync,
    execFileAsync,
    BrowserWindow,
    clipboard,
    dialog,
    Notification,
    ShareMenu,
    shell,
    isBrowserOpenableUrl,
    getPortableDownloadsPath,
    scopedLoggers,
    markdownWithEmbeddedImages,
    writeMarkdownPdf,
    withVidBeeExportAttribution,
    withVideoSourceLink,
    captureShareCardPages,
    saveSplitShareImageFiles
  } = hosts
  class FilesEntry {
    frameHosts(): FilesActivationHosts {
      return hosts
    }
    /**
     * Read file paths currently on the system clipboard (Finder / Explorer copy).
     */
    readClipboardFilePaths(_context: IpcContext): string[] {
      try {
        if (process.platform === 'darwin') {
          const raw = clipboard.read('public.file-url')
          if (!raw.trim()) {
            return []
          }
          return raw
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
              if (!line.toLowerCase().startsWith('file:')) {
                return line
              }
              try {
                return fileURLToPath(line)
              } catch {
                return line
              }
            })
        }
      } catch {
        return []
      }
      return []
    }

    async selectDirectory(_context: IpcContext): Promise<string | null> {
      const result = await dialog.showOpenDialog({
        properties: directoryDialogProperties()
      })

      if (result.canceled || result.filePaths.length === 0) {
        return null
      }

      return result.filePaths[0]
    }

    async selectFile(_context: IpcContext): Promise<string | null> {
      const result = await dialog.showOpenDialog({
        properties: fileDialogProperties()
      })

      if (result.canceled || result.filePaths.length === 0) {
        return null
      }

      return result.filePaths[0]
    }

    /**
     * Open a multi-select dialog filtered to local audio and video files.
     */
    async selectMediaFiles(_context: IpcContext): Promise<string[]> {
      const options = mediaDialogOptions()
      const window = BrowserWindow.getFocusedWindow()
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options)

      if (result.canceled || result.filePaths.length === 0) {
        return []
      }

      return result.filePaths
    }

    /**
     * Ask the user where to save a UTF-8 text file and write it.
     */
    async saveTextFile(
      _context: IpcContext,
      options: {
        content: string
        defaultFileName: string
        threadId?: string
        thinkingLabel?: string
        source?: ExportVideoSource
      }
    ): Promise<{ path: string } | null> {
      const fileName = path.basename(options.defaultFileName || 'transcript.txt')
      const defaultPath = path.join(this.getDefaultDownloadPath(_context), fileName)
      const extension = path.extname(fileName).replace('.', '') || 'txt'
      const filterName = extension === 'md' ? 'Markdown' : 'Text'
      const saveOptions = {
        defaultPath,
        filters: [{ extensions: [extension], name: filterName }]
      }
      const window = BrowserWindow.getFocusedWindow()
      const result = window
        ? await dialog.showSaveDialog(window, saveOptions)
        : await dialog.showSaveDialog(saveOptions)

      if (result.canceled || !result.filePath) {
        return null
      }

      const normalizedPath = path.normalize(this.sanitizePath(result.filePath))
      let content = await markdownWithEmbeddedImages(options.content, options.threadId)
      if (options.threadId) {
        content = withVidBeeExportAttribution(content, options.thinkingLabel)
      }
      if (extension === 'md') {
        content = withVideoSourceLink(content, options.source)
      }
      await fs.writeFile(normalizedPath, content, 'utf8')
      return { path: normalizedPath }
    }

    /**
     * Ask the user where to save a PDF, render markdown in a hidden window, and write it.
     *
     * @param _context IPC call context.
     * @param options Markdown body and the suggested download name.
     */
    async saveMarkdownPdf(
      _context: IpcContext,
      options: {
        markdown: string
        defaultFileName: string
        title?: string
        threadId?: string
        thinkingLabel?: string
        source?: ExportVideoSource
      }
    ): Promise<{ path: string } | null> {
      let fileName = path.basename(options.defaultFileName || 'VidBeep.pdf')
      if (!fileName.toLowerCase().endsWith('.pdf')) {
        fileName = `${fileName}.pdf`
      }
      const defaultPath = path.join(this.getDefaultDownloadPath(_context), fileName)
      const saveOptions = {
        defaultPath,
        filters: fileSaveFilters('pdf')
      }
      const window = BrowserWindow.getFocusedWindow()
      const result = window
        ? await dialog.showSaveDialog(window, saveOptions)
        : await dialog.showSaveDialog(saveOptions)

      if (result.canceled || !result.filePath) {
        return null
      }

      const normalizedPath = path.normalize(this.sanitizePath(result.filePath))
      await writeMarkdownPdf(normalizedPath, options)
      return { path: normalizedPath }
    }

    /**
     * Ask the user where to save a PNG (or other binary) and write it.
     *
     * @param _context IPC call context.
     * @param options File bytes and the suggested download name.
     */
    async saveBinaryFile(
      _context: IpcContext,
      options: { data: ArrayBuffer; defaultFileName: string }
    ): Promise<{ path: string } | null> {
      let fileName = path.basename(options.defaultFileName || 'VidBeep.png')
      if (!fileName.toLowerCase().endsWith('.png')) {
        fileName = `${fileName}.png`
      }
      const defaultPath = path.join(this.getDefaultDownloadPath(_context), fileName)
      const saveOptions = {
        defaultPath,
        filters: fileSaveFilters('png')
      }
      const window = BrowserWindow.getFocusedWindow()
      const result = window
        ? await dialog.showSaveDialog(window, saveOptions)
        : await dialog.showSaveDialog(saveOptions)

      if (result.canceled || !result.filePath) {
        return null
      }

      const normalizedPath = path.normalize(this.sanitizePath(result.filePath))
      await fs.writeFile(normalizedPath, Buffer.from(new Uint8Array(options.data)))
      return { path: normalizedPath }
    }

    /** Choose one destination and save all numbered share-image parts in a new folder. */
    async saveSplitShareImage(
      _context: IpcContext,
      options: { payload: ShareCardPayload; defaultFileName: string; imageCount?: number }
    ): Promise<{ path: string; count: number } | null> {
      const directory = await this.selectDirectory(_context)
      if (!directory) {
        return null
      }
      const images = await captureShareCardPages(options.payload, options.imageCount)
      return await saveSplitShareImageFiles(directory, {
        images,
        defaultFileName: options.defaultFileName
      })
    }

    /**
     * Write a temp PNG and open the macOS share sheet.
     *
     * @param _context IPC call context.
     * @param options File bytes and the suggested share name.
     */
    async shareFile(
      _context: IpcContext,
      options: { data: ArrayBuffer; fileName: string }
    ): Promise<boolean> {
      if (process.platform !== 'darwin') {
        return false
      }

      const fileName = path
        .basename(options.fileName || 'VidBeep.png')
        .replace(/[<>:"/\\|?*]+/g, '_')
      const tempPath = path.join(
        os.tmpdir(),
        `vidbee-share-${process.pid}-${hosts.clock.now()}-${fileName}`
      )

      try {
        await fs.writeFile(tempPath, Buffer.from(new Uint8Array(options.data)))
        const window = BrowserWindow.getFocusedWindow()
        return await new Promise<boolean>((resolve) => {
          try {
            const shareMenu = new ShareMenu({ filePaths: [tempPath] })
            shareMenu.popup({
              ...(window ? { window } : {}),
              callback: () => resolve(true)
            })
          } catch (error) {
            scopedLoggers.system.error('Failed to open share sheet:', error)
            resolve(false)
          }
        })
      } catch (error) {
        scopedLoggers.system.error('Failed to prepare share file:', error)
        return false
      }
    }

    /**
     * Validate that the user-picked cookies file is a Netscape-format text file.
     *
     * GitHub issue #348: users picked Chrome's binary `Cookies` SQLite database
     * instead of an exported `cookies.txt`, which only surfaced as an opaque
     * `'utf-8' codec can't decode byte` error during a download. We sniff the
     * first chunk of the file so we can refuse the wrong format up front.
     */
    async validateCookiesFile(
      _context: IpcContext,
      filePath: string
    ): Promise<{ valid: boolean; reason?: 'not-found' | 'sqlite' | 'binary' | 'not-netscape' }> {
      if (!filePath) {
        return cookieValidationFailure('not-found')
      }

      const sanitizedPath = this.sanitizePath(filePath)
      const normalizedPath = path.normalize(sanitizedPath)

      let handle: FileSystem.FileHandle | null = null
      try {
        handle = await fs.open(normalizedPath, 'r')
        const buffer = Buffer.alloc(1024)
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
        const sample = buffer.subarray(0, bytesRead)

        return validateCookieSample(sample)
      } catch (error) {
        const code = fileErrorCode(error)
        if (code === 'ENOENT') {
          return cookieValidationFailure('not-found')
        }
        scopedLoggers.system.error('Failed to validate cookies file:', error)
        return cookieValidationFailure('binary')
      } finally {
        await handle?.close().catch(() => {})
      }
    }

    getDefaultDownloadPath(_context: IpcContext): string {
      if (hosts.isPortableMode) {
        return getPortableDownloadsPath()
      }

      const fallbackPath = path.join(os.homedir(), 'Downloads')

      if (process.platform === 'linux' || process.platform === 'freebsd') {
        try {
          const xdgPath = execSync('xdg-user-dir DOWNLOAD', { encoding: 'utf8' }).trim()
          if (xdgPath) {
            return xdgPath
          }
        } catch (error) {
          scopedLoggers.system.warn(
            'Unable to resolve XDG download directory, falling back to default:',
            error
          )
        }
      }

      return fallbackPath
    }

    async openFileLocation(_context: IpcContext, filePath: string): Promise<boolean> {
      try {
        if (!filePath) {
          return false
        }

        const sanitizedPath = this.sanitizePath(filePath)
        const normalizedPath = path.normalize(sanitizedPath)
        const stats = await fs.stat(normalizedPath).catch(() => null)

        if (stats?.isFile()) {
          shell.showItemInFolder(normalizedPath)
          return true
        }

        if (stats?.isDirectory()) {
          const result = await shell.openPath(normalizedPath)
          if (result) {
            scopedLoggers.system.error('Failed to open directory:', result)
            return false
          }
          return true
        }

        // If the exact path doesn't exist, try to open the parent directory
        const parentDirectory = path.dirname(normalizedPath)
        const parentStats = await fs.stat(parentDirectory).catch(() => null)

        if (parentStats?.isDirectory()) {
          const result = await shell.openPath(parentDirectory)
          if (result) {
            scopedLoggers.system.error('Failed to open parent directory:', result)
            return false
          }
          return true
        }

        scopedLoggers.system.error('File or directory does not exist:', normalizedPath)
        return false
      } catch (error) {
        scopedLoggers.system.error('Failed to open file location:', error)
        return false
      }
    }

    async openFile(_context: IpcContext, filePath: string): Promise<boolean> {
      try {
        if (!filePath) {
          return false
        }

        const sanitizedPath = this.sanitizePath(filePath)
        const normalizedPath = path.normalize(sanitizedPath)
        const stats = await fs.stat(normalizedPath).catch(() => null)

        if (!(stats && (stats.isFile() || stats.isDirectory()))) {
          scopedLoggers.system.error('File does not exist:', normalizedPath)
          return false
        }

        const result = await shell.openPath(normalizedPath)
        if (result) {
          scopedLoggers.system.error('Failed to open file:', result)
          return false
        }

        return true
      } catch (error) {
        scopedLoggers.system.error('Failed to open file:', error)
        return false
      }
    }

    async copyFileToClipboard(_context: IpcContext, filePath: string): Promise<boolean> {
      try {
        if (!filePath) {
          return false
        }

        const sanitizedPath = this.sanitizePath(filePath)
        const normalizedPath = path.normalize(sanitizedPath)
        const stats = await fs.stat(normalizedPath)
        if (!stats.isFile()) {
          return false
        }

        const resolvedPath = path.resolve(normalizedPath)

        await this.copyFileToClipboardByPlatform(resolvedPath)

        return true
      } catch (error) {
        scopedLoggers.system.error('Failed to copy file to clipboard:', error)
        return false
      }
    }

    sanitizePath(target: string): string {
      return sanitizePath(target)
    }

    private async copyFileToClipboardByPlatform(resolvedPath: string): Promise<void> {
      switch (process.platform) {
        case 'win32':
          await this.copyFileToClipboardWindows(resolvedPath)
          return
        case 'darwin':
          await this.copyFileToClipboardMac(resolvedPath)
          return
        default:
          await this.copyFileToClipboardLinux(resolvedPath)
      }
    }

    async openExternal(_context: IpcContext, url: string): Promise<boolean> {
      // The renderer is not trusted to have checked: only web URLs go to the OS.
      if (!isBrowserOpenableUrl(url)) {
        scopedLoggers.system.warn('Refused to open a non-web URL externally')
        return false
      }
      try {
        await shell.openExternal(url)
        return true
      } catch (error) {
        scopedLoggers.system.error('Failed to open external URL:', error)
        return false
      }
    }

    /**
     * Open macOS System Settings to Privacy → Files & Folders.
     */
    async openMacFilesAndFoldersSettings(_context: IpcContext): Promise<boolean> {
      if (process.platform !== 'darwin') {
        return false
      }
      const urls = macFilesSettingsUrls()
      for (const url of urls) {
        try {
          await shell.openExternal(url)
          return true
        } catch {}
      }
      scopedLoggers.system.error('Failed to open Files & Folders settings')
      return false
    }

    /**
     * Show a system notification for a completed download and open the result on click for issue #118.
     */
    showDownloadCompletedNotification(
      _context: IpcContext,
      title: string,
      body: string,
      filePaths: string[],
      downloadPath: string
    ): boolean {
      if (!Notification.isSupported()) {
        return false
      }

      const notification = new Notification({
        title,
        body,
        silent: false
      })

      notification.on('click', () => {
        void this.openNotificationTarget(filePaths, downloadPath)
      })

      notification.show()
      return true
    }

    /**
     * Open the saved file when it exists, otherwise open the download directory.
     */
    private async openNotificationTarget(filePaths: string[], downloadPath: string): Promise<void> {
      for (const filePath of filePaths) {
        const sanitizedPath = this.sanitizePath(filePath)
        const normalizedPath = path.normalize(sanitizedPath)
        const stats = await fs.stat(normalizedPath).catch(() => null)

        if (!stats?.isFile()) {
          continue
        }

        const result = await shell.openPath(normalizedPath)
        if (!result) {
          return
        }

        scopedLoggers.system.error('Failed to open notification file target:', result)
      }

      if (!downloadPath) {
        return
      }

      const normalizedDownloadPath = path.normalize(this.sanitizePath(downloadPath))
      const result = await shell.openPath(normalizedDownloadPath)
      if (result) {
        scopedLoggers.system.error('Failed to open notification download path:', result)
      }
    }

    private async copyFileToClipboardWindows(resolvedPath: string): Promise<void> {
      const escaped = resolvedPath.replace(/'/g, "''")
      try {
        await execFileAsync('powershell.exe', windowsClipboardCommand(escaped))
        return
      } catch (error) {
        scopedLoggers.system.error(clipboardCopyFailure('win32'), error)
      }

      const winPath = resolvedPath.replace(/\//g, '\\')
      const fileList = `${winPath}\u0000\u0000`
      const encodedList = Buffer.from(utf16le(fileList))

      const dropFilesStructSize = 20
      const buffer = Buffer.alloc(dropFilesStructSize + encodedList.length)
      buffer.writeUInt32LE(dropFilesStructSize, 0)
      buffer.writeInt32LE(0, 4)
      buffer.writeInt32LE(0, 8)
      buffer.writeUInt32LE(0, 12)
      buffer.writeUInt32LE(1, 16)
      encodedList.copy(buffer, dropFilesStructSize)

      clipboard.writeBuffer('CF_HDROP', buffer)
      clipboard.writeBuffer('Preferred DropEffect', Buffer.from([1, 0, 0, 0]))
      clipboard.writeBuffer(
        'FileNameW',
        Buffer.from(utf16le(`${path.basename(resolvedPath)}\u0000`))
      )
      clipboard.writeBuffer('FileName', Buffer.from(ascii(`${path.basename(resolvedPath)}\u0000`)))
    }

    private async copyFileToClipboardMac(resolvedPath: string): Promise<void> {
      const escaped = resolvedPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      try {
        await execFileAsync('osascript', ['-e', `set the clipboard to (POSIX file "${escaped}")`])
        return
      } catch (error) {
        scopedLoggers.system.error(clipboardCopyFailure('darwin'), error)
      }

      const plist = Buffer.from(utf8(clipboardPlist(this.escapeForPlist(resolvedPath))))
      clipboard.writeBuffer('NSFilenamesPboardType', plist)

      const fileUrl = pathToFileURL(resolvedPath).toString()
      clipboard.writeBuffer('public.file-url', Buffer.from(utf8(`${fileUrl}\n`)))
    }

    private async copyFileToClipboardLinux(resolvedPath: string): Promise<void> {
      const fileUrl = pathToFileURL(resolvedPath).toString()
      const content = `copy\n${fileUrl}`
      clipboard.writeBuffer('x-special/gnome-copied-files', Buffer.from(utf8(content)))
      clipboard.writeBuffer('text/uri-list', Buffer.from(utf8(`${fileUrl}\n`)))
    }

    escapeForPlist(value: string): string {
      return escapePlist(value)
    }

    async fileExists(_context: IpcContext, filePath: string): Promise<boolean> {
      try {
        if (!filePath) {
          return false
        }

        const sanitizedPath = this.sanitizePath(filePath)
        const normalizedPath = path.normalize(sanitizedPath)

        const stats = await fs.stat(normalizedPath).catch(() => null)

        return stats?.isFile() ?? false
      } catch (error) {
        scopedLoggers.system.error('Failed to check file existence:', error)
        return false
      }
    }

    /** Delete a resolved path; optionally treat an already removed file as successful cleanup. */
    async deleteFile(
      _context: IpcContext,
      filePath: string,
      allowMissing = false
    ): Promise<boolean> {
      try {
        if (!filePath) {
          return false
        }

        const sanitizedPath = this.sanitizePath(filePath)
        const normalizedPath = path.normalize(sanitizedPath)

        const stats = await fs.stat(normalizedPath).catch((error) => {
          const code = fileErrorCode(error)
          if (code === 'ENOENT') {
            return null
          }
          throw error
        })

        if (!stats) {
          return allowMissing
        }

        if (stats.isFile()) {
          await fs.unlink(normalizedPath).catch((error) => {
            const code = fileErrorCode(error)
            if (code !== 'ENOENT') {
              throw error
            }
          })
          return true
        }

        if (stats.isDirectory()) {
          const entries = await fs.readdir(normalizedPath)
          if (entries.length === 0) {
            await fs.rmdir(normalizedPath).catch((error) => {
              const code = fileErrorCode(error)
              if (code !== 'ENOENT') {
                throw error
              }
            })
            return true
          }
        }

        return false
      } catch (error) {
        scopedLoggers.system.error('Failed to delete file:', error)
        return false
      }
    }
  }
  return new FilesEntry()
}
