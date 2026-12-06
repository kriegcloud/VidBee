import { execFile, execSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import { BrowserWindow, clipboard, dialog, Notification, ShareMenu, shell } from 'electron'
import { type IpcContext, IpcService } from 'electron-ipc-decorator'
import type { ShareCardPayload } from '../../../compatibility/shared/types/share-card'
import {
  ascii,
  clipboardCopyFailure,
  clipboardPlatform,
  clipboardPlist,
  cookieSampleLimit,
  cookieValidationFailure,
  deletionMissingResult,
  directoryDialogProperties,
  escapeAppleScriptPath,
  escapePowerShellPath,
  fileDialogProperties,
  fileErrorCode,
  fileExtension,
  fileSaveFilters,
  firstSelectedPath,
  gnomeClipboard,
  hasValue,
  isDarwin,
  isEmptySelection,
  isMarkdown,
  isMissingCode,
  macClipboardCommand,
  macFilesSettingsUrls,
  mediaDialogOptions,
  namedOr,
  openDialogOptions,
  pathValue,
  saveDialogOptions,
  saveWasCanceled,
  selectedPaths,
  shareBasename,
  shareMenuOptions,
  sharePartsOptions,
  sharePopupOptions,
  shareTempName,
  terminatedName,
  textSaveFilters,
  uriList,
  utf8,
  utf16le,
  validateCookieSample,
  windowsClipboardCommand,
  windowsDropLayout,
  windowsFileList,
  withSuffix
} from '../../lib/FilesPolicy.model'
import { mediaFileDialogFilters } from '../../lib/LocalMediaDialog.model'
import { mediaActivation } from '../../lib/legacy/MediaActivationRegistry'
import { markdownWithEmbeddedImages, writeMarkdownPdf } from '../../lib/markdown-export'
import {
  type ExportVideoSource,
  withVidBeeExportAttribution,
  withVideoSourceLink
} from '../../lib/markdown-pdf'
import { captureShareCardPages } from '../../lib/share-capture-window'
import { saveSplitShareImageFiles } from '../../lib/share-image-split'
import { getPortableDownloadsPath, isPortableMode } from '../../portable'
import { scopedLoggers } from '../../utils/logger'
import { bindFiles, IpcMethod } from '../legacy/Files.entry'

const execFileAsync = promisify(execFile)

class FileSystemService extends IpcService {
  static readonly groupName = 'fs'
  /**
   * Read file paths currently on the system clipboard (Finder / Explorer copy).
   */
  @IpcMethod()
  readClipboardFilePaths(_context: IpcContext): string[] {
    if (mediaActivation !== undefined) {
      return mediaActivation.files.readClipboardFilePaths.call(this, _context)
    }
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

  @IpcMethod()
  async selectDirectory(_context: IpcContext): Promise<string | null> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()

      const selectedResult = await selectedFrame.dialog.showOpenDialog(
        openDialogOptions(directoryDialogProperties())
      )

      return firstSelectedPath(selectedResult)
    }
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory']
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    return result.filePaths[0]
  }

  @IpcMethod()
  async selectFile(_context: IpcContext): Promise<string | null> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()

      const selectedResult = await selectedFrame.dialog.showOpenDialog(
        openDialogOptions(fileDialogProperties())
      )

      return firstSelectedPath(selectedResult)
    }
    const result = await dialog.showOpenDialog({
      properties: ['openFile']
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    return result.filePaths[0]
  }

  /**
   * Open a multi-select dialog filtered to local audio and video files.
   */
  @IpcMethod()
  async selectMediaFiles(_context: IpcContext): Promise<string[]> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()

      const selectedOptions = mediaDialogOptions()
      const selectedWindow = selectedFrame.BrowserWindow.getFocusedWindow()
      const selectedResult = hasValue(selectedWindow)
        ? await selectedFrame.dialog.showOpenDialog(selectedWindow, selectedOptions)
        : await selectedFrame.dialog.showOpenDialog(selectedOptions)

      return selectedPaths(selectedResult)
    }
    const options = {
      filters: [...mediaFileDialogFilters()],
      properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>
    }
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
  @IpcMethod()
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
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selected_context = _context
      const selectedOptions = options

      const selectedFileName = selectedFrame.path.basename(
        namedOr(selectedOptions.defaultFileName, 'transcript.txt')
      )
      const selectedDefaultPath = selectedFrame.path.join(
        this.getDefaultDownloadPath(selected_context),
        selectedFileName
      )
      const selectedExtension = fileExtension(selectedFrame.path.extname(selectedFileName))
      const selectedSaveOptions = saveDialogOptions(
        selectedDefaultPath,
        textSaveFilters(selectedExtension)
      )
      const selectedWindow = selectedFrame.BrowserWindow.getFocusedWindow()
      const selectedResult = hasValue(selectedWindow)
        ? await selectedFrame.dialog.showSaveDialog(selectedWindow, selectedSaveOptions)
        : await selectedFrame.dialog.showSaveDialog(selectedSaveOptions)

      if (saveWasCanceled(selectedResult)) {
        return null
      }

      const selectedNormalizedPath = selectedFrame.path.normalize(
        this.sanitizePath(selectedResult.filePath)
      )
      const selectedBareMarkdownWithEmbeddedImages = selectedFrame.markdownWithEmbeddedImages
      let selectedContent = await selectedBareMarkdownWithEmbeddedImages(
        selectedOptions.content,
        selectedOptions.threadId
      )
      if (hasValue(selectedOptions.threadId)) {
        const selectedBareWithVidBeeExportAttribution = selectedFrame.withVidBeeExportAttribution
        selectedContent = selectedBareWithVidBeeExportAttribution(
          selectedContent,
          selectedOptions.thinkingLabel
        )
      }
      if (isMarkdown(selectedExtension)) {
        const selectedBareWithVideoSourceLink = selectedFrame.withVideoSourceLink
        selectedContent = selectedBareWithVideoSourceLink(selectedContent, selectedOptions.source)
      }
      await selectedFrame.fs.writeFile(selectedNormalizedPath, selectedContent, 'utf8')
      return pathValue(selectedNormalizedPath)
    }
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
  @IpcMethod()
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
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selected_context = _context
      const selectedOptions = options

      const selectedSaveOptions = mediaActivation.files.saveMarkdownPdf.call(
        this,
        selected_context,
        selectedOptions
      )
      const selectedWindow = selectedFrame.BrowserWindow.getFocusedWindow()
      const selectedResult = hasValue(selectedWindow)
        ? await selectedFrame.dialog.showSaveDialog(selectedWindow, selectedSaveOptions)
        : await selectedFrame.dialog.showSaveDialog(selectedSaveOptions)

      if (saveWasCanceled(selectedResult)) {
        return null
      }

      const selectedNormalizedPath = selectedFrame.path.normalize(
        this.sanitizePath(selectedResult.filePath)
      )
      const selectedBareWriteMarkdownPdf = selectedFrame.writeMarkdownPdf
      await selectedBareWriteMarkdownPdf(selectedNormalizedPath, selectedOptions)
      return pathValue(selectedNormalizedPath)
    }
    let fileName = path.basename(options.defaultFileName || 'VidBeep.pdf')
    if (!fileName.toLowerCase().endsWith('.pdf')) {
      fileName = `${fileName}.pdf`
    }
    const defaultPath = path.join(this.getDefaultDownloadPath(_context), fileName)
    const saveOptions = {
      defaultPath,
      filters: [{ extensions: ['pdf'], name: 'PDF' }]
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
  @IpcMethod()
  async saveBinaryFile(
    _context: IpcContext,
    options: { data: ArrayBuffer; defaultFileName: string }
  ): Promise<{ path: string } | null> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selected_context = _context
      const selectedOptions = options

      const selectedFileName = withSuffix(
        selectedFrame.path.basename(namedOr(selectedOptions.defaultFileName, 'VidBeep.png')),
        '.png'
      )
      const selectedDefaultPath = selectedFrame.path.join(
        this.getDefaultDownloadPath(selected_context),
        selectedFileName
      )
      const selectedSaveOptions = saveDialogOptions(selectedDefaultPath, fileSaveFilters('png'))
      const selectedWindow = selectedFrame.BrowserWindow.getFocusedWindow()
      const selectedResult = hasValue(selectedWindow)
        ? await selectedFrame.dialog.showSaveDialog(selectedWindow, selectedSaveOptions)
        : await selectedFrame.dialog.showSaveDialog(selectedSaveOptions)

      if (saveWasCanceled(selectedResult)) {
        return null
      }

      const selectedNormalizedPath = selectedFrame.path.normalize(
        this.sanitizePath(selectedResult.filePath)
      )
      await selectedFrame.fs.writeFile(
        selectedNormalizedPath,
        Buffer.from(new Uint8Array(selectedOptions.data))
      )
      return pathValue(selectedNormalizedPath)
    }
    let fileName = path.basename(options.defaultFileName || 'VidBeep.png')
    if (!fileName.toLowerCase().endsWith('.png')) {
      fileName = `${fileName}.png`
    }
    const defaultPath = path.join(this.getDefaultDownloadPath(_context), fileName)
    const saveOptions = {
      defaultPath,
      filters: [{ extensions: ['png'], name: 'PNG' }]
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

  /**
   * Write an edited image beside its source file under a new name.
   *
   * @param _context IPC call context.
   * @param options Image bytes, the source file path and the output format.
   */
  @IpcMethod()
  async saveImageCopy(
    _context: IpcContext,
    options: { data: ArrayBuffer; sourcePath: string; extension: 'jpg' | 'png' }
  ): Promise<{ path: string } | null> {
    if (!options.sourcePath || (options.extension !== 'jpg' && options.extension !== 'png')) {
      return null
    }
    const sourcePath = path.normalize(this.sanitizePath(options.sourcePath))
    const isFile = await fs.stat(sourcePath).then(
      (stats) => stats.isFile(),
      () => false
    )
    if (!isFile) {
      return null
    }
    const stem = path.basename(sourcePath, path.extname(sourcePath))
    // Exclusive creation never replaces a file; a taken name moves on to the next number.
    for (let copy = 1; copy <= 999; copy += 1) {
      const suffix = copy === 1 ? '' : `-${copy}`
      const target = path.join(
        path.dirname(sourcePath),
        `${stem}-edited${suffix}.${options.extension}`
      )
      try {
        await fs.writeFile(target, Buffer.from(new Uint8Array(options.data)), { flag: 'wx' })
        return { path: target }
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
          throw error
        }
      }
    }
    return null
  }

  /** Choose one destination and save all numbered share-image parts in a new folder. */
  @IpcMethod()
  async saveSplitShareImage(
    _context: IpcContext,
    options: { payload: ShareCardPayload; defaultFileName: string; imageCount?: number }
  ): Promise<{ path: string; count: number } | null> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selected_context = _context
      const selectedOptions = options

      const selectedDirectory = await this.selectDirectory(selected_context)
      if (!hasValue(selectedDirectory)) {
        return null
      }
      const selectedBareCaptureShareCardPages = selectedFrame.captureShareCardPages
      const selectedImages = await selectedBareCaptureShareCardPages(
        selectedOptions.payload,
        selectedOptions.imageCount
      )
      const selectedBareSaveSplitShareImageFiles = selectedFrame.saveSplitShareImageFiles
      return await selectedBareSaveSplitShareImageFiles(
        selectedDirectory,
        sharePartsOptions(selectedImages, selectedOptions.defaultFileName)
      )
    }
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
  @IpcMethod()
  async shareFile(
    _context: IpcContext,
    options: { data: ArrayBuffer; fileName: string }
  ): Promise<boolean> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedOptions = options

      if (!isDarwin(selectedFrame.process.platform)) {
        return false
      }

      const selectedFileName = shareBasename(
        selectedFrame.path.basename(namedOr(selectedOptions.fileName, 'VidBeep.png'))
      )
      const selectedTempPath = selectedFrame.path.join(
        selectedFrame.os.tmpdir(),
        shareTempName(selectedFrame.process.pid, selectedFrame.clock.now(), selectedFileName)
      )

      try {
        await selectedFrame.fs.writeFile(
          selectedTempPath,
          Buffer.from(new Uint8Array(selectedOptions.data))
        )
        const selectedWindow = selectedFrame.BrowserWindow.getFocusedWindow()
        return await new Promise<boolean>((selectedResolve) => {
          try {
            const selectedShareMenu = new selectedFrame.ShareMenu(
              shareMenuOptions(selectedTempPath)
            )
            selectedShareMenu.popup(sharePopupOptions(selectedWindow, () => selectedResolve(true)))
          } catch (selectedError) {
            selectedFrame.scopedLoggers.system.error('Failed to open share sheet:', selectedError)
            selectedResolve(false)
          }
        })
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error('Failed to prepare share file:', selectedError)
        return false
      }
    }
    if (process.platform !== 'darwin') {
      return false
    }

    const fileName = path.basename(options.fileName || 'VidBeep.png').replace(/[<>:"/\\|?*]+/g, '_')
    const tempPath = path.join(os.tmpdir(), `vidbee-share-${process.pid}-${Date.now()}-${fileName}`)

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
  @IpcMethod()
  async validateCookiesFile(
    _context: IpcContext,
    filePath: string
  ): Promise<{ valid: boolean; reason?: 'not-found' | 'sqlite' | 'binary' | 'not-netscape' }> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedFilePath = filePath

      if (!hasValue(selectedFilePath)) {
        return cookieValidationFailure('not-found')
      }

      const selectedSanitizedPath = this.sanitizePath(selectedFilePath)
      const selectedNormalizedPath = selectedFrame.path.normalize(selectedSanitizedPath)

      let selectedHandle: fs.FileHandle | null = null
      try {
        selectedHandle = await selectedFrame.fs.open(selectedNormalizedPath, 'r')
        const selectedBuffer = Buffer.alloc(cookieSampleLimit())
        const { bytesRead } = await selectedHandle.read(selectedBuffer, 0, selectedBuffer.length, 0)
        const selectedSample = selectedBuffer.subarray(0, bytesRead)

        return validateCookieSample(selectedSample)
      } catch (selectedError) {
        const selectedCode = fileErrorCode(selectedError)
        if (isMissingCode(selectedCode)) {
          return cookieValidationFailure('not-found')
        }
        selectedFrame.scopedLoggers.system.error('Failed to validate cookies file:', selectedError)
        return cookieValidationFailure('binary')
      } finally {
        await selectedHandle?.close().catch(() => {})
      }
    }
    if (!filePath) {
      return { valid: false, reason: 'not-found' }
    }

    const sanitizedPath = this.sanitizePath(filePath)
    const normalizedPath = path.normalize(sanitizedPath)

    let handle: fs.FileHandle | null = null
    try {
      handle = await fs.open(normalizedPath, 'r')
      const buffer = Buffer.alloc(1024)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      const sample = buffer.subarray(0, bytesRead)

      if (sample.length >= 16 && sample.subarray(0, 15).toString('ascii') === 'SQLite format 3') {
        return { valid: false, reason: 'sqlite' }
      }

      if (sample.includes(0)) {
        return { valid: false, reason: 'binary' }
      }

      const text = sample.toString('utf8')
      const looksNetscape =
        text.includes('# Netscape HTTP Cookie File') ||
        text.includes('# HTTP Cookie File') ||
        /^[#\s]/.test(text) ||
        /\t(TRUE|FALSE)\t/i.test(text)
      if (!looksNetscape) {
        return { valid: false, reason: 'not-netscape' }
      }

      return { valid: true }
    } catch (error) {
      const err = error as NodeJS.ErrnoException
      if (err?.code === 'ENOENT') {
        return { valid: false, reason: 'not-found' }
      }
      scopedLoggers.system.error('Failed to validate cookies file:', error)
      return { valid: false, reason: 'binary' }
    } finally {
      await handle?.close().catch(() => {})
    }
  }

  @IpcMethod()
  getDefaultDownloadPath(_context: IpcContext): string {
    if (mediaActivation !== undefined) {
      return mediaActivation.files.getDefaultDownloadPath.call(this, _context)
    }
    if (isPortableMode) {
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

  @IpcMethod()
  async openFileLocation(_context: IpcContext, filePath: string): Promise<boolean> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedFilePath = filePath

      try {
        if (!hasValue(selectedFilePath)) {
          return false
        }

        const selectedSanitizedPath = this.sanitizePath(selectedFilePath)
        const selectedNormalizedPath = selectedFrame.path.normalize(selectedSanitizedPath)
        const selectedStats = await selectedFrame.fs.stat(selectedNormalizedPath).catch(() => null)

        if (selectedStats?.isFile()) {
          selectedFrame.shell.showItemInFolder(selectedNormalizedPath)
          return true
        }

        if (selectedStats?.isDirectory()) {
          const selectedResult = await selectedFrame.shell.openPath(selectedNormalizedPath)
          if (hasValue(selectedResult)) {
            selectedFrame.scopedLoggers.system.error('Failed to open directory:', selectedResult)
            return false
          }
          return true
        }

        const selectedParentDirectory = selectedFrame.path.dirname(selectedNormalizedPath)
        const selectedParentStats = await selectedFrame.fs
          .stat(selectedParentDirectory)
          .catch(() => null)

        if (selectedParentStats?.isDirectory()) {
          const selectedResult = await selectedFrame.shell.openPath(selectedParentDirectory)
          if (hasValue(selectedResult)) {
            selectedFrame.scopedLoggers.system.error(
              'Failed to open parent directory:',
              selectedResult
            )
            return false
          }
          return true
        }

        selectedFrame.scopedLoggers.system.error(
          'File or directory does not exist:',
          selectedNormalizedPath
        )
        return false
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error('Failed to open file location:', selectedError)
        return false
      }
    }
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

  @IpcMethod()
  async openFile(_context: IpcContext, filePath: string): Promise<boolean> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedFilePath = filePath

      try {
        if (!hasValue(selectedFilePath)) {
          return false
        }

        const selectedSanitizedPath = this.sanitizePath(selectedFilePath)
        const selectedNormalizedPath = selectedFrame.path.normalize(selectedSanitizedPath)
        const selectedStats = await selectedFrame.fs.stat(selectedNormalizedPath).catch(() => null)

        if (!(selectedStats && (selectedStats.isFile() || selectedStats.isDirectory()))) {
          selectedFrame.scopedLoggers.system.error('File does not exist:', selectedNormalizedPath)
          return false
        }

        const selectedResult = await selectedFrame.shell.openPath(selectedNormalizedPath)
        if (hasValue(selectedResult)) {
          selectedFrame.scopedLoggers.system.error('Failed to open file:', selectedResult)
          return false
        }

        return true
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error('Failed to open file:', selectedError)
        return false
      }
    }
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

  @IpcMethod()
  async copyFileToClipboard(_context: IpcContext, filePath: string): Promise<boolean> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedFilePath = filePath

      try {
        if (!hasValue(selectedFilePath)) {
          return false
        }

        const selectedSanitizedPath = this.sanitizePath(selectedFilePath)
        const selectedNormalizedPath = selectedFrame.path.normalize(selectedSanitizedPath)
        const selectedStats = await selectedFrame.fs.stat(selectedNormalizedPath)
        if (!selectedStats.isFile()) {
          return false
        }

        const selectedResolvedPath = selectedFrame.path.resolve(selectedNormalizedPath)

        await this.copyFileToClipboardByPlatform(selectedResolvedPath)

        return true
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error('Failed to copy file to clipboard:', selectedError)
        return false
      }
    }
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

  private sanitizePath(target: string): string {
    if (mediaActivation !== undefined) {
      return mediaActivation.files.sanitizePath.call(this, target)
    }
    return target.trim().replace(/^['"]|['"]$/g, '')
  }

  private async copyFileToClipboardByPlatform(resolvedPath: string): Promise<void> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedResolvedPath = resolvedPath

      const selectedPlatform = clipboardPlatform(selectedFrame.process.platform)
      if (selectedPlatform === 'win32') {
        await this.copyFileToClipboardWindows(selectedResolvedPath)
        return
      }
      if (selectedPlatform === 'darwin') {
        await this.copyFileToClipboardMac(selectedResolvedPath)
        return
      }
      await this.copyFileToClipboardLinux(selectedResolvedPath)

      return
    }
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

  @IpcMethod()
  async openExternal(_context: IpcContext, url: string): Promise<boolean> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedUrl = url

      const selectedBareIsBrowserOpenableUrl = selectedFrame.isBrowserOpenableUrl

      if (!selectedBareIsBrowserOpenableUrl(selectedUrl)) {
        selectedFrame.scopedLoggers.system.warn('Refused to open a non-web URL externally')
        return false
      }
      try {
        await selectedFrame.shell.openExternal(selectedUrl)
        return true
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error('Failed to open external URL:', selectedError)
        return false
      }
    }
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
  @IpcMethod()
  async openMacFilesAndFoldersSettings(_context: IpcContext): Promise<boolean> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()

      if (!isDarwin(selectedFrame.process.platform)) {
        return false
      }
      const selectedUrls = macFilesSettingsUrls()
      for (const selectedUrl of selectedUrls) {
        try {
          await selectedFrame.shell.openExternal(selectedUrl)
          return true
        } catch {}
      }
      selectedFrame.scopedLoggers.system.error('Failed to open Files & Folders settings')
      return false
    }
    if (process.platform !== 'darwin') {
      return false
    }
    const urls = [
      'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
      'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FilesAndFolders'
    ]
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
  @IpcMethod()
  showDownloadCompletedNotification(
    _context: IpcContext,
    title: string,
    body: string,
    filePaths: string[],
    downloadPath: string
  ): boolean {
    if (mediaActivation !== undefined) {
      return mediaActivation.files.showDownloadCompletedNotification.call(
        this,
        _context,
        title,
        body,
        filePaths,
        downloadPath
      )
    }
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
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedFilePaths = filePaths
      const selectedDownloadPath = downloadPath

      for (const selectedFilePath of selectedFilePaths) {
        const selectedSanitizedPath = this.sanitizePath(selectedFilePath)
        const selectedNormalizedPath = selectedFrame.path.normalize(selectedSanitizedPath)
        const selectedStats = await selectedFrame.fs.stat(selectedNormalizedPath).catch(() => null)

        if (!selectedStats?.isFile()) {
          continue
        }

        const selectedResult = await selectedFrame.shell.openPath(selectedNormalizedPath)
        if (!hasValue(selectedResult)) {
          return
        }

        selectedFrame.scopedLoggers.system.error(
          'Failed to open notification file target:',
          selectedResult
        )
      }

      if (!hasValue(selectedDownloadPath)) {
        return
      }

      const selectedNormalizedDownloadPath = selectedFrame.path.normalize(
        this.sanitizePath(selectedDownloadPath)
      )
      const selectedResult = await selectedFrame.shell.openPath(selectedNormalizedDownloadPath)
      if (hasValue(selectedResult)) {
        selectedFrame.scopedLoggers.system.error(
          'Failed to open notification download path:',
          selectedResult
        )
      }

      return
    }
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
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedResolvedPath = resolvedPath

      const selectedEscaped = escapePowerShellPath(selectedResolvedPath)
      try {
        const selectedBareExecFileAsync = selectedFrame.execFileAsync
        await selectedBareExecFileAsync('powershell.exe', windowsClipboardCommand(selectedEscaped))
        return
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error(clipboardCopyFailure('win32'), selectedError)
      }

      const selectedFileList = windowsFileList(selectedResolvedPath)
      const selectedEncodedList = Buffer.from(utf16le(selectedFileList))

      const selectedLayout = windowsDropLayout(selectedEncodedList.length)
      const selectedDropFilesStructSize = selectedLayout.headerSize
      const selectedBuffer = Buffer.alloc(selectedLayout.byteLength)
      selectedBuffer.writeUInt32LE(selectedDropFilesStructSize, 0)
      selectedBuffer.writeInt32LE(0, 4)
      selectedBuffer.writeInt32LE(0, 8)
      selectedBuffer.writeUInt32LE(0, 12)
      selectedBuffer.writeUInt32LE(1, 16)
      selectedEncodedList.copy(selectedBuffer, selectedDropFilesStructSize)

      selectedFrame.clipboard.writeBuffer('CF_HDROP', selectedBuffer)
      selectedFrame.clipboard.writeBuffer(
        'Preferred DropEffect',
        Buffer.from(selectedLayout.dropEffect)
      )
      selectedFrame.clipboard.writeBuffer(
        'FileNameW',
        Buffer.from(utf16le(terminatedName(selectedFrame.path.basename(selectedResolvedPath))))
      )
      selectedFrame.clipboard.writeBuffer(
        'FileName',
        Buffer.from(ascii(terminatedName(selectedFrame.path.basename(selectedResolvedPath))))
      )

      return
    }
    const escaped = resolvedPath.replace(/'/g, "''")
    try {
      await execFileAsync('powershell.exe', [
        '-NoLogo',
        '-NoProfile',
        '-Command',
        `Set-Clipboard -Path '${escaped}'`
      ])
      return
    } catch (error) {
      scopedLoggers.system.error(
        'PowerShell clipboard copy failed, falling back to manual buffer:',
        error
      )
    }

    const winPath = resolvedPath.replace(/\//g, '\\')
    const fileList = `${winPath}\u0000\u0000`
    const encodedList = Buffer.from(fileList, 'ucs2')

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
    clipboard.writeBuffer('FileNameW', Buffer.from(`${path.basename(resolvedPath)}\u0000`, 'ucs2'))
    clipboard.writeBuffer('FileName', Buffer.from(`${path.basename(resolvedPath)}\u0000`, 'ascii'))
  }

  private async copyFileToClipboardMac(resolvedPath: string): Promise<void> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedResolvedPath = resolvedPath

      const selectedEscaped = escapeAppleScriptPath(selectedResolvedPath)
      try {
        const selectedBareExecFileAsync = selectedFrame.execFileAsync
        await selectedBareExecFileAsync('osascript', macClipboardCommand(selectedEscaped))
        return
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error(clipboardCopyFailure('darwin'), selectedError)
      }

      const selectedPlist = Buffer.from(
        utf8(clipboardPlist(this.escapeForPlist(selectedResolvedPath)))
      )
      selectedFrame.clipboard.writeBuffer('NSFilenamesPboardType', selectedPlist)

      const selectedBarePathToFileURL = selectedFrame.pathToFileURL

      const selectedFileUrl = selectedBarePathToFileURL(selectedResolvedPath).toString()
      selectedFrame.clipboard.writeBuffer(
        'public.file-url',
        Buffer.from(utf8(uriList(selectedFileUrl)))
      )

      return
    }
    const escaped = resolvedPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    try {
      await execFileAsync('osascript', ['-e', `set the clipboard to (POSIX file "${escaped}")`])
      return
    } catch (error) {
      scopedLoggers.system.error(
        'osascript clipboard copy failed, falling back to manual buffer:',
        error
      )
    }

    const entries = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<array>',
      `  <string>${this.escapeForPlist(resolvedPath)}</string>`,
      '</array>',
      '</plist>'
    ]
    const plist = Buffer.from(entries.join('\n'), 'utf8')
    clipboard.writeBuffer('NSFilenamesPboardType', plist)

    const fileUrl = pathToFileURL(resolvedPath).toString()
    clipboard.writeBuffer('public.file-url', Buffer.from(`${fileUrl}\n`, 'utf8'))
  }

  private async copyFileToClipboardLinux(resolvedPath: string): Promise<void> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedResolvedPath = resolvedPath

      const selectedBarePathToFileURL = selectedFrame.pathToFileURL

      const selectedFileUrl = selectedBarePathToFileURL(selectedResolvedPath).toString()
      const selectedContent = gnomeClipboard(selectedFileUrl)
      selectedFrame.clipboard.writeBuffer(
        'x-special/gnome-copied-files',
        Buffer.from(utf8(selectedContent))
      )
      selectedFrame.clipboard.writeBuffer(
        'text/uri-list',
        Buffer.from(utf8(uriList(selectedFileUrl)))
      )

      return
    }
    const fileUrl = pathToFileURL(resolvedPath).toString()
    const content = `copy\n${fileUrl}`
    clipboard.writeBuffer('x-special/gnome-copied-files', Buffer.from(content, 'utf8'))
    clipboard.writeBuffer('text/uri-list', Buffer.from(`${fileUrl}\n`, 'utf8'))
  }

  private escapeForPlist(value: string): string {
    if (mediaActivation !== undefined) {
      return mediaActivation.files.escapeForPlist.call(this, value)
    }
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
  }

  @IpcMethod()
  async fileExists(_context: IpcContext, filePath: string): Promise<boolean> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedFilePath = filePath

      try {
        if (!hasValue(selectedFilePath)) {
          return false
        }

        const selectedSanitizedPath = this.sanitizePath(selectedFilePath)
        const selectedNormalizedPath = selectedFrame.path.normalize(selectedSanitizedPath)

        const selectedStats = await selectedFrame.fs.stat(selectedNormalizedPath).catch(() => null)

        return selectedStats?.isFile() ?? false
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error('Failed to check file existence:', selectedError)
        return false
      }
    }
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
  @IpcMethod()
  async deleteFile(_context: IpcContext, filePath: string, allowMissing = false): Promise<boolean> {
    if (mediaActivation !== undefined) {
      const selectedFrame = mediaActivation.files.frameHosts()
      const selectedFilePath = filePath
      const selectedAllowMissing = deletionMissingResult(allowMissing)

      try {
        if (!hasValue(selectedFilePath)) {
          return false
        }

        const selectedSanitizedPath = this.sanitizePath(selectedFilePath)
        const selectedNormalizedPath = selectedFrame.path.normalize(selectedSanitizedPath)

        const selectedStats = await selectedFrame.fs
          .stat(selectedNormalizedPath)
          .catch((selectedError) => {
            const selectedCode = fileErrorCode(selectedError)
            if (isMissingCode(selectedCode)) {
              return null
            }
            throw selectedError
          })

        if (!hasValue(selectedStats)) {
          return selectedAllowMissing
        }

        if (selectedStats.isFile()) {
          await selectedFrame.fs.unlink(selectedNormalizedPath).catch((selectedError) => {
            const selectedCode = fileErrorCode(selectedError)
            if (!isMissingCode(selectedCode)) {
              throw selectedError
            }
          })
          return true
        }

        if (selectedStats.isDirectory()) {
          const selectedEntries = await selectedFrame.fs.readdir(selectedNormalizedPath)
          if (isEmptySelection(selectedEntries)) {
            await selectedFrame.fs.rmdir(selectedNormalizedPath).catch((selectedError) => {
              const selectedCode = fileErrorCode(selectedError)
              if (!isMissingCode(selectedCode)) {
                throw selectedError
              }
            })
            return true
          }
        }

        return false
      } catch (selectedError) {
        selectedFrame.scopedLoggers.system.error('Failed to delete file:', selectedError)
        return false
      }
    }
    try {
      if (!filePath) {
        return false
      }

      const sanitizedPath = this.sanitizePath(filePath)
      const normalizedPath = path.normalize(sanitizedPath)

      const stats = await fs.stat(normalizedPath).catch((error) => {
        const err = error as NodeJS.ErrnoException
        if (err?.code === 'ENOENT') {
          return null
        }
        throw error
      })

      if (!stats) {
        return allowMissing
      }

      if (stats.isFile()) {
        await fs.unlink(normalizedPath).catch((error) => {
          const err = error as NodeJS.ErrnoException
          if (err?.code !== 'ENOENT') {
            throw error
          }
        })
        return true
      }

      if (stats.isDirectory()) {
        const entries = await fs.readdir(normalizedPath)
        if (entries.length === 0) {
          await fs.rmdir(normalizedPath).catch((error) => {
            const err = error as NodeJS.ErrnoException
            if (err?.code !== 'ENOENT') {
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

  constructor() {
    super()
    bindFiles(this)
  }
}

export { FileSystemService }
