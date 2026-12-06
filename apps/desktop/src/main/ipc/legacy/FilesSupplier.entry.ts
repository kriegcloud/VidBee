import { execFile, execSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import type { OpenDialogOptions } from 'electron'
import { BrowserWindow, clipboard, dialog, Notification, ShareMenu, shell } from 'electron'
import { ShareCardPayload } from '../../../shared/types/share-card'
import type { FilesHosts } from '../../lib/Files.layer'
import { layer as filesLayer } from '../../lib/Files.layer'
import {
  cookieSampleLimit,
  hasValue,
  notificationOptions,
  shareMenuOptions,
  sharePartsOptions,
  sharePopupOptions,
  shareTempName
} from '../../lib/FilesPolicy.model'
import { LegacyOwnerRejection } from '../../lib/LegacyOwnerRejection.model'
import { unwrapLegacy } from '../../lib/MediaFiles.driver'
import { markdownWithEmbeddedImages, writeMarkdownPdf } from '../../lib/markdown-export'
import { withVidBeeExportAttribution, withVideoSourceLink } from '../../lib/markdown-pdf'
import { captureShareCardPages } from '../../lib/share-capture-window'
import { saveSplitShareImageFiles } from '../../lib/share-image-split'
import { getPortableDownloadsPath, isPortableMode } from '../../portable'
import { scopedLoggers } from '../../utils/logger'

const execute = promisify(execFile)
const shareWithData = async (fileName: string, readData: () => Uint8Array): Promise<boolean> => {
  const tempPath = path.join(os.tmpdir(), shareTempName(process.pid, Date.now(), fileName))
  try {
    await fs.writeFile(tempPath, Buffer.from(readData()))
    const window = BrowserWindow.getFocusedWindow()
    return await new Promise<boolean>((resolve) => {
      try {
        const menu = new ShareMenu(shareMenuOptions(tempPath))
        menu.popup(sharePopupOptions(window, () => resolve(true)))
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

/** Bind file host ports to Electron and the existing export/capture owners. Nothing is installed until this Layer is selected. */
export const filesSupplierHosts: FilesHosts<Buffer[]> = {
  get platform() {
    return process.platform
  },
  get portableDir() {
    return isPortableMode ? getPortableDownloadsPath() : null
  },
  homedir: () => os.homedir(),
  xdgDownload: () => {
    try {
      return execSync('xdg-user-dir DOWNLOAD', { encoding: 'utf8' }).trim()
    } catch (error) {
      scopedLoggers.system.warn(
        'Unable to resolve XDG download directory, falling back to default:',
        error
      )
      throw error
    }
  },
  clipboardRead: (format) => clipboard.read(format),
  fileUrlToPath: (url) => fileURLToPath(url),
  focused: () => true,
  showOpen: (input) => {
    const properties: NonNullable<OpenDialogOptions['properties']> = []
    for (const value of input.properties) {
      if (
        value === 'openFile' ||
        value === 'openDirectory' ||
        value === 'multiSelections' ||
        value === 'createDirectory'
      ) {
        properties.push(value)
      }
    }
    const options = {
      ...(input.filters
        ? {
            filters: [...input.filters]
          }
        : {}),
      properties
    }
    const parent = input.parented ? BrowserWindow.getFocusedWindow() : null
    return hasValue(parent)
      ? dialog.showOpenDialog(parent, options)
      : dialog.showOpenDialog(options)
  },
  showSave: (input) => {
    const options = {
      defaultPath: input.defaultPath,
      filters: [...input.filters]
    }
    const parent = input.parented ? BrowserWindow.getFocusedWindow() : null
    return hasValue(parent)
      ? dialog.showSaveDialog(parent, options)
      : dialog.showSaveDialog(options)
  },
  stat: (target) => fs.stat(target),
  writeText: (target, text) => fs.writeFile(target, text, 'utf8'),
  writeBytes: (target, bytes) => fs.writeFile(target, Buffer.from(bytes)),
  createBytes: (target, bytes) =>
    fs.writeFile(target, Buffer.from(bytes), { flag: 'wx' }).then(
      () => true,
      (error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
          return false
        }
        throw error
      }
    ),
  openCookieFile: async (target) => {
    const handle = await fs.open(target, 'r')
    return {
      readSample: async () => {
        const buffer = Buffer.alloc(cookieSampleLimit())
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
        return buffer.subarray(0, bytesRead)
      },
      close: () => handle.close()
    }
  },
  readSample: async (target) => {
    const handle = await fs.open(target, 'r')
    try {
      const buffer = Buffer.alloc(cookieSampleLimit())
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      return buffer.subarray(0, bytesRead)
    } finally {
      await handle.close().catch(() => {})
    }
  },
  unlink: (target) => fs.unlink(target),
  rmdir: (target) => fs.rmdir(target),
  readdir: (target) => fs.readdir(target),
  openPath: (target) => shell.openPath(target),
  openExternal: (url) => shell.openExternal(url),
  reveal: (target) => shell.showItemInFolder(target),
  isWebUrl: (url) => isBrowserOpenableUrl(url),
  execFile: async (command, args) => {
    await execute(command, [...args])
  },
  logWarn: (message) => scopedLoggers.system.warn(message),
  logError: (...args) => scopedLoggers.system.error(...args),
  toFileUrl: (target) => pathToFileURL(target).toString(),
  writeClipboard: (format, bytes) => clipboard.writeBuffer(format, Buffer.from(bytes)),
  share: (fileName, bytes) => shareWithData(fileName, () => bytes),
  shareWithData,
  notify: (title, body) => {
    const supported = Notification.isSupported()
    const notification = supported ? new Notification(notificationOptions(title, body)) : undefined
    return {
      supported,
      onClick: (handle) => {
        notification?.on('click', () => {
          void Effect.runPromise(
            handle.pipe(
              Effect.mapError((error) =>
                S.is(LegacyOwnerRejection)(error) ? error.original : unwrapLegacy(error)
              )
            )
          )
        })
      },
      show: () => notification?.show()
    }
  },
  trace: () => {},
  embedMarkdown: (content, threadId) => markdownWithEmbeddedImages(content, threadId),
  attributeMarkdown: (content, thinkingLabel) =>
    withVidBeeExportAttribution(content, thinkingLabel),
  sourceMarkdown: (content, source) => withVideoSourceLink(content, source),
  writePdf: (target, options) => writeMarkdownPdf(target, options),
  captureShare: (payload, imageCount) =>
    S.is(ShareCardPayload)(payload)
      ? captureShareCardPages(payload, imageCount)
      : Promise.reject(new Error('Invalid share capture payload')),
  saveShareParts: (directory, images, defaultFileName) =>
    saveSplitShareImageFiles(directory, sharePartsOptions(images, defaultFileName))
}
/** File supplier only; imported by no production root. */
export const filesSupplierLayer = filesLayer(filesSupplierHosts)
