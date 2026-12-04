import { execFile, execSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import { BrowserWindow, clipboard, dialog, Notification, ShareMenu, shell } from 'electron'
import { makeBrowserCookiesEntry } from '../ipc/legacy/BrowserCookiesActivation.entry'
import { browserCookiesSupplierFiles } from '../ipc/legacy/BrowserCookiesSupplier.entry'
import { type FilesActivationHosts, makeFilesEntry } from '../ipc/legacy/FilesActivation.entry'
import { makePlayerEntry } from '../ipc/legacy/PlayerActivation.entry'
import { makeThumbnailEntry } from '../ipc/legacy/ThumbnailActivation.entry'
import { setAppIconMenuState } from '../lib/app-icon-menu'
import {
  extensionCookieHealth,
  getExtensionCookieConnection,
  removeExtensionCookieSource,
  setExtensionCookieSourceOrder
} from '../lib/extension-cookies'
import { installMediaBindings } from '../lib/legacy/MediaActivationRegistry'
import { localPosterCache } from '../lib/local-poster'
import { markdownWithEmbeddedImages, writeMarkdownPdf } from '../lib/markdown-export'
import { withVidBeeExportAttribution, withVideoSourceLink } from '../lib/markdown-pdf'
import { getPlayerHost } from '../lib/player-host'
import { captureShareCardPages } from '../lib/share-capture-window'
import { saveSplitShareImageFiles } from '../lib/share-image-split'
import { thumbnailCache } from '../lib/thumbnail-cache'
import { getPortableDownloadsPath, isPortableMode } from '../portable'
import { scopedLoggers } from '../utils/logger'

const execFileAsync = promisify(execFile)

/** Borrow the original objects and functions without reading portable, profile, player or file state. */
export const filesActivationHosts: FilesActivationHosts = {
  fs,
  os,
  path,
  process,
  clock: Date,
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
  get isPortableMode() {
    return isPortableMode
  },
  scopedLoggers,
  markdownWithEmbeddedImages,
  writeMarkdownPdf,
  withVidBeeExportAttribution,
  withVideoSourceLink,
  captureShareCardPages,
  saveSplitShareImageFiles
}

/** Publish all four complete positional families before constructing decorated services. */
export const installMediaActivation = () =>
  installMediaBindings(
    () => ({
      files: makeFilesEntry(filesActivationHosts),
      thumbnail: makeThumbnailEntry({ thumbnail: thumbnailCache, poster: localPosterCache }),
      player: makePlayerEntry({ player: getPlayerHost, menu: setAppIconMenuState }),
      cookies: makeBrowserCookiesEntry({
        files: browserCookiesSupplierFiles,
        asyncFiles: fs,
        extension: {
          connection: getExtensionCookieConnection,
          order: setExtensionCookieSourceOrder,
          remove: removeExtensionCookieSource,
          health: extensionCookieHealth
        }
      })
    }),
    (family) =>
      scopedLoggers.engine.warn(
        `Media ${family} activation already installed; retaining the first owner`
      )
  )
