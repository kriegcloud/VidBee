import * as Layer from 'effect/Layer'
import type { PlaylistDownloadOptions as StrictPlaylistDownloadOptions } from '../../../shared/Downloads.model.js'
import type { PlaylistDownloadOptions as LegacyPlaylistDownloadOptions } from '../../../shared/types'
import { DownloadsFacadeHost } from '../DownloadsFacadeHost.service.js'
import { hydrateDownloadMetadata } from '../download-metadata.js'
import { downloadEngine } from './download-facade.js'

const toLegacyPlaylistDownloadOptions = (
  options: StrictPlaylistDownloadOptions
): LegacyPlaylistDownloadOptions => {
  const { containerFormat, ...rest } = options
  if (containerFormat === undefined) {
    return rest
  }
  const legacyContainer: LegacyPlaylistDownloadOptions['containerFormat'] =
    containerFormat === 'mov' ? 'mp4' : containerFormat
  return { ...rest, containerFormat: legacyContainer }
}

type FacadeHost = Parameters<typeof DownloadsFacadeHost.of>[0]

/**
 * Supplies the live download facade as the strict host port.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { facadeHostLayer } from "./DownloadsFacade.entry.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(facadeHostLayer) === true;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const facadeHostLayer = Layer.succeed(
  DownloadsFacadeHost,
  DownloadsFacadeHost.of({
    prepare: (options) => hydrateDownloadMetadata(options),
    restoreActiveDownloads: () => {
      downloadEngine.restoreActiveDownloads()
    },
    flushDownloadSession: () => {
      downloadEngine.flushDownloadSession()
    },
    updateMaxConcurrent: (max) => {
      downloadEngine.updateMaxConcurrent(max)
    },
    on: (event, listener) => {
      downloadEngine.on(event, listener)
    },
    off: (event, listener) => {
      downloadEngine.off(event, listener)
    },
    openSocialProfileLogin: (url) => downloadEngine.openSocialProfileLogin(url),
    getSocialProfile: (url) => downloadEngine.getSocialProfile(url),
    listSocialProfiles: () => Promise.resolve(downloadEngine.listSocialProfiles()),
    mapSocialProfile: (url, category) =>
      Promise.resolve(downloadEngine.mapSocialProfile(url, category)),
    stopSocialProfile: (url) => downloadEngine.stopSocialProfile(url),
    downloadSocialProfileItems: (url, category, ids, destination) =>
      downloadEngine.downloadSocialProfileItems(url, category, ids, destination),
    inspectSocialMedia: (url) => downloadEngine.inspectSocialMedia(url),
    downloadSocialMedia: (request) =>
      downloadEngine.downloadSocialMedia({
        url: request.url,
        ...(request.categories === undefined ? {} : { categories: [...request.categories] }),
        ...(request.options === undefined ? {} : { options: request.options }),
        ...(request.customDownloadPath === undefined
          ? {}
          : { customDownloadPath: request.customDownloadPath }),
        ...(request.settings === undefined ? {} : { settings: request.settings })
      }),
    resolveUrl: (url) => downloadEngine.resolveUrl(url),
    getVideoInfo: (url) => downloadEngine.getVideoInfo(url),
    getVideoInfoWithCommand: (url) => downloadEngine.getVideoInfoWithCommand(url),
    getPlaylistInfo: (url) => downloadEngine.getPlaylistInfo(url),
    fanslyProfileCommand: (input) => downloadEngine.fanslyProfileCommand(input),
    listFanslyProfiles: () => Promise.resolve(downloadEngine.listFanslyProfiles()),
    downloadFanslyProfile: (input) => downloadEngine.downloadFanslyProfile(input),
    onlyFansProfileCommand: (input) => downloadEngine.onlyFansProfileCommand(input),
    listOnlyFansProfiles: () => Promise.resolve(downloadEngine.listOnlyFansProfiles()),
    downloadOnlyFansProfile: (input) => downloadEngine.downloadOnlyFansProfile(input),
    listInstagramProfiles: () => Promise.resolve(downloadEngine.listInstagramProfiles()),
    cancelInstagramProfileMapping: (url) => downloadEngine.cancelInstagramProfileMapping(url),
    inspectInstagramProfile: (url, categories) =>
      downloadEngine.inspectInstagramProfile(
        url,
        categories === undefined ? undefined : [...categories]
      ),
    startDownload: (id, options) => downloadEngine.startDownload(id, options),
    cancelDownload: (id) => downloadEngine.cancelDownload(id),
    cancelAllDownloads: () => downloadEngine.cancelAllDownloads(),
    pauseDownload: (id) => downloadEngine.pauseDownload(id),
    resumeDownload: (id) => downloadEngine.resumeDownload(id),
    retryDownload: (id) => downloadEngine.retryDownload(id),
    getQueueStatus: () => downloadEngine.getQueueStatus(),
    getActiveDownloads: () => downloadEngine.getActiveDownloads(),
    updateDownloadInfo: (id, updates) => {
      downloadEngine.updateDownloadInfo(id, updates)
    },
    startPlaylistDownload: (options) =>
      downloadEngine.startPlaylistDownload(toLegacyPlaylistDownloadOptions(options)),
    startInstagramProfileDownload: (input) => downloadEngine.startInstagramProfileDownload(input)
  } as unknown as FacadeHost)
)
