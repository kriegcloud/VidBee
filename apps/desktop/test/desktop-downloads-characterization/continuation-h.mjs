import assert from 'node:assert/strict'
import { deferred, lib, loader, mutation, outcome, turns } from './continuation-harness.mjs'
import { recordConsumerError, rememberOriginalError } from './fix1-errors.mjs'

export function hostHarness(mutant, mode, settingsRead, pathRead) {
  const trace = [],
    gate = deferred()
  let attempts = 0,
    queues = 0,
    borrowed = 0,
    queueOptions,
    profileOptions,
    inspectorOptions
  class Generic {
    constructor(options) {
      this.options = options
    }
  }
  class Profile {
    constructor() {
      trace.push(['profile-construct'])
    }
    async stop() {
      trace.push(['profile-stop'])
    }
  }
  class Queue {
    constructor(options) {
      queues++
      assert.equal(queues, 1, 'Desktop must construct one queue owner')
      queueOptions = options
      trace.push(['queue-construct', options.maxConcurrency, options.persist.kind])
    }
    async start() {
      trace.push(['start', ++attempts])
      await gate.promise
      if (mode === 'retry' && attempts === 1) {
        throw rememberOriginalError(new Error('startup sentinel'))
      }
    }
    async stop() {
      trace.push(['stop'])
    }
    async setMaxPerGroup(...a) {
      trace.push(['group', ...a])
    }
    list() {
      return { tasks: [], nextCursor: null }
    }
  }
  const sqlite = { exec: () => trace.push(['ddl']), prepare: () => ({ get: () => ({ n: 7 }) }) }
  const capture = {
    BrowserCaptureExecutor: Generic,
    DrmFallbackExecutor: Generic,
    OnlyFansBrowserExecutor: Generic,
    OnlyFansProfiles: Profile,
    FanslyProfiles: Profile
  }
  const downloads = {
    GalleryDlExecutor: Generic,
    HostRoutingExecutor: Generic,
    YtDlpExecutor: Generic,
    InstagramProfileInspector: class {
      constructor(options) {
        inspectorOptions = options
      }
      async stop() {
        trace.push(['instagram-stop'])
      }
    },
    restoreInstagramProfileGroupCaps: async () => trace.push(['restore', 'instagram']),
    restoreBrowserCaptureGroupCap: async () => trace.push(['restore', 'capture'])
  }
  const transcription = {
    TranscriptionExecutor: Generic,
    nodeBinaryName: () => 'node',
    resolveBundledNodePath: () => '/fixture/node',
    mergeLegacyTaskQueueDb: () => ({ merged: false }),
    applyTranscriptionConcurrency: (options) =>
      trace.push([
        'transcription-caps',
        options.maxConcurrentDownloads,
        options.maxConcurrentTranscriptions
      ])
  }
  const load = loader(
    {
      electron: {
        app: {
          getPath: (key) => {
            pathRead?.(key)
            return `/fixture/${key}`
          }
        },
        powerSaveBlocker: {}
      },
      'node:fs': { statSync: () => ({ isDirectory: () => false }) },
      '@vidbee/browser-capture-legacy': capture,
      '@vidbee/browser-capture-legacy/fansly-profile': capture,
      '@vidbee/browser-capture-legacy/onlyfans-profile': capture,
      '@vidbee/db/legacy/task-queue': { TASK_QUEUE_DDL_V1: 'task DDL' },
      '@vidbee/db/legacy/transcripts': { TRANSCRIPT_DDL_V1: 'transcript DDL' },
      '@vidbee/downloader-core-legacy': downloads,
      '@vidbee/downloader-core-legacy/social-media-service': {
        restoreSocialMediaGroupCaps: async () => trace.push(['restore', 'social'])
      },
      '@vidbee/task-queue-legacy': {
        TaskQueueAPI: Queue,
        ExecutorRouter: Generic,
        MemoryPersistAdapter: class {
          kind = 'memory'
        },
        SqlitePersistAdapter: class {
          kind = 'sqlite'
          constructor(options) {
            borrowed++
            trace.push(['borrowed', options.db === sqlite, options.ownsConnection])
          }
        }
      },
      '@vidbee/transcription-legacy': transcription,
      '../settings.compatibility': {
        settingsManager: {
          get: (key) => {
            if (settingsRead) {
              return settingsRead(key)
            }
            return key === 'downloadPath'
              ? ' /fixture/downloads '
              : key === 'maxConcurrentDownloads'
                ? 3
                : 2
          }
        }
      },
      '../utils/logger': {
        scopedLoggers: {
          engine: {
            info: (message) => trace.push(['info', message]),
            warn: (message) => trace.push(['warn', message])
          }
        }
      },
      './database': {
        getDatabaseConnection: () => {
          trace.push(['database'])
          if (mode === 'memory') {
            throw rememberOriginalError(new Error('database sentinel'))
          }
          return { sqlite, path: '/fixture/db' }
        }
      },
      './ffmpeg-manager': { ffmpegManager: { getPath: () => '/fixture/ffmpeg' } },
      './ytdlp-manager': { ytdlpManager: {} },
      './gallery-dl-manager': {},
      './asr-model-executor': { AsrModelExecutor: Generic },
      './media-transform-executor': { MediaTransformExecutor: Generic },
      './subtitle-download-executor': { SubtitleDownloadExecutor: Generic },
      './browser-capture-sidecar-path': {},
      './bundled-resources-path': { resolveBundledResourcesPath: () => '/fixture/resources' },
      './cloud-transcription': {},
      './extension-cookies': {},
      './download-power-save': {
        startDownloadPowerSaveGuard: () => {
          trace.push(['power-start'])
          return () => trace.push(['power-stop'])
        }
      },
      './queue-ref': {
        setDesktopTaskQueueRef: (queue) => trace.push(['queue-ref', queue instanceof Queue])
      },
      './transcript-host': {
        getTranscriptStore: () => ({}),
        getModelManager: () => ({ modelsDir: '/fixture/models' }),
        resolveTranscriptionWorkerScript: () => '/fixture/worker',
        resolveTranscriptionBackend: () => 'cpu',
        stopAutoTranscription: () => trace.push(['auto-stop'])
      }
    },
    mutant
  )
  const api = load(`${lib}task-queue-host.ts`)
  return {
    api,
    load,
    trace,
    gate,
    get queueOptions() {
      return queueOptions
    },
    get counts() {
      return { queues, borrowed }
    },
    get inspectorOptions() {
      return inspectorOptions
    },
    captureProfile: () => loadWithProfile()
  }
  function loadWithProfile() {
    const profileLoad = loader(
      {
        electron: { app: { getPath: () => '/fixture/profile' } },
        '@vidbee/downloader-core-legacy/social-profile-manager': {
          SocialProfileManager: class {
            constructor(options) {
              profileOptions = options
            }
          }
        },
        './task-queue-host': api,
        './gallery-dl-manager': {},
        './ytdlp-manager': {}
      },
      mutant
    )
    profileLoad(`${lib}social-profile-manager.ts`).getSocialProfileManager()
    return profileOptions
  }
}
export const hCases = {
  async 'H/lazy-singleton-start-retry-stop-borrowed'(mutant) {
    const rows = []
    for (const mode of ['persistent', 'memory', 'retry']) {
      const h = hostHarness(mutant, mode)
      h.trace.push(['before-queue', h.counts])
      const first = h.api.getDesktopTaskQueue(),
        second = h.api.getDesktopTaskQueue()
      assert.equal(first, second)
      const controller = new AbortController()
      let ready = false
      const waiting = h.api.waitForDesktopTaskQueueReady(controller.signal).then(() => {
        ready = true
      })
      const start = h.api.startDesktopTaskQueue(),
        overlap = h.api.startDesktopTaskQueue()
      h.trace.push(['shared-start', start === overlap, ready])
      h.gate.resolve()
      const result = await outcome(start)
      await outcome(overlap)
      if (mode === 'retry') {
        h.trace.push(['failed-ready', ready])
        await h.api.startDesktopTaskQueue()
      }
      await waiting
      await h.api.stopDesktopTaskQueue()
      h.trace.push(['retained-after-stop', h.api.getDesktopTaskQueue() === first])
      await h.api.stopDesktopTaskQueue()
      rows.push({
        mode,
        result,
        counts: h.counts,
        persistent: h.api.isDesktopTaskQueuePersistent(),
        path: h.api.getDesktopTaskQueueDbPath(),
        trace: h.trace
      })
    }
    return rows
  },
  async 'H/shared-source-admission'(mutant) {
    const h = hostHarness(mutant, 'persistent')
    h.api.getDesktopTaskQueue()
    h.api.getDesktopInstagramProfileInspector()
    const profile = h.captureProfile()
    assert.equal(
      profile.runtime.admission,
      h.api.sourceAdmission,
      'Social mapping uses shared admission'
    )
    assert.equal(
      h.queueOptions.admission,
      h.api.sourceAdmission,
      'Queue must borrow the one existing admission'
    )
    assert.equal(
      h.inspectorOptions.admission,
      h.api.sourceAdmission,
      'Profile inspector must borrow the same admission'
    )
    const release = h.api.sourceAdmission.tryAcquire('https://x.com/owner/status/1')
    assert(release)
    let granted = false
    const pending = h.queueOptions.admission
      .acquire('https://x.com/owner/status/2')
      .then((unlock) => {
        granted = true
        return unlock
      })
    await turns()
    h.trace.push(['queue-held-by-profile', granted])
    release()
    const unlock = await pending
    h.trace.push(['queue-granted', granted])
    unlock()
    return { counts: h.counts, trace: h.trace }
  }
}
export const hMutations = [
  mutation(
    'H/lazy-singleton-start-retry-stop-borrowed',
    `${lib}task-queue-host.ts`,
    'if (taskQueueInstance) {',
    'if (false) {',
    'allocate duplicate queue owner'
  ),
  mutation(
    'H/shared-source-admission',
    `${lib}task-queue-host.ts`,
    'admission: sourceAdmission,\n    persist: adapter',
    'admission: new SourceAdmission(),\n    persist: adapter',
    'allocate separate queue admission owner'
  )
]
hCases['H/database-single-owner-migration-retry'] = (mutant) => {
  const rows = []
  for (const mode of [
    'success',
    'migration-fails-once',
    'pragma-fails-once',
    'drizzle-fails-once'
  ]) {
    const trace = [],
      handles = []
    let migration = 0,
      pragmas = 0,
      drizzles = 0
    class Database {
      constructor(...args) {
        handles.push(this)
        trace.push(['open', ...args])
      }
      pragma(value) {
        trace.push(['pragma', value])
        if (mode === 'pragma-fails-once' && ++pragmas === 1) {
          throw rememberOriginalError(new Error('pragma sentinel'))
        }
      }
    }
    const load = loader(
        {
          'better-sqlite3': Database,
          'drizzle-orm/better-sqlite3': {
            drizzle: ({ client }) => {
              trace.push(['drizzle', handles.indexOf(client)])
              if (mode === 'drizzle-fails-once' && ++drizzles === 1) {
                throw rememberOriginalError(new Error('drizzle sentinel'))
              }
              return { client }
            }
          },
          '../logging/ElectronLog.driver': {
            electronLog: { scope: () => ({ info: (...args) => trace.push(['log', ...args]) }) }
          },
          './database/migrate': {
            runMigrations: (db) => {
              trace.push(['migrate', handles.indexOf(db.client)])
              if (mode === 'migration-fails-once' && ++migration === 1) {
                throw rememberOriginalError(new Error('migration sentinel'))
              }
            }
          },
          './database-path': { getDatabaseFilePath: () => '/fixture/db.sqlite' }
        },
        mutant
      ),
      api = load(`${lib}database.ts`),
      results = []
    for (let i = 0; i < 3; i++) {
      try {
        const connection = api.getDatabaseConnection()
        results.push({
          path: connection.path,
          handle: handles.indexOf(connection.sqlite),
          matching: connection.db.client === connection.sqlite
        })
      } catch (error) {
        recordConsumerError(error)
        results.push({ error: error.message })
      }
    }
    rows.push({ mode, results, trace, handles: handles.length })
  }
  return rows
}
hMutations.push(
  mutation(
    'H/database-single-owner-migration-retry',
    `${lib}database.ts`,
    'if (connection) {',
    'if (false) {',
    'duplicate database owner'
  )
)
