import type {
  InstagramProfileCategory,
  InstagramProfileDownloadInput,
  InstagramProfileDownloadResult,
  InstagramProfileInspection
} from '@vidbee/downloader-core'
import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import type { OnlyFansCommand, OnlyFansDownload } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMediaDownloadRequest } from '@vidbee/downloader-core/social-media-service'
import type { IpcContext } from 'electron-ipc-decorator'
import type {
  DownloadItem,
  DownloadOptions,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfo,
  VideoInfoCommandResult
} from '../../../shared/types'
import { registerLegacy } from '../../legacy/registrar.js'

/** Channels registered for the historical download service. */
export interface DownloadsChannels {
  fanslyProfileCommand(context: IpcContext, input: OnlyFansCommand): unknown
  listFanslyProfiles(context: IpcContext): unknown
  downloadFanslyProfile(context: IpcContext, input: OnlyFansDownload): unknown
  onlyFansProfileCommand(context: IpcContext, input: OnlyFansCommand): unknown
  listOnlyFansProfiles(context: IpcContext): unknown
  downloadOnlyFansProfile(context: IpcContext, input: OnlyFansDownload): unknown
  inspectSocialMedia(context: IpcContext, url: string): unknown
  openSocialProfileLogin(context: IpcContext, url: string): unknown
  getSocialProfile(context: IpcContext, url: string): unknown
  listSocialProfiles(context: IpcContext): unknown
  mapSocialProfile(context: IpcContext, url: string, category: string): unknown
  stopSocialProfile(context: IpcContext, url: string): unknown
  downloadSocialProfileItems(
    context: IpcContext,
    url: string,
    category: string,
    ids: string[],
    destination?: string
  ): unknown
  downloadSocialMedia(context: IpcContext, request: SocialMediaDownloadRequest): unknown
  getVideoInfo(context: IpcContext, url: string): Promise<VideoInfo>
  resolveUrl(context: IpcContext, url: string): Promise<string>
  getVideoInfoWithCommand(context: IpcContext, url: string): Promise<VideoInfoCommandResult>
  getPlaylistInfo(context: IpcContext, url: string): Promise<PlaylistInfo>
  listInstagramProfiles(context: IpcContext): unknown
  cancelInstagramProfileMapping(context: IpcContext, url: string): boolean
  listMappingJobs(context: IpcContext): MappingJob[]
  cancelMappingJob(context: IpcContext, id: string): Promise<boolean>
  inspectInstagramProfile(
    context: IpcContext,
    url: string,
    categories?: InstagramProfileCategory[]
  ): Promise<InstagramProfileInspection>
  startDownload(context: IpcContext, id: string, options: DownloadOptions): boolean
  cancelDownload(context: IpcContext, id: string): Promise<boolean>
  cancelAllDownloads(context: IpcContext): Promise<{ cancelled: number; failed: number }>
  pauseDownload(context: IpcContext, id: string): boolean
  resumeDownload(context: IpcContext, id: string): boolean
  retryDownload(context: IpcContext, id: string): Promise<boolean>
  getQueueStatus(context: IpcContext): unknown
  getActiveDownloads(context: IpcContext): DownloadItem[]
  updateDownloadInfo(context: IpcContext, id: string, updates: Partial<DownloadItem>): void
  startPlaylistDownload(
    context: IpcContext,
    options: PlaylistDownloadOptions
  ): Promise<PlaylistDownloadResult>
  startInstagramProfileDownload(
    context: IpcContext,
    input: InstagramProfileDownloadInput
  ): Promise<InstagramProfileDownloadResult>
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
 * Registers legacy `download.*` channels. Strict RPC owns new transport.
 *
 * **Example** (The binder is a function)
 *
 * ```ts
 * import { bindDownloads } from "./Downloads.entry.js";
 * bindDownloads.name === "bindDownloads";
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const bindDownloads = (source: DownloadsChannels): void => {
  const service: DownloadsChannels = {
    fanslyProfileCommand: source.fanslyProfileCommand.bind(source),
    listFanslyProfiles: source.listFanslyProfiles.bind(source),
    downloadFanslyProfile: source.downloadFanslyProfile.bind(source),
    onlyFansProfileCommand: source.onlyFansProfileCommand.bind(source),
    listOnlyFansProfiles: source.listOnlyFansProfiles.bind(source),
    downloadOnlyFansProfile: source.downloadOnlyFansProfile.bind(source),
    inspectSocialMedia: source.inspectSocialMedia.bind(source),
    openSocialProfileLogin: source.openSocialProfileLogin.bind(source),
    getSocialProfile: source.getSocialProfile.bind(source),
    listSocialProfiles: source.listSocialProfiles.bind(source),
    mapSocialProfile: source.mapSocialProfile.bind(source),
    stopSocialProfile: source.stopSocialProfile.bind(source),
    downloadSocialProfileItems: source.downloadSocialProfileItems.bind(source),
    downloadSocialMedia: source.downloadSocialMedia.bind(source),
    getVideoInfo: source.getVideoInfo.bind(source),
    resolveUrl: source.resolveUrl.bind(source),
    getVideoInfoWithCommand: source.getVideoInfoWithCommand.bind(source),
    getPlaylistInfo: source.getPlaylistInfo.bind(source),
    listInstagramProfiles: source.listInstagramProfiles.bind(source),
    cancelInstagramProfileMapping: source.cancelInstagramProfileMapping.bind(source),
    listMappingJobs: source.listMappingJobs.bind(source),
    cancelMappingJob: source.cancelMappingJob.bind(source),
    inspectInstagramProfile: source.inspectInstagramProfile.bind(source),
    startDownload: source.startDownload.bind(source),
    cancelDownload: source.cancelDownload.bind(source),
    cancelAllDownloads: source.cancelAllDownloads.bind(source),
    pauseDownload: source.pauseDownload.bind(source),
    resumeDownload: source.resumeDownload.bind(source),
    retryDownload: source.retryDownload.bind(source),
    getQueueStatus: source.getQueueStatus.bind(source),
    getActiveDownloads: source.getActiveDownloads.bind(source),
    updateDownloadInfo: source.updateDownloadInfo.bind(source),
    startPlaylistDownload: source.startPlaylistDownload.bind(source),
    startInstagramProfileDownload: source.startInstagramProfileDownload.bind(source)
  }

  once('download.fanslyProfileCommand', (context: IpcContext, input: OnlyFansCommand) =>
    service.fanslyProfileCommand(context, input)
  )
  once('download.listFanslyProfiles', (context: IpcContext) => service.listFanslyProfiles(context))
  once('download.downloadFanslyProfile', (context: IpcContext, input: OnlyFansDownload) =>
    service.downloadFanslyProfile(context, input)
  )
  once('download.onlyFansProfileCommand', (context: IpcContext, input: OnlyFansCommand) =>
    service.onlyFansProfileCommand(context, input)
  )
  once('download.listOnlyFansProfiles', (context: IpcContext) =>
    service.listOnlyFansProfiles(context)
  )
  once('download.downloadOnlyFansProfile', (context: IpcContext, input: OnlyFansDownload) =>
    service.downloadOnlyFansProfile(context, input)
  )
  once('download.inspectSocialMedia', (context: IpcContext, url: string) =>
    service.inspectSocialMedia(context, url)
  )
  once('download.openSocialProfileLogin', (context: IpcContext, url: string) =>
    service.openSocialProfileLogin(context, url)
  )
  once('download.getSocialProfile', (context: IpcContext, url: string) =>
    service.getSocialProfile(context, url)
  )
  once('download.listSocialProfiles', (context: IpcContext) => service.listSocialProfiles(context))
  once('download.mapSocialProfile', (context: IpcContext, url: string, category: string) =>
    service.mapSocialProfile(context, url, category)
  )
  once('download.stopSocialProfile', (context: IpcContext, url: string) =>
    service.stopSocialProfile(context, url)
  )
  once(
    'download.downloadSocialProfileItems',
    (context: IpcContext, url: string, category: string, ids: string[], destination?: string) =>
      service.downloadSocialProfileItems(context, url, category, ids, destination)
  )
  once('download.downloadSocialMedia', (context: IpcContext, request: SocialMediaDownloadRequest) =>
    service.downloadSocialMedia(context, request)
  )
  once('download.getVideoInfo', (context: IpcContext, url: string) =>
    service.getVideoInfo(context, url)
  )
  once('download.resolveUrl', (context: IpcContext, url: string) =>
    service.resolveUrl(context, url)
  )
  once('download.getVideoInfoWithCommand', (context: IpcContext, url: string) =>
    service.getVideoInfoWithCommand(context, url)
  )
  once('download.getPlaylistInfo', (context: IpcContext, url: string) =>
    service.getPlaylistInfo(context, url)
  )
  once('download.listInstagramProfiles', (context: IpcContext) =>
    service.listInstagramProfiles(context)
  )
  once('download.cancelInstagramProfileMapping', (context: IpcContext, url: string) =>
    service.cancelInstagramProfileMapping(context, url)
  )
  once('download.listMappingJobs', (context: IpcContext) => service.listMappingJobs(context))
  once('download.cancelMappingJob', (context: IpcContext, id: string) =>
    service.cancelMappingJob(context, id)
  )
  once(
    'download.inspectInstagramProfile',
    (context: IpcContext, url: string, categories?: InstagramProfileCategory[]) =>
      service.inspectInstagramProfile(context, url, categories)
  )
  once('download.startDownload', (context: IpcContext, id: string, options: DownloadOptions) =>
    service.startDownload(context, id, options)
  )
  once('download.cancelDownload', (context: IpcContext, id: string) =>
    service.cancelDownload(context, id)
  )
  once('download.cancelAllDownloads', (context: IpcContext) => service.cancelAllDownloads(context))
  once('download.pauseDownload', (context: IpcContext, id: string) =>
    service.pauseDownload(context, id)
  )
  once('download.resumeDownload', (context: IpcContext, id: string) =>
    service.resumeDownload(context, id)
  )
  once('download.retryDownload', (context: IpcContext, id: string) =>
    service.retryDownload(context, id)
  )
  once('download.getQueueStatus', (context: IpcContext) => service.getQueueStatus(context))
  once('download.getActiveDownloads', (context: IpcContext) => service.getActiveDownloads(context))
  once(
    'download.updateDownloadInfo',
    (context: IpcContext, id: string, updates: Partial<DownloadItem>) =>
      service.updateDownloadInfo(context, id, updates)
  )
  once('download.startPlaylistDownload', (context: IpcContext, options: PlaylistDownloadOptions) =>
    service.startPlaylistDownload(context, options)
  )
  once(
    'download.startInstagramProfileDownload',
    (context: IpcContext, input: InstagramProfileDownloadInput) =>
      service.startInstagramProfileDownload(context, input)
  )
}
