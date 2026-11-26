/**
 * needs oracle — observe.mjs loads `downloadEngine`; mutations target guarded regions.
 *
 * Desktop download facade (NEX-131 A段 收尾).
 *
 * Replaces the legacy `download-engine.ts` EventEmitter with a thin shim
 * over the shared TaskQueueAPI. Public surface (`startDownload`,
 * `cancelDownload`, `getActiveDownloads`, etc. + the legacy event names)
 * stays compatible so renderer/IPC handlers are unchanged. Inputs are
 * stuffed into `task.input.options` (per `YtDlpTaskOptions`) and outputs
 * are mapped back through `projectTaskForRenderer`.
 *
 * Live yt-dlp log streaming is wired through the kernel's `log` event
 * (emitted from the executor's `onStd`): we keep a capped per-task buffer and
 * emit only the appended chunk on `download-log`. Saved logs for terminal items
 * are read on demand from the persisted attempt tail (`queue.getTaskLog`).
 */

import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import {
  type InstagramProfileCategory,
  type InstagramProfileDownloadInput,
  type InstagramProfileDownloadResult,
  type InstagramProfileInspection,
  resolveDownloadTaskKind
} from '@vidbee/downloader-core'
import type { OnlyFansCommand, OnlyFansDownload } from '@vidbee/downloader-core/onlyfans-profile'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import type { SocialMediaDownloadRequest } from '@vidbee/downloader-core/social-media-service'
import {
  enqueueInstagramProfileDownload,
  expandTikTokShortLink
} from '@vidbee/downloader-core-legacy'
import { FanslyCommandSchema } from '@vidbee/downloader-core-legacy/fansly-profile'
import { SocialMediaOptionsSchema } from '@vidbee/downloader-core-legacy/social-media'
import {
  downloadSocialMedia,
  previewSocialMedia
} from '@vidbee/downloader-core-legacy/social-media-service'
import {
  downloadIdentity,
  isLibraryTaskKind,
  PRIORITY_USER,
  type Task,
  type TaskInput,
  type TaskQueueAPI
} from '@vidbee/task-queue-legacy'
import { appendCappedLog } from '../../compatibility/shared/live-log'
import { buildPendingDownloadItem } from '../../compatibility/shared/utils/pending-download'
import type {
  DownloadItem,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfo,
  VideoInfoCommandResult
} from '../../shared/types'
import { settingsManager } from '../settings.compatibility'
import { scopedLoggers } from '../utils/logger'
import { cancelledPartTargets, deleteCancelledDownloadParts } from './cancelled-download-parts'
import { toSharedSettings } from './command-utils'
import {
  buildDownloadTaskInput,
  canControlDownload,
  type InteractiveStartHost,
  makeDownloadReads,
  makeProfileCommand,
  makeProfileInspection,
  makeProfileMapping,
  startInteractiveDownload
} from './DownloadsControl.driver'
import { hydrateDownloadMetadata } from './download-metadata'
import { makeDownloadQueueHandlers, shouldSurfaceQueuedDownload } from './download-queue-events'
import { galleryDlManager } from './gallery-dl-manager'
import {
  admitProfile,
  cancelAllTasks,
  cancelTask,
  cleanupCancelledTask,
  continueStart,
  downloadSavedProfile,
  prepareTaskInput,
  retryTask,
  startPlaylist
} from './legacy/DownloadsCleanup.entry'
import { applyAutoVideoDownloadPath } from './path-resolver'
import { projectProgressForRenderer, projectTaskForRenderer } from './projection'
import { getSocialProfileManager } from './social-profile-manager'
import { socialSessionManager } from './social-session-manager'
import {
  applyDesktopQueueConcurrency,
  getDesktopFanslyProfiles,
  getDesktopInstagramProfileInspector,
  getDesktopOnlyFansProfiles,
  getDesktopTaskQueue,
  resolveDesktopDownloadDir,
  sourceAdmission,
  startDesktopTaskQueue
} from './task-queue-host'
import { fetchPlaylistInfo, fetchVideoInfo, fetchVideoInfoWithCommand } from './yt-dlp-info'

type DownloadOptions = typeof import('../../shared/types/Desktop.model.js').DownloadOptions.Encoded

const logger = scopedLoggers.download

const sequentialNextByDir = new Map<string, number>()
const sequentialFilenameHost = {
  readSettings: () => settingsManager.getAll(),
  listNames: (dir: string) => fs.readdirSync(dir),
  reserved: (dir: string) => sequentialNextByDir.get(dir),
  commit: (dir: string, next: number) => {
    sequentialNextByDir.set(dir, next + 1)
  }
}

const buildTaskInput = (id: string, options: DownloadOptions): TaskInput =>
  buildDownloadTaskInput(id, options, {
    readSettings: () => settingsManager.getAll(),
    get runtimeSettings() {
      return toSharedSettings
    },
    get resolveKind() {
      return resolveDownloadTaskKind
    },
    get resolveSource() {
      return resolveSocialSource
    },
    parseSocialOptions: (value) => SocialMediaOptionsSchema.parse(value)
  })

/** Share metadata, directory and settings preparation with callers that await queue admission. */
export const prepareDownloadTaskInput = (
  id: string,
  options: DownloadOptions
): Promise<TaskInput> =>
  prepareTaskInput(id, options, {
    get applyPath() {
      return applyAutoVideoDownloadPath
    },
    get hydrate() {
      return hydrateDownloadMetadata
    },
    readSettings: () => settingsManager.getAll(),
    get runtimeSettings() {
      return toSharedSettings
    },
    get resolveKind() {
      return resolveDownloadTaskKind
    },
    get resolveSource() {
      return resolveSocialSource
    },
    parseSocialOptions: (value) => SocialMediaOptionsSchema.parse(value),
    mkdir: (directory) => {
      const fs = require('node:fs') as typeof import('node:fs')
      fs.mkdirSync(directory, { recursive: true })
    },
    warn: (message, original) => logger.warn(message, original)
  })

class DownloadFacade extends EventEmitter {
  openSocialProfileLogin(url: string) {
    return socialSessionManager.open(url)
  }

  getSocialProfile(url: string) {
    return getSocialProfileManager().get(url)
  }

  listSocialProfiles() {
    return getSocialProfileManager().list()
  }

  mapSocialProfile(url: string, category: string) {
    return makeProfileMapping({
      readSettings: () => settingsManager.getAll(),
      get runtimeSettings() {
        return toSharedSettings
      },
      acquire: () => {
        const manager = getSocialProfileManager()
        return manager.map.bind(manager)
      }
    }).run(url, category)
  }

  stopSocialProfile(url: string) {
    return getSocialProfileManager().stop(url)
  }

  downloadSocialProfileItems(url: string, category: string, ids: string[], destination?: string) {
    return downloadSavedProfile(
      { url, category, ids, destination },
      {
        getProfile: (profileUrl) => getSocialProfileManager().get(profileUrl),
        uuid: () => randomUUID(),
        restore: () => this.subscribeOnce(),
        start: () => startDesktopTaskQueue(),
        acquireAdd: () => {
          const queue = this.queue
          return queue.add.bind(queue)
        },
        buildInput: buildTaskInput,
        runtimeSettings: () => toSharedSettings(settingsManager.getAll()),
        priority: PRIORITY_USER
      },
      () => this.downloadSocialMedia.bind(this)
    )
  }

  inspectSocialMedia(url: string) {
    return previewSocialMedia(
      url,
      {
        admission: sourceAdmission,
        resolveBinaryPath: () => galleryDlManager.getPath(),
        resolveExtraArgs: (settings, sourceUrl) =>
          galleryDlManager.getRuntimeArgs(settings, sourceUrl)
      },
      toSharedSettings(settingsManager.getAll())
    )
  }

  downloadSocialMedia(
    request: SocialMediaDownloadRequest,
    batch?: { id: string; title: string; order: number }
  ) {
    return admitProfile(
      'Downloads.downloadSocialMedia',
      () => this.subscribeOnce(),
      () => startDesktopTaskQueue(),
      () =>
        downloadSocialMedia(
          this.queue,
          {
            ...request,
            settings: toSharedSettings(settingsManager.getAll())
          },
          batch
        )
    )
  }

  private subscribed = false
  /** Capped live yt-dlp output per active task. Callers that need the full tail read `queue.getTaskLog`. */
  private readonly logBuffers = new Map<string, string>()
  /** Starts that have been shown in the list but are still hydrating metadata. */
  private readonly pendingStarts = new Map<
    string,
    { cancelled: boolean; identity: string | null }
  >()

  /** Primitive access to the existing pending owner for the strict download service. */
  getPendingStart(id: string) {
    return this.pendingStarts.get(id)
  }

  /** Remove a pending registration from the existing owner. */
  deletePendingStart(id: string): void {
    this.pendingStarts.delete(id)
  }

  /** Snapshot pending IDs in insertion order. */
  pendingStartIds(): string[] {
    return [...this.pendingStarts.keys()]
  }

  private get queue(): TaskQueueAPI {
    return getDesktopTaskQueue()
  }

  private subscribeOnce(): void {
    if (this.subscribed) {
      return
    }
    this.subscribed = true
    const queue = this.queue
    const handlers = makeDownloadQueueHandlers({
      getTask: (id) => queue.get(id),
      isLibrary: (kind) => isLibraryTaskKind(kind),
      projectTask: (task) => projectTaskForRenderer(task),
      projectProgress: (task) => projectProgressForRenderer(task),
      surfaceQueued: (from) => shouldSurfaceQueuedDownload(from),
      deleteLog: (id) => {
        this.logBuffers.delete(id)
      },
      getLog: (id) => this.logBuffers.get(id),
      setLog: (id, value) => {
        this.logBuffers.set(id, value)
      },
      appendLog: (previous, chunk) => appendCappedLog(previous, chunk),
      cleanup: (task) => this.removeCancelledPartialFiles(task),
      removed: (id) => {
        this.emit('download-removed', id)
      },
      updated: (id, item) => {
        this.emit('download-updated', id, item)
      },
      queued: (item) => {
        this.emit('download-queued', item)
      },
      started: (id) => {
        this.emit('download-started', id)
      },
      completed: (id) => {
        this.emit('download-completed', id)
      },
      failed: (id, error) => {
        this.emit('download-error', id, error)
      },
      cancelled: (id) => {
        this.emit('download-cancelled', id)
      },
      progress: (id, progress) => {
        this.emit('download-progress', id, progress)
      },
      log: (id, chunk) => {
        this.emit('download-log', id, chunk)
      }
    })
    queue.on('task-removed', handlers.removed)
    queue.on('snapshot-changed', handlers.snapshot)
    queue.on('transition', handlers.transition)
    queue.on('progress', handlers.progress)
    queue.on('log', handlers.log)
  }

  // ───────────── Stateless metadata ─────────────

  resolveUrl(url: string): Promise<string> {
    return expandTikTokShortLink(url)
  }

  getVideoInfo(url: string): Promise<VideoInfo> {
    return fetchVideoInfo(url)
  }

  getVideoInfoWithCommand(url: string): Promise<VideoInfoCommandResult> {
    return fetchVideoInfoWithCommand(url)
  }

  getPlaylistInfo(url: string): Promise<PlaylistInfo> {
    return fetchPlaylistInfo(url)
  }

  fanslyProfileCommand(input: OnlyFansCommand) {
    return makeProfileCommand({
      acquire: () => {
        const provider = getDesktopFanslyProfiles()
        return provider.command.bind(provider)
      },
      parse: (value: OnlyFansCommand) => FanslyCommandSchema.parse(value)
    }).run(input)
  }
  listFanslyProfiles() {
    return getDesktopFanslyProfiles().list()
  }
  downloadFanslyProfile(input: OnlyFansDownload) {
    return admitProfile(
      'Downloads.downloadFanslyProfile',
      () => this.subscribeOnce(),
      () => startDesktopTaskQueue(),
      () => getDesktopFanslyProfiles().enqueue(this.queue, input)
    )
  }

  onlyFansProfileCommand(input: OnlyFansCommand) {
    return makeProfileCommand({
      acquire: () => {
        const provider = getDesktopOnlyFansProfiles()
        return provider.command.bind(provider)
      },
      parse: (value: OnlyFansCommand) => value
    }).run(input)
  }

  listOnlyFansProfiles() {
    return getDesktopOnlyFansProfiles().list()
  }

  downloadOnlyFansProfile(input: OnlyFansDownload) {
    return admitProfile(
      'Downloads.downloadOnlyFansProfile',
      () => this.subscribeOnce(),
      () => startDesktopTaskQueue(),
      () => getDesktopOnlyFansProfiles().enqueue(this.queue, input)
    )
  }

  listInstagramProfiles() {
    return getDesktopInstagramProfileInspector().list()
  }

  cancelInstagramProfileMapping(url: string): boolean {
    return getDesktopInstagramProfileInspector().cancel(url)
  }

  inspectInstagramProfile(
    url: string,
    categories?: InstagramProfileCategory[]
  ): Promise<InstagramProfileInspection> {
    return makeProfileInspection({
      readSettings: () => settingsManager.getAll(),
      get runtimeSettings() {
        return toSharedSettings
      },
      acquire: () => {
        const inspector = getDesktopInstagramProfileInspector()
        return inspector.inspect.bind(inspector)
      }
    }).run(url, categories)
  }

  // ───────────── Queue control ─────────────

  /** Reject duplicate requests before displaying or hydrating another pending download. */
  startDownload(id: string, options: DownloadOptions): boolean {
    return startInteractiveDownload(id, options, this.interactiveStartHost())
  }

  /** Borrow the existing queue, pending state and continuation for strict Start admission. */
  interactiveStartHost(): InteractiveStartHost<DownloadOptions> {
    return {
      restore: () => this.subscribeOnce(),
      build: buildTaskInput,
      identity: (input) => downloadIdentity(input),
      taskExists: (taskId) => Boolean(this.queue.get(taskId)),
      duplicateExists: (taskInput) => Boolean(this.queue.findDuplicateDownload(taskInput)),
      pendingExists: (taskId) => this.pendingStarts.has(taskId),
      pendingIdentities: () => [...this.pendingStarts.values()],
      queued: (id, options) => {
        this.emit('download-queued', buildPendingDownloadItem(id, options))
      },
      register: (id, pending) => {
        this.pendingStarts.set(id, pending)
      },
      continue: (id, options, pending) => {
        void continueStart(id, options, {
          ...sequentialFilenameHost,
          get priority() {
            return PRIORITY_USER
          },
          get applyPath() {
            return applyAutoVideoDownloadPath
          },
          get hydrate() {
            return hydrateDownloadMetadata
          },
          get runtimeSettings() {
            return toSharedSettings
          },
          get resolveKind() {
            return resolveDownloadTaskKind
          },
          get resolveSource() {
            return resolveSocialSource
          },
          parseSocialOptions: (value) => SocialMediaOptionsSchema.parse(value),
          mkdir: (directory) => {
            const fs = require('node:fs') as typeof import('node:fs')
            fs.mkdirSync(directory, { recursive: true })
          },
          warn: (message, original) => logger.warn(message, original),
          acquireAdd: () => {
            const queue = this.queue
            return queue.add.bind(queue)
          },
          cancel: (taskId) => this.queue.cancel(taskId, 'user'),
          cancelled: () => pending.cancelled,
          error: (message, original) => logger.error(message, original),
          emitError: (taskId, error) => {
            this.emit('download-error', taskId, error)
          },
          emitRemoved: (taskId) => {
            this.emit('download-removed', taskId)
          },
          expand: (url) => expandTikTokShortLink(url),
          startQueue: () => startDesktopTaskQueue(),
          finalize: () => {
            if (this.pendingStarts.get(id) === pending) {
              this.pendingStarts.delete(id)
            }
          }
        })
      }
    }
  }

  /**
   * Remove yt-dlp partials for a cancelled task. Paused tasks never reach this path.
   *
   * @param task Cancelled download task.
   */
  private removeCancelledPartialFiles(task: Task): Promise<void> {
    const facade = this
    return cleanupCancelledTask(task, {
      get getTaskLog() {
        const queue = facade.queue
        return queue.getTaskLog.bind(queue)
      },
      get targets() {
        return cancelledPartTargets
      },
      get deleteParts() {
        return deleteCancelledDownloadParts
      },
      warn: (message, original) => logger.warn(message, original)
    })
  }

  /**
   * Cancel a download and acknowledge it only after the terminal state is durable.
   *
   * @param id Download / task id.
   * @returns Whether the task existed and its cancellation was persisted.
   */
  cancelDownload(id: string): Promise<boolean> {
    const owner = this
    return cancelTask(id, {
      restore: () => owner.subscribeOnce(),
      pending: (id) => owner.pendingStarts.get(id),
      deletePending: (id) => {
        owner.pendingStarts.delete(id)
      },
      emitCancelled: (id) => {
        owner.emit('download-cancelled', id)
      },
      get getTask() {
        const queue = owner.queue
        return queue.get.bind(queue)
      },
      get cancel() {
        const queue = owner.queue
        return queue.cancel.bind(queue)
      },
      error: (message, original) => logger.error(message, original)
    })
  }

  /** Cancel the current queue snapshot, including starts not yet persisted. */
  cancelAllDownloads(): Promise<{ cancelled: number; failed: number }> {
    const owner = this
    return cancelAllTasks(
      {
        active: () => owner.getActiveDownloads(),
        pendingIds: () => [...owner.pendingStarts.keys()],
        get getTask() {
          const queue = owner.queue
          return queue.get.bind(queue)
        }
      },
      (id) => owner.cancelDownload(id)
    )
  }

  /**
   * Pause a queued or in-flight download without removing the row.
   *
   * @param id Download / task id.
   * @returns false when the id is not in the queue.
   */
  pauseDownload(id: string): boolean {
    if (!canControlDownload(id, this.controls())) {
      return false
    }
    void this.queue.pause(id, 'user').catch((err) => {
      logger.error('download-facade: pauseDownload failed', err)
    })
    return true
  }

  /** Resume a paused task with the same synchronous acknowledgement. */
  resumeDownload(id: string): boolean {
    if (!canControlDownload(id, this.controls())) {
      return false
    }
    void this.queue.resume(id).catch((err) => {
      logger.error('download-facade: resumeDownload failed', err)
    })
    return true
  }

  /** Retry using the shared strict control owner. */
  retryDownload(id: string): Promise<boolean> {
    return retryTask(id, this.controls())
  }

  private controls() {
    const owner = this
    return {
      restore: () => owner.subscribeOnce(),
      completedSocial: (task: Readonly<Task> | undefined) =>
        task?.kind === 'social-media' && task.status === 'completed',
      get getTask() {
        const queue = owner.queue
        return queue.get.bind(queue)
      },
      get pause() {
        const queue = owner.queue
        return queue.pause.bind(queue)
      },
      get resume() {
        const queue = owner.queue
        return queue.resume.bind(queue)
      },
      get start() {
        return startDesktopTaskQueue
      },
      get add() {
        const queue = owner.queue
        return queue.add.bind(queue)
      },
      get retry() {
        const queue = owner.queue
        return queue.retryManual.bind(queue)
      },
      settings: () => toSharedSettings(settingsManager.getAll()),
      error: (message: string, original: unknown) => logger.error(message, original)
    }
  }

  startPlaylistDownload(options: PlaylistDownloadOptions): Promise<PlaylistDownloadResult> {
    return startPlaylist(options, {
      restore: () => this.subscribeOnce(),
      start: () => startDesktopTaskQueue(),
      acquireFetch: () => this.getPlaylistInfo.bind(this),
      now: () => Date.now(),
      random: () => Math.random(),
      readSettings: () => settingsManager.getAll(),
      joinPath: (...parts) => path.join(...parts),
      mkdir: (directory) => fs.mkdirSync(directory, { recursive: true }),
      warn: (message, original) => logger.warn(message, original),
      error: (message, original) => logger.error(message, original),
      acquireAdd: () => {
        const queue = this.queue
        return queue.add.bind(queue)
      },
      runtimeSettings: toSharedSettings,
      priority: PRIORITY_USER
    })
  }

  startInstagramProfileDownload(
    input: InstagramProfileDownloadInput
  ): Promise<InstagramProfileDownloadResult> {
    return admitProfile(
      'Downloads.startInstagramProfileDownload',
      () => this.subscribeOnce(),
      () => startDesktopTaskQueue(),
      () => {
        const settings = toSharedSettings(settingsManager.getAll())
        return enqueueInstagramProfileDownload({
          queue: this.queue,
          inspector: getDesktopInstagramProfileInspector(),
          input: {
            ...input,
            settings
          },
          defaultDownloadDir: resolveDesktopDownloadDir()
        })
      }
    )
  }

  // ───────────── Read-only ─────────────

  private reads() {
    return makeDownloadReads<DownloadItem>({
      stats: () => this.queue.stats(),
      list: (options) => this.queue.list(options),
      isLibrary: (kind) => isLibraryTaskKind(kind),
      project: (task) => projectTaskForRenderer(task),
      applyConcurrency: () => applyDesktopQueueConcurrency(),
      debug: (message, details) => logger.debug(message, details)
    })
  }

  getQueueStatus(): { active: number; pending: number } {
    return this.reads().getQueueStatus()
  }

  getActiveDownloads(): DownloadItem[] {
    return this.reads().getActiveDownloads()
  }

  // ───────────── Lifecycle (no-ops; the kernel handles persistence + recovery) ─────────────

  restoreActiveDownloads(): void {
    // TaskQueueAPI.start() already replays in-flight tasks into paused('crash-recovery');
    // explicit restore is unnecessary now.
    this.subscribeOnce()
  }

  flushDownloadSession(): void {
    // SqlitePersistAdapter writes synchronously on transition; nothing to flush.
  }

  /**
   * Refresh scheduler caps after a download-concurrency setting change.
   *
   * @param max Requested download cap; ignored when not a positive number.
   */
  updateMaxConcurrent(max: number): void {
    this.reads().updateMaxConcurrent(max)
  }

  /**
   * Legacy `updateDownloadInfo` patched renderer-side fields on a task. The
   * kernel doesn't expose a way to patch `task.input.options` after add, so
   * the call is dropped with a debug log.
   */
  updateDownloadInfo(id: string, updates: Partial<DownloadItem>): void {
    this.reads().updateDownloadInfo(id, updates)
  }
}

export const downloadEngine = new DownloadFacade()
