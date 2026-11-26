/**
 * needs oracle — characterization exercises exports; mutations target admission helpers.
 *
 * Desktop yt-dlp metadata client (NEX-131 A段).
 *
 * Replaces `downloadEngine.getVideoInfo` / `getVideoInfoWithCommand` /
 * `getPlaylistInfo`, which were the only stateless calls on the legacy
 * download engine. Uses the existing ytdlpManager-bound binary, so
 * cookies/proxy/runtime args stay consistent with the queue executor.
 */

import { mapPlaylistInfo } from '@vidbee/downloader-core'
import { retryTransientYtDlpNetworkError } from '@vidbee/downloader-core-legacy'
import * as Effect from 'effect/Effect'
import type { PlaylistInfo, VideoInfo, VideoInfoCommandResult } from '../../shared/types'
import { settingsManager } from '../settings.compatibility'
import { scopedLoggers } from '../utils/logger'
import { probeConfiguredBrowserCookieAccess } from './browser-cookie-access'
import { buildPlaylistInfoArgs, buildVideoInfoArgs, formatYtDlpCommand } from './command-utils'
import {
  captureMetadata,
  fetchMetadata,
  fetchMetadataWithCommand,
  inflateMetadataSizes,
  interpretCapturedMetadata,
  interpretPlaylistMetadata,
  interpretVideoMetadata,
  metadataSettingsForUrl,
  parseMetadataPayload
} from './DesktopMetadata.layer'
import { applyExtensionCookieSettings } from './extension-cookies'
import { runHydration, runMetadataParse } from './legacy/DownloadsCleanup.entry'
import { carry, tryHost } from './MediaFiles.driver'
import { runYtDlpMetadataCommand } from './yt-dlp-metadata-command'
import { ytdlpManager } from './ytdlp-manager'

/**
 * Return a cookie-permission error when macOS blocks the configured browser.
 */
const cookieAccessError = (): string | null =>
  probeConfiguredBrowserCookieAccess(settingsManager.getAll().browserForCookies)

const logger = scopedLoggers.download

// Retained self-contained for the frozen transport source-extraction hook.
// Production interpretation uses the shared strict inflateMetadataSizes owner.
const inflateEstimatedSizes = (info: VideoInfo): VideoInfo => {
  if (!(Array.isArray(info.formats) && info.duration) || info.duration <= 0) {
    return info
  }
  const duration = info.duration
  for (const format of info.formats) {
    if (
      !(format.filesize || format.filesize_approx) &&
      typeof format.tbr === 'number' &&
      format.tbr > 0
    ) {
      format.filesize_approx = Math.round(((format.tbr * 1000) / 8) * duration)
    }
  }
  return info
}

void inflateEstimatedSizes

const parseVideoInfoPayload = (stdout: string): VideoInfo =>
  runMetadataParse(
    parseMetadataPayload(stdout, (text) =>
      Effect.try({
        try: () => JSON.parse(text) as VideoInfo,
        catch: (error) => carry('DesktopMetadata.parse', error)
      })
    )
  )

/** Run a metadata probe with the active binary and complete structured output. */
const execMetadata = (url: string, args: string[], signal?: AbortSignal): Promise<string> =>
  runHydration(
    captureMetadata(url, args, signal, {
      executable: () => ytdlpManager.getPath(),
      run: (executable, argv, callerSignal) =>
        tryHost('DesktopMetadata.execMetadata', () =>
          Promise.resolve(runYtDlpMetadataCommand(executable, argv, callerSignal))
        ),
      error: (sourceUrl, error) => logger.error('Failed to fetch metadata for:', sourceUrl, error)
    })
  )

/** Run one yt-dlp `-j` probe and parse the resulting video info payload. */
const execVideoInfo = (url: string, args: string[], signal?: AbortSignal): Promise<VideoInfo> =>
  runHydration(
    interpretCapturedMetadata({
      capture: () => tryHost('DesktopMetadata.execVideo', () => execMetadata(url, args, signal)),
      interpret: (stdout) =>
        interpretVideoMetadata(stdout, {
          parse: (text) =>
            Effect.try({
              try: () => parseVideoInfoPayload(text),
              catch: (error) => carry('DesktopMetadata.parse', error)
            }),
          inflate: inflateMetadataSizes
        })
    })
  )

/**
 * Merge live extension cookies into the current app settings when available.
 *
 * @param url Download or metadata URL.
 */
const settingsForUrl = (url: string) =>
  runHydration(
    metadataSettingsForUrl(url, {
      read: () => {
        const settings = settingsManager.getAll()
        return settings
      },
      overlay: (sourceUrl, settings) => applyExtensionCookieSettings(sourceUrl, settings)
    })
  )

export const fetchVideoInfo = (url: string, signal?: AbortSignal): Promise<VideoInfo> =>
  runHydration(
    fetchMetadata({
      settings: () => tryHost('DesktopMetadata.settings', () => settingsForUrl(url)),
      cookieError: cookieAccessError,
      args: (settings) => buildVideoInfoArgs(url, settings),
      run: (args) =>
        tryHost('DesktopMetadata.retry', () =>
          retryTransientYtDlpNetworkError(() => execVideoInfo(url, args, signal))
        )
    })
  )

export const fetchVideoInfoWithCommand = (url: string): Promise<VideoInfoCommandResult> =>
  runHydration(
    fetchMetadataWithCommand({
      settings: () => tryHost('DesktopMetadata.settings', () => settingsForUrl(url)),
      args: (settings) => buildVideoInfoArgs(url, settings),
      command: (args) => formatYtDlpCommand(args),
      cookieError: cookieAccessError,
      run: (args) =>
        tryHost('DesktopMetadata.retry', () =>
          retryTransientYtDlpNetworkError(() => execVideoInfo(url, args))
        )
    })
  )

/**
 * Run one yt-dlp playlist listing probe.
 */
const execPlaylistInfo = (
  url: string,
  args: string[],
  signal?: AbortSignal
): Promise<PlaylistInfo> =>
  runHydration(
    interpretCapturedMetadata({
      capture: () => tryHost('DesktopMetadata.execPlaylist', () => execMetadata(url, args, signal)),
      interpret: (stdout) =>
        interpretPlaylistMetadata(stdout, url, {
          parse: (stdout) =>
            Effect.try({
              try: () => {
                const parsed = JSON.parse(stdout) as {
                  id?: string
                  title?: string
                  entries?: Record<string, unknown>[]
                }
                return parsed
              },
              catch: (error) => carry('DesktopMetadata.parse', error)
            }),
          map: mapPlaylistInfo
        })
    })
  )

export const fetchPlaylistInfo = (url: string, signal?: AbortSignal): Promise<PlaylistInfo> =>
  runHydration(
    fetchMetadata({
      settings: () => tryHost('DesktopMetadata.settings', () => settingsForUrl(url)),
      cookieError: cookieAccessError,
      args: (settings) => buildPlaylistInfoArgs(url, settings),
      run: (args) =>
        tryHost('DesktopMetadata.retry', () =>
          retryTransientYtDlpNetworkError(() => execPlaylistInfo(url, args, signal))
        )
    })
  )
