import { downloadsActivation } from './legacy/DownloadsActivationRegistry'
/**
 * Desktop host for @vidbee/task-queue-legacy (NEX-131, A1 artifact).
 *
 * Owns the single TaskQueueAPI instance the renderer (via the
 * `download-facade.ts` event emitter and IPC services) and the loopback
 * automation surface (`local-api.ts` /automation/v1/*) forward into.
 * SQLite-backed by default so crash recovery works per design §11.
 *
 * After the legacy stack removal (NEX-131 wrap-up), this is the only path
 * that owns yt-dlp execution / queue state / history persistence on the
 * desktop. The `historyManager` and `downloadEngine` exports are thin
 * facades over this API.
 */

import { EventEmitter, once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserCaptureExecutor, DrmFallbackExecutor } from '@vidbee/browser-capture-legacy'
import { FanslyProfiles } from '@vidbee/browser-capture-legacy/fansly-profile'
import {
  OnlyFansBrowserExecutor,
  OnlyFansProfiles
} from '@vidbee/browser-capture-legacy/onlyfans-profile'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/legacy/task-queue'
import { TRANSCRIPT_DDL_V1 } from '@vidbee/db/legacy/transcripts'
import type { YtDlpTaskOptions } from '@vidbee/downloader-core'
import {
  GalleryDlExecutor,
  HostRoutingExecutor,
  InstagramProfileInspector,
  restoreBrowserCaptureGroupCap,
  restoreInstagramProfileGroupCaps,
  YtDlpExecutor
} from '@vidbee/downloader-core-legacy'
import { restoreSocialMediaGroupCaps } from '@vidbee/downloader-core-legacy/social-media-service'
import {
  ExecutorRouter,
  MemoryPersistAdapter,
  SqlitePersistAdapter,
  TaskQueueAPI
} from '@vidbee/task-queue-legacy'
import { SourceAdmission } from '@vidbee/task-queue-legacy/source-admission'
import {
  applyTranscriptionConcurrency,
  mergeLegacyTaskQueueDb,
  nodeBinaryName,
  resolveBundledNodePath,
  TranscriptionExecutor
} from '@vidbee/transcription-legacy'
import { app, powerSaveBlocker } from 'electron'
import { settingsManager } from '../settings.compatibility'
import { scopedLoggers } from '../utils/logger'
import { AsrModelExecutor } from './asr-model-executor'
import { resolveBrowserCaptureSidecarScript } from './browser-capture-sidecar-path'
import { resolveBundledResourcesPath } from './bundled-resources-path'
import { runDesktopCloudTranscription } from './cloud-transcription'
import { getDatabaseConnection } from './database'
import { startDownloadPowerSaveGuard } from './download-power-save'
import { applyExtensionCookieSettings } from './extension-cookies'
import { ffmpegManager } from './ffmpeg-manager'
import { galleryDlManager } from './gallery-dl-manager'
import { MediaTransformExecutor } from './media-transform-executor'
import { setDesktopTaskQueueRef } from './queue-ref'
import { SubtitleDownloadExecutor } from './subtitle-download-executor'
import {
  broadcastTranscriptForDownload,
  broadcastTranscriptPartials,
  getModelManager,
  getTranscriptStore,
  resolveTranscriptionBackend,
  resolveTranscriptionGpuKinds,
  resolveTranscriptionWorkerScript,
  stopAutoTranscription
} from './transcript-host'
import { ytdlpManager } from './ytdlp-manager'

const LEGACY_TASK_QUEUE_DB_NAME = 'task-queue.db'

export const resolveDesktopDownloadDir = (): string => {
  if (downloadsActivation) {
    return downloadsActivation.queue.resolveDesktopDownloadDir()
  }
  const fromSettings = settingsManager.get('downloadPath') as string | undefined
  if (fromSettings && typeof fromSettings === 'string' && fromSettings.trim().length > 0) {
    return fromSettings
  }
  return path.join(app.getPath('downloads'), 'VidBee')
}

const resolveLegacyTaskQueueDbPath = (): string => {
  const userData = app.getPath('userData')
  return path.join(userData, '.vidbee', LEGACY_TASK_QUEUE_DB_NAME)
}

const resolveYtDlpPath = (): string => ytdlpManager.getPath()

export const sourceAdmission = new SourceAdmission()

const resolveFfmpegLocation = (): string | undefined => {
  try {
    const binaryPath = ffmpegManager.getPath()
    if (!binaryPath) {
      return undefined
    }
    return fs.statSync(binaryPath).isDirectory() ? binaryPath : path.dirname(binaryPath)
  } catch {
    return undefined
  }
}

let taskQueueInstance: TaskQueueAPI | null = null
let started = false
let starting: Promise<void> | undefined
const queueLifecycle = new EventEmitter()
let dbPath: string | null = null
let persistent = false
let stopPowerSaveGuard: (() => void) | null = null

const buildDownloadExecutor = (): OnlyFansBrowserExecutor => {
  const ytDlp = new YtDlpExecutor({
    resolveYtDlpPath,
    resolveFfmpegLocation,
    defaultDownloadDir: resolveDesktopDownloadDir(),
    extraArgs: () => ytdlpManager.getJsRuntimeArgs?.() ?? [],
    prepareSettings: (input) =>
      applyExtensionCookieSettings(
        input.url,
        (input.options as YtDlpTaskOptions | undefined)?.settings
      )
  })
  const galleryDl = new GalleryDlExecutor({
    resolveBinaryPath: () => galleryDlManager.getPath(),
    resolveExtraArgs: (settings, url) => galleryDlManager.getRuntimeArgs(settings, url),
    resolveFfmpegLocation,
    defaultDownloadDir: resolveDesktopDownloadDir()
  })
  const capture = new BrowserCaptureExecutor({
    resolveSidecarScript: () =>
      resolveBrowserCaptureSidecarScript(path.dirname(fileURLToPath(import.meta.url))),
    resolveFfmpegPath: () => ffmpegManager.getPath(),
    defaultDownloadDir: resolveDesktopDownloadDir()
  })
  return new OnlyFansBrowserExecutor(
    getDesktopOnlyFansProfiles(),
    new OnlyFansBrowserExecutor(
      getDesktopFanslyProfiles(),
      new HostRoutingExecutor(new DrmFallbackExecutor(ytDlp, capture), galleryDl),
      resolveDesktopDownloadDir
    ),
    resolveDesktopDownloadDir
  )
}

let fanslyProfiles: FanslyProfiles | null = null
export const getDesktopFanslyProfiles = (): FanslyProfiles => {
  fanslyProfiles ??= new FanslyProfiles(
    path.join(app.getPath('userData'), 'fansly-profiles'),
    resolveDesktopDownloadDir
  )
  return fanslyProfiles
}

let onlyFansProfiles: OnlyFansProfiles | null = null
export const getDesktopOnlyFansProfiles = (): OnlyFansProfiles => {
  onlyFansProfiles ??= new OnlyFansProfiles(
    path.join(app.getPath('userData'), 'onlyfans-profiles'),
    resolveDesktopDownloadDir
  )
  return onlyFansProfiles
}

let instagramProfileInspector: InstagramProfileInspector | null = null

export const stopDesktopInstagramProfileMappings = async (): Promise<void> => {
  await instagramProfileInspector?.stop()
  await onlyFansProfiles?.stop()
  await fanslyProfiles?.stop()
}

export const getDesktopInstagramProfileInspector = (): InstagramProfileInspector => {
  if (!instagramProfileInspector) {
    instagramProfileInspector = new InstagramProfileInspector({
      completedDownloads: () => {
        const completed: { url: string; category: string; assetCount: number }[] = []
        let cursor: string | null = null
        do {
          const page = getDesktopTaskQueue().list({ limit: 200, cursor })
          for (const task of page.tasks) {
            const options = task.input.options
            if (
              task.status === 'completed' &&
              typeof options?.batchCategory === 'string' &&
              typeof options?.expectedAssetCount === 'number'
            ) {
              completed.push({
                url: task.input.url,
                category: options.batchCategory,
                assetCount: options.expectedAssetCount
              })
            }
          }
          cursor = page.nextCursor
        } while (cursor)
        return completed
      },
      admission: sourceAdmission,
      storageDir: path.join(app.getPath('userData'), 'instagram-profiles'),
      resolveBinaryPath: () => galleryDlManager.getPath(),
      resolveExtraArgs: (settings) => galleryDlManager.getRuntimeArgs(settings)
    })
  }
  return instagramProfileInspector
}

const buildPersistAdapter = (
  preferPersistent: boolean
): {
  adapter: MemoryPersistAdapter | SqlitePersistAdapter
  persistent: boolean
  dbPath: string | null
} => {
  if (!preferPersistent) {
    return { adapter: new MemoryPersistAdapter(), persistent: false, dbPath: null }
  }
  try {
    const { sqlite, path: unifiedPath } = getDatabaseConnection()
    sqlite.exec(TASK_QUEUE_DDL_V1)
    sqlite.exec(TRANSCRIPT_DDL_V1)
    const Database = require('better-sqlite3') as typeof import('better-sqlite3')
    const merged = mergeLegacyTaskQueueDb({
      target: sqlite,
      legacyPath: resolveLegacyTaskQueueDbPath(),
      openLegacy: (legacyPath) => new Database(legacyPath, { timeout: 5000, fileMustExist: true })
    })
    if (merged.merged) {
      scopedLoggers.engine.info(
        `task-queue-host: merged ${merged.tasksCopied} tasks from task-queue.db into vidbee.db`
      )
    }
    return {
      adapter: new SqlitePersistAdapter({
        db: sqlite as unknown as ConstructorParameters<typeof SqlitePersistAdapter>[0]['db'],
        ownsConnection: false
      }),
      persistent: true,
      dbPath: unifiedPath
    }
  } catch (err) {
    scopedLoggers.engine.warn(
      'task-queue-host: SQLite adapter unavailable, falling back to memory:',
      err
    )
    return { adapter: new MemoryPersistAdapter(), persistent: false, dbPath: null }
  }
}

const buildTranscriptionExecutor = (): TranscriptionExecutor => {
  const nodeName = nodeBinaryName()
  const resourcesDir = resolveBundledResourcesPath([`node/${nodeName}`])
  return new TranscriptionExecutor({
    store: getTranscriptStore(),
    workerScript: resolveTranscriptionWorkerScript(),
    modelsDir: getModelManager().modelsDir,
    resolveFfmpegPath: () => ffmpegManager.getPath(),
    backend: resolveTranscriptionBackend(),
    execPath: process.execPath,
    bundledNodePath: resolveBundledNodePath([resourcesDir]),
    workDir: path.join(app.getPath('userData'), 'transcript-work'),
    resolveGpuKinds: resolveTranscriptionGpuKinds,
    runCloud: runDesktopCloudTranscription,
    onPartial: ({ downloadTaskId, segments }) => {
      broadcastTranscriptPartials(downloadTaskId, segments)
    },
    onStage: ({ downloadTaskId }) => {
      // Stage changes only need the stored heads; sidecar scans belong to detail reads.
      broadcastTranscriptForDownload(downloadTaskId)
    }
  })
}

export const getDesktopTaskQueue = (): TaskQueueAPI => {
  if (downloadsActivation) {
    return downloadsActivation.queue.getDesktopTaskQueue()
  }
  if (taskQueueInstance) {
    return taskQueueInstance
  }
  const { adapter, persistent: isPersistent, dbPath: unifiedPath } = buildPersistAdapter(true)
  dbPath = unifiedPath
  persistent = isPersistent
  const executor = new ExecutorRouter({
    defaultExecutor: buildDownloadExecutor(),
    byKind: {
      transcription: buildTranscriptionExecutor(),
      conversion: new MediaTransformExecutor(),
      subtitles: new SubtitleDownloadExecutor(),
      'model-download': new AsrModelExecutor()
    }
  })
  const maxConcurrent = settingsManager.get('maxConcurrentDownloads')
  taskQueueInstance = new TaskQueueAPI({
    admission: sourceAdmission,
    persist: adapter,
    executor,
    maxConcurrency: typeof maxConcurrent === 'number' && maxConcurrent > 0 ? maxConcurrent : 4
  })
  applyDesktopQueueConcurrency()
  setDesktopTaskQueueRef(taskQueueInstance)
  return taskQueueInstance
}

/**
 * Push the current download and transcription concurrency settings into the scheduler.
 */
export const applyDesktopQueueConcurrency = (): void => {
  if (downloadsActivation) {
    downloadsActivation.queue.applyDesktopQueueConcurrency()
    return
  }
  void getDesktopTaskQueue().setMaxPerGroup('conversion', 1)
  void getDesktopTaskQueue().setMaxPerGroup('model-download', 1)
  applyTranscriptionConcurrency({
    queue: getDesktopTaskQueue(),
    maxConcurrentDownloads: settingsManager.get('maxConcurrentDownloads'),
    maxConcurrentTranscriptions: settingsManager.get('maxConcurrentTranscriptions')
  })
}

/** Await the normal application startup without dispatching work before kernel preparation. */
export async function waitForDesktopTaskQueueReady(signal: AbortSignal): Promise<void> {
  if (downloadsActivation) {
    signal.throwIfAborted() // Preserve pre-abort before selected readiness.
    if (!downloadsActivation.queue.retained.started()) {
      await downloadsActivation.queue.retained.ready(signal)
    }
    return
  }
  signal.throwIfAborted()
  if (!started) {
    await once(queueLifecycle, 'ready', { signal })
  }
}

/** Share initialization so concurrent callers cannot observe a partially recovered task index. */
export const startDesktopTaskQueue = (): Promise<void> => {
  if (downloadsActivation) {
    return downloadsActivation.queue.startDesktopTaskQueue()
  }
  if (started) {
    return Promise.resolve()
  }
  starting ??= initializeDesktopTaskQueue().finally(() => {
    starting = undefined
  })
  return starting
}

/** Recover persisted tasks after the application's existing kernel preparation has finished. */
async function initializeDesktopTaskQueue(): Promise<void> {
  const queue = getDesktopTaskQueue()
  await queue.start()
  await restoreInstagramProfileGroupCaps(queue)
  await restoreSocialMediaGroupCaps(queue)
  await restoreBrowserCaptureGroupCap(queue)
  await queue.setMaxPerGroup('onlyfans-browser', 1)
  await queue.setMaxPerGroup('fansly-browser', 1)
  try {
    const { sqlite, path: persistPath } = getDatabaseConnection()
    const taskCount = Number(
      (
        sqlite.prepare('SELECT COUNT(*) AS n FROM tasks').get() as
          | { n: number | bigint }
          | undefined
      )?.n ?? 0
    )
    scopedLoggers.engine.info(
      `task-queue-host: started with ${taskCount} persisted tasks at ${persistPath}`
    )
  } catch {
    scopedLoggers.engine.info('task-queue-host: started and recovered in-flight tasks')
  }
  stopPowerSaveGuard = startDownloadPowerSaveGuard(queue, powerSaveBlocker)
  started = true
  queueLifecycle.emit('ready')
}

export const stopDesktopTaskQueue = async (): Promise<void> => {
  if (downloadsActivation) {
    if (!downloadsActivation.queue.retained.prepareStop()) {
      return
    }
    await downloadsActivation.queue.retained.stopPrepared()
    downloadsActivation.queue.retained.finishStop()
    return
  }
  if (!started) {
    return
  }
  stopPowerSaveGuard?.()
  stopPowerSaveGuard = null
  stopAutoTranscription()
  await taskQueueInstance?.stop()
  started = false
}

export const isDesktopTaskQueuePersistent = (): boolean =>
  downloadsActivation ? downloadsActivation.queue.isDesktopTaskQueuePersistent() : persistent
export const getDesktopTaskQueueDbPath = (): string | null =>
  downloadsActivation ? downloadsActivation.queue.getDesktopTaskQueueDbPath() : dbPath

/** Lend existing raw suppliers without constructing a second legacy queue/router. */
export const desktopQueueActivationSuppliers = () => ({
  oldQueueAcquired: () => taskQueueInstance !== null,
  objects: {
    settings: settingsManager,
    paths: app,
    database: getDatabaseConnection,
    merge: (sqlite: import('better-sqlite3').Database) => {
      const LegacyDatabase: typeof import('better-sqlite3') = require('better-sqlite3')
      return mergeLegacyTaskQueueDb({
        target: sqlite, // Borrow the original shipping supplier.
        legacyPath: resolveLegacyTaskQueueDbPath(), // Borrow the original shipping supplier.
        openLegacy: (file) => new LegacyDatabase(file, { timeout: 5000, fileMustExist: true })
      })
    },
    logger: scopedLoggers.engine,
    stopAutoTranscription,
    blocker: powerSaveBlocker
  },
  admission: sourceAdmission /* lend the original admission */,
  onlyFans: getDesktopOnlyFansProfiles,
  fansly: getDesktopFanslyProfiles,
  instagram: getDesktopInstagramProfileInspector,
  instagramService: (raw: InstagramProfileInspector) => raw.nativeService(),
  executor: () =>
    new ExecutorRouter({
      defaultExecutor: buildDownloadExecutor() /* same executor suppliers */,
      byKind: {
        transcription: buildTranscriptionExecutor(), // Borrow the original shipping supplier.
        conversion: new MediaTransformExecutor(), // Borrow the original shipping supplier.
        subtitles: new SubtitleDownloadExecutor(), // Borrow the original shipping supplier.
        'model-download': new AsrModelExecutor() // Borrow the original shipping supplier.
      }
    }),
  publish: setDesktopTaskQueueRef
})
