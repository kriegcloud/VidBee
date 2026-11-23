import assert from 'node:assert/strict'
import { sourceLoader } from '../../../../scripts/desktop-foundation/source-harness.mjs'
import {
  recordLoggerOverrides,
  recordRejectionError,
  rememberOriginalError
} from './fix1-errors.mjs'

const main = 'apps/desktop/src/main/',
  lib = `${main}lib/`
const quiet = { info() {}, warn() {}, error() {}, debug() {} }
const turns = async () => {
  for (let i = 0; i < 32; i++) {
    await Promise.resolve()
  }
}
const defer = () => {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const makeLoader = (overrides, mutation) =>
  sourceLoader({
    ...recordLoggerOverrides(overrides),
    $transform: (s, f) => (f === mutation?.file ? mutation.apply(s) : s)
  })
export const boundaryCases = {
  async 'C-facade-turns/services-and-decorators'(mutation, recordReads = false) {
    const out = []
    for (const [file, className, ownerKey, ownerName] of [
      ['download', 'DownloadService', '../../lib/download-facade', 'downloadEngine'],
      ['history', 'HistoryService', '../../lib/history-manager', 'historyManager'],
      ['player', 'PlayerService', '../../lib/player-host', 'getPlayerHost'],
      ['thumbnail', 'ThumbnailService', '../../lib/thumbnail-cache', 'thumbnailCache']
    ]) {
      const discover = sourceLoader({
        'electron-ipc-decorator': { IpcService: class {}, IpcMethod: () => () => {} },
        [ownerKey]: {},
        '../../lib/app-icon-menu': {},
        '../../lib/local-poster': {}
      })
      const methods = Object.getOwnPropertyNames(
        discover(`${main}ipc/services/${file}-service.ts`)[className].prototype
      ).filter((k) => k !== 'constructor')
      for (const method of methods) {
        for (const mode of [
          'sync',
          'throw',
          'resolved',
          'rejected',
          'deferred-success',
          'deferred-failure'
        ]) {
          const trace = [],
            handlers = {},
            original = Object.assign(rememberOriginalError(new Error('original host failure')), {
              code: 'EHOST'
            })
          let finish,
            pending,
            RealmPromise,
            turn = 0
          const result = (...args) => {
            trace.push(['host', turn, args])
            if (mode === 'throw') {
              throw original
            }
            if (mode === 'resolved') {
              return RealmPromise.resolve(false)
            }
            if (mode === 'rejected') {
              const rejected = RealmPromise.reject(original)
              rejected.catch(() => {})
              return rejected
            }
            if (mode.startsWith('deferred')) {
              return pending
            }
            return false
          }
          const owner = new Proxy(
            {},
            {
              get: (_target, key) => {
                if (recordReads) {
                  trace.push(['owner-read', turn, String(key)])
                }
                return (...args) => {
                  if (recordReads) {
                    trace.push(['owner-call', turn, String(key)])
                  }
                  return result(...args)
                }
              }
            }
          )
          let load
          load = makeLoader(
            {
              electron: {
                ipcMain: {
                  handle: (name, fn) => {
                    handlers[name] = fn
                  }
                }
              },
              $console: {
                error: (...args) =>
                  trace.push([
                    'console',
                    turn,
                    args.map((v) => (v === original ? '<original>' : v))
                  ])
              },
              [ownerKey]: {
                [ownerName]:
                  ownerName === 'getPlayerHost'
                    ? () => {
                        if (recordReads) {
                          trace.push(['owner-acquire', turn, ownerName])
                        }
                        return owner
                      }
                    : owner
              },
              '../../lib/local-poster': { localPosterCache: owner },
              '../../lib/app-icon-menu': { setAppIconMenuState: result },
              $require: (id) =>
                id === 'electron-ipc-decorator'
                  ? load('node_modules/electron-ipc-decorator/dist/index.js')
                  : undefined
            },
            mutation
          )
          RealmPromise = load.inRealm('Promise')
          pending = new RealmPromise((resolve, reject) => {
            finish = () => (mode === 'deferred-failure' ? reject(original) : resolve(false))
          })
          pending.catch(() => {})
          const Service = load(`${main}ipc/services/${file}-service.ts`)[className]
          const service = new Service()
          assert(service)
          const name = `${Service.groupName}.${method}`
          let settled = false
          const args =
            method === 'getLocalPoster'
              ? [{ filePath: 'fixture' }]
              : method === 'getThumbnailPath'
                ? ['fixture']
                : ['fixture', { value: 1 }, ['id'], '/destination']
          const p = handlers[name]({ sender: 'owned' }, ...args).then(
            (value) => {
              settled = true
              trace.push(['success', turn, value])
            },
            (error) => {
              recordRejectionError(error)
              assert.equal(error, original, `${name} original identity`)
              settled = true
              trace.push(['failure', turn, error.name, error.message, error.code])
            }
          )
          trace.push(['returned', turn])
          for (; turn < 64 && !settled; turn++) {
            if (turn === 12) {
              finish()
            }
            await Promise.resolve()
            trace.push(['turn', turn])
          }
          assert(settled, name)
          await p
          out.push({ name, mode, trace })
        }
      }
    }
    return out
  },
  async 'C-library-import/iteration'(mutation) {
    const trace = [],
      gate = defer(),
      tasks = [],
      queue = {
        list: () => ({ tasks, nextCursor: null }),
        get: (id) => tasks.find((t) => t.id === id),
        importCompleted: async (value) => {
          const task = { id: String(tasks.length + 1), ...value, status: 'completed' }
          tasks.push(task)
          trace.push(['import', value])
          return { id: task.id, created: true }
        }
      }
    const load = makeLoader(
      {
        'node:fs': { existsSync: (p) => !p.includes('missing'), statSync: () => ({ size: 17 }) },
        '@vidbee/task-queue-legacy': { isDownloadTaskKind: () => true },
        '@vidbee/transcription-legacy': {
          enqueueTranscription: (input) => {
            trace.push(['enqueue', input.downloadTaskId, input.sourceFilePath])
            return input.downloadTaskId === '1' ? gate.promise : Promise.resolve()
          }
        },
        './projection': {
          projectTaskForRendererHistory: (task) => {
            trace.push(['project', task.id])
            return { id: task.id }
          }
        }
      },
      mutation
    )
    const promise = load(`${lib}import-local-media.ts`).importLocalMediaFiles({
      queue,
      store: {},
      paths: [
        '/fixture/a.mp4',
        '/fixture/b.wav',
        '/fixture/a.mp4',
        '/fixture/no.txt',
        '/fixture/missing.mp4'
      ]
    })
    await turns()
    trace.push(['held-first-transcript'])
    gate.resolve()
    const result = await promise
    return { result, trace }
  },
  async 'C-files/dialogs-notification-delete-clipboard'(mutation) {
    const out = []
    for (const focused of [false, true]) {
      for (const cancelled of [false, true]) {
        const trace = [],
          handlers = {},
          click = {}
        let load
        const hostError = Object.assign(rememberOriginalError(new Error('missing')), {
          code: 'ENOENT'
        })
        const stat = async (p) => {
          trace.push(['stat', p])
          if (p.includes('missing')) {
            throw hostError
          }
          return { isFile: () => !p.includes('dir'), isDirectory: () => p.includes('dir') }
        }
        const electron = {
          ipcMain: {
            handle: (name, fn) => {
              handlers[name] = fn
            }
          },
          BrowserWindow: { getFocusedWindow: () => (focused ? { id: 'window' } : undefined) },
          dialog: {
            showOpenDialog: async (...args) => {
              trace.push(['dialog', ...args])
              return { canceled: cancelled, filePaths: ['/fixture/selected'] }
            }
          },
          clipboard: {
            writeBuffer: (format, bytes) => trace.push(['clipboard', format, bytes.toString('hex')])
          },
          shell: {
            openPath: async (p) => {
              trace.push(['open', p])
              return p.includes('first') ? 'failed' : ''
            },
            showItemInFolder: (p) => trace.push(['reveal', p])
          },
          Notification: class {
            static isSupported() {
              return true
            }
            constructor(options) {
              trace.push(['notification', options])
            }
            on(name, fn) {
              trace.push(['listen', name])
              click.fn = fn
            }
            show() {
              trace.push(['show'])
            }
          }
        }
        load = makeLoader(
          {
            electron,
            'node:fs/promises': {
              stat,
              unlink: async (p) => {
                trace.push(['unlink', p])
                throw hostError
              },
              readdir: async (p) => (p.includes('full') ? ['a'] : []),
              rmdir: async (p) => trace.push(['rmdir', p])
            },
            'node:child_process': { execFile() {}, execSync: () => '/fixture/downloads\n' },
            'node:os': { homedir: () => '/fixture/home' },
            '@vidbee/ui/lib/url-kind': { isBrowserOpenableUrl: (u) => u.startsWith('https:') },
            '../../lib/import-local-media': {
              mediaFileDialogFilters: () => [{ name: 'media', extensions: ['mp4'] }]
            },
            '../../lib/markdown-export': {},
            '../../lib/markdown-pdf': {},
            '../../lib/share-capture-window': {},
            '../../lib/share-image-split': {},
            '../../portable': { isPortableMode: false },
            '../../utils/logger': { scopedLoggers: { system: quiet } },
            $require: (id) =>
              id === 'electron-ipc-decorator'
                ? load('node_modules/electron-ipc-decorator/dist/index.js')
                : undefined
          },
          mutation
        )
        const service = new (load(
            `${main}ipc/services/file-system-service.ts`
          ).FileSystemService)(),
          context = {}
        const results = {
          directory: await service.selectDirectory(context),
          file: await service.selectFile(context),
          media: await service.selectMediaFiles(context)
        }
        results.notification = service.showDownloadCompletedNotification(
          context,
          'done',
          'body',
          ['/fixture/missing', ' /fixture/first ', '/fixture/second'],
          '/fixture/dir'
        )
        trace.push(['notification-returned'])
        click.fn()
        await turns()
        results.clipboard = await service.copyFileToClipboard(context, ' "/fixture/a b.mp4" ')
        for (const p of [
          '/fixture/missing',
          '/fixture/file',
          '/fixture/dir',
          '/fixture/full-dir'
        ]) {
          results[p] = [
            await service.deleteFile(context, p),
            await service.deleteFile(context, p, true)
          ]
        }
        out.push({ focused, cancelled, results, trace })
      }
    }
    return out
  },
  async 'C-images/fifth-fetch-deadline'(mutation) {
    const trace = [],
      jobs = Array.from({ length: 5 }, defer)
    let index = 0
    const load = makeLoader(
      {
        $fetch: async (url, options) => {
          const i = index++
          trace.push(['fetch', i, url, options.signal.aborted])
          await jobs[i].promise
          let sent = false
          return {
            ok: true,
            status: 200,
            headers: { get: (k) => (k === 'content-type' ? 'image/png' : '1') },
            body: {
              getReader: () => ({
                read: async () => {
                  if (sent) {
                    return { done: true }
                  }
                  sent = true
                  return { done: false, value: Buffer.from([i + 1]) }
                },
                cancel: async () => trace.push(['cancel-reader', i]),
                releaseLock: () => trace.push(['release-reader', i])
              })
            }
          }
        },
        'node:fs/promises': {},
        'node:crypto': {}
      },
      mutation
    )
    // Inject only the timer primitive, retaining the production fetch/slot policy.
    load.inRealm('(host=>{globalThis.AbortSignal=host})')({
      timeout: (ms) => {
        trace.push(['deadline', ms])
        return new AbortController().signal
      }
    })
    const api = load(`${lib}thumbnail-download.ts`),
      results = Array.from({ length: 5 }, (_, i) =>
        api.fetchThumbnail(`https://fixture.invalid/${i}`, { timeoutMs: 1000 })
      )
    await turns()
    trace.push(['before-slot-release', index])
    jobs[0].resolve()
    await results[0]
    await turns()
    trace.push(['after-slot-release', index])
    for (let i = 1; i < 5; i++) {
      jobs[i].resolve()
    }
    return {
      results: (await Promise.all(results)).map((r) => ({
        bytes: [...r.buffer],
        contentType: r.contentType
      })),
      trace
    }
  }
}
