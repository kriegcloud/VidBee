import {
  appendYouTubeSafeExtractorArgs as appendSharedYouTubeSafeExtractorArgs,
  formatYtDlpCommand
} from '@vidbee/downloader-core/yt-dlp-args'
import {
  buildCaptionExtractArgs as buildSharedCaptionExtractArgs,
  buildPlaylistInfoArgs as buildSharedPlaylistInfoArgs,
  buildVideoInfoArgs as buildSharedVideoInfoArgs,
  resolveFfmpegLocationFromPath
} from '@vidbee/downloader-core-legacy/yt-dlp-args'
import { toSharedSettings } from '../download-engine/args-builder.js'
import type { settingsManager } from '../settings.compatibility.js'
import { ytdlpManager } from './ytdlp-manager.js'

export { formatYtDlpCommand, toSharedSettings }

/**
 * Resolve ffmpeg location from a host path using the shared legacy helper.
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveFfmpegLocation = (ffmpegPath: string): string =>
  resolveFfmpegLocationFromPath(ffmpegPath)

/**
 * Append js runtime args from the bundled yt-dlp manager.
 *
 * @category utilities
 * @since 0.0.0
 */
export const appendJsRuntimeArgs = (args: string[]): void => {
  const runtimeArgs = ytdlpManager.getJsRuntimeArgs()
  if (runtimeArgs.length > 0) {
    args.push(...runtimeArgs)
  }
}

export const appendYouTubeSafeExtractorArgs = (args: string[], url: string): void =>
  appendSharedYouTubeSafeExtractorArgs(args, url)

export const buildVideoInfoArgs = (
  url: string,
  settings: ReturnType<typeof settingsManager.getAll>
): string[] =>
  buildSharedVideoInfoArgs(url, toSharedSettings(settings), ytdlpManager.getJsRuntimeArgs())

export const buildCaptionExtractArgs = (
  url: string,
  outputTemplate: string,
  settings: ReturnType<typeof settingsManager.getAll>,
  subtitleLanguages: readonly string[] = []
): string[] =>
  buildSharedCaptionExtractArgs(
    url,
    outputTemplate,
    toSharedSettings(settings),
    ytdlpManager.getJsRuntimeArgs(),
    subtitleLanguages
  )

export const buildPlaylistInfoArgs = (
  url: string,
  settings: ReturnType<typeof settingsManager.getAll>
): string[] =>
  buildSharedPlaylistInfoArgs(url, toSharedSettings(settings), ytdlpManager.getJsRuntimeArgs())
