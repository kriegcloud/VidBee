import type {
  InstagramProfileCategory,
  InstagramProfileDownloadInput,
  InstagramProfileDownloadResult,
  InstagramProfileInspection
} from '@vidbee/downloader-core'
import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import type { OnlyFansCommand, OnlyFansDownload } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMediaDownloadRequest } from '@vidbee/downloader-core/social-media-service'
import { type IpcContext, IpcService } from 'electron-ipc-decorator'
import type {
  DownloadItem,
  DownloadOptions,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfo,
  VideoInfoCommandResult
} from '../../../shared/types'
import { downloadEngine } from '../../lib/download-facade'
import { bindDownloads, type DownloadsChannels } from '../legacy/Downloads.entry'

class DownloadService extends IpcService implements DownloadsChannels {
  static readonly groupName = 'download'
  /** needs oracle — fix1-mutations targets pause/resume/getQueueStatus return strings in this file. */
  constructor() {
    super()
    bindDownloads(this)
  }

  fanslyProfileCommand(_context: IpcContext, input: OnlyFansCommand) {
    return downloadEngine.fanslyProfileCommand(input)
  }
  listFanslyProfiles(_context: IpcContext) {
    return downloadEngine.listFanslyProfiles()
  }
  downloadFanslyProfile(_context: IpcContext, input: OnlyFansDownload) {
    return downloadEngine.downloadFanslyProfile(input)
  }

  onlyFansProfileCommand(_context: IpcContext, input: OnlyFansCommand) {
    return downloadEngine.onlyFansProfileCommand(input)
  }

  listOnlyFansProfiles(_context: IpcContext) {
    return downloadEngine.listOnlyFansProfiles()
  }

  downloadOnlyFansProfile(_context: IpcContext, input: OnlyFansDownload) {
    return downloadEngine.downloadOnlyFansProfile(input)
  }

  inspectSocialMedia(_context: IpcContext, url: string) {
    return downloadEngine.inspectSocialMedia(url)
  }

  openSocialProfileLogin(_context: IpcContext, url: string) {
    return downloadEngine.openSocialProfileLogin(url)
  }

  getSocialProfile(_context: IpcContext, url: string) {
    return downloadEngine.getSocialProfile(url)
  }

  listSocialProfiles(_context: IpcContext) {
    return downloadEngine.listSocialProfiles()
  }

  mapSocialProfile(_context: IpcContext, url: string, category: string) {
    return downloadEngine.mapSocialProfile(url, category)
  }

  stopSocialProfile(_context: IpcContext, url: string) {
    return downloadEngine.stopSocialProfile(url)
  }

  downloadSocialProfileItems(
    _context: IpcContext,
    url: string,
    category: string,
    ids: string[],
    destination?: string
  ) {
    return downloadEngine.downloadSocialProfileItems(url, category, ids, destination)
  }

  downloadSocialMedia(_context: IpcContext, request: SocialMediaDownloadRequest) {
    return downloadEngine.downloadSocialMedia(request)
  }

  async getVideoInfo(_context: IpcContext, url: string): Promise<VideoInfo> {
    return downloadEngine.getVideoInfo(url)
  }

  resolveUrl(_context: IpcContext, url: string): Promise<string> {
    return downloadEngine.resolveUrl(url)
  }

  async getVideoInfoWithCommand(
    _context: IpcContext,
    url: string
  ): Promise<VideoInfoCommandResult> {
    return downloadEngine.getVideoInfoWithCommand(url)
  }

  async getPlaylistInfo(_context: IpcContext, url: string): Promise<PlaylistInfo> {
    return downloadEngine.getPlaylistInfo(url)
  }

  listInstagramProfiles(_context: IpcContext) {
    return downloadEngine.listInstagramProfiles()
  }

  cancelInstagramProfileMapping(_context: IpcContext, url: string): boolean {
    return downloadEngine.cancelInstagramProfileMapping(url)
  }

  listMappingJobs(_context: IpcContext): MappingJob[] {
    return downloadEngine.listMappingJobs()
  }

  cancelMappingJob(_context: IpcContext, id: string): Promise<boolean> {
    return downloadEngine.cancelMappingJob(id)
  }

  async inspectInstagramProfile(
    _context: IpcContext,
    url: string,
    categories?: InstagramProfileCategory[]
  ): Promise<InstagramProfileInspection> {
    return downloadEngine.inspectInstagramProfile(url, categories)
  }

  startDownload(_context: IpcContext, id: string, options: DownloadOptions): boolean {
    return downloadEngine.startDownload(id, options)
  }

  /**
   * Cancel a download after its terminal state has been persisted.
   *
   * @param _context IPC call context.
   * @param id Download id.
   * @returns A promise resolving to whether cancellation succeeded.
   */
  cancelDownload(_context: IpcContext, id: string): Promise<boolean> {
    return downloadEngine.cancelDownload(id)
  }

  cancelAllDownloads(_context: IpcContext): Promise<{ cancelled: number; failed: number }> {
    return downloadEngine.cancelAllDownloads()
  }

  /**
   * Pause a queued or in-flight download.
   *
   * @param _context IPC call context.
   * @param id Download id.
   * @returns false when the download is not in the queue.
   */
  pauseDownload(_context: IpcContext, id: string): boolean {
    return downloadEngine.pauseDownload(id)
  }

  /**
   * Resume a paused download from the last partial file.
   *
   * @param _context IPC call context.
   * @param id Download id.
   * @returns false when the download is not in the queue.
   */
  resumeDownload(_context: IpcContext, id: string): boolean {
    return downloadEngine.resumeDownload(id)
  }

  async retryDownload(_context: IpcContext, id: string): Promise<boolean> {
    return downloadEngine.retryDownload(id)
  }

  getQueueStatus(_context: IpcContext) {
    return downloadEngine.getQueueStatus()
  }

  getActiveDownloads(_context: IpcContext): DownloadItem[] {
    return downloadEngine.getActiveDownloads()
  }

  updateDownloadInfo(_context: IpcContext, id: string, updates: Partial<DownloadItem>): void {
    downloadEngine.updateDownloadInfo(id, updates)
  }

  async startPlaylistDownload(
    _context: IpcContext,
    options: PlaylistDownloadOptions
  ): Promise<PlaylistDownloadResult> {
    return downloadEngine.startPlaylistDownload(options)
  }

  async startInstagramProfileDownload(
    _context: IpcContext,
    input: InstagramProfileDownloadInput
  ): Promise<InstagramProfileDownloadResult> {
    return downloadEngine.startInstagramProfileDownload(input)
  }
}

export { DownloadService }
