import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { promisify } from 'node:util'
import { deferred, lib, loader, mutation, outcome, turns } from './continuation-harness.mjs'
import { recordRejectionError, rememberOriginalError } from './fix1-errors.mjs'

const quiet = { error() {}, warn() {}, info() {}, debug() {} }
export const fCases = {
  async 'F/files-all-methods-platforms'(mutant) {
    const rows = []
    const calls = [
      ['readClipboardFilePaths', []],
      ['selectDirectory', []],
      ['selectFile', []],
      ['selectMediaFiles', []],
      [
        'saveTextFile',
        [
          {
            content: '# Body',
            defaultFileName: '../x.md',
            threadId: 'thread',
            thinkingLabel: 'think',
            source: { url: 'https://fixture.invalid', label: 'source' }
          }
        ]
      ],
      ['saveMarkdownPdf', [{ markdown: 'Body', defaultFileName: '../x' }]],
      ['saveBinaryFile', [{ data: new Uint8Array([0, 1, 255]).buffer, defaultFileName: '../x' }]],
      [
        'saveSplitShareImage',
        [{ payload: { kind: 'caption' }, defaultFileName: 'share', imageCount: 2 }]
      ],
      ['shareFile', [{ data: new Uint8Array([1, 2]).buffer, fileName: '../x.png' }]],
      ['validateCookiesFile', [' "/fixture/cookies" ']],
      ['getDefaultDownloadPath', []],
      ['openFileLocation', ['"/fixture/missing/file"']],
      ['openFile', [' /fixture/file ']],
      ['copyFileToClipboard', ["/fixture/a'b&.mp4"]],
      ['openExternal', ['https://fixture.invalid']],
      ['openMacFilesAndFoldersSettings', []],
      ['showDownloadCompletedNotification', ['title', 'body', ['/fixture/file'], '/fixture/dir']],
      ['fileExists', ['/fixture/file']],
      ['deleteFile', ['/fixture/dir']],
      ['deleteFile', ['/fixture/missing', true]]
    ]
    for (const platform of ['linux', 'win32', 'darwin']) {
      for (const mode of ['success', 'cancel', 'fs-error', 'shell-error', 'dialog-error']) {
        for (const focused of [false, true]) {
          const trace = [],
            handlers = {}
          let click
          const original = Object.assign(rememberOriginalError(new Error(mode)), {
            code: mode === 'fs-error' ? 'EACCES' : 'EHOST'
          })
          const execFile = (...args) => {
            trace.push(['exec', args[0], args[1]])
            args.at(-1)(original)
          }
          const fileOps = {
            stat: async (p) => {
              trace.push(['stat', p])
              if (mode === 'fs-error') {
                throw original
              }
              if (p.includes('missing')) {
                throw Object.assign(rememberOriginalError(new Error('missing')), { code: 'ENOENT' })
              }
              return { isFile: () => !p.endsWith('/dir'), isDirectory: () => p.endsWith('/dir') }
            },
            writeFile: async (...a) => {
              trace.push(['write', a[0], typeof a[1] === 'string' ? a[1] : [...a[1]], a[2]])
              if (mode === 'fs-error') {
                throw original
              }
            },
            open: async (p) => {
              trace.push(['open-cookie', p])
              if (mode === 'fs-error') {
                throw original
              }
              return {
                read: async (buffer) => {
                  const data = Buffer.from('# Netscape HTTP Cookie File\n')
                  data.copy(buffer)
                  return { bytesRead: data.length }
                },
                close: async () => trace.push(['cookie-close'])
              }
            },
            readdir: async () => [],
            rmdir: async (p) => {
              trace.push(['rmdir', p])
              throw Object.assign(rememberOriginalError(new Error('already removed')), {
                code: 'ENOENT'
              })
            },
            unlink: async (p) => trace.push(['unlink', p])
          }
          const dialogResult = async (type, ...a) => {
            trace.push([type, ...a])
            if (mode === 'dialog-error') {
              throw original
            }
            return type === 'save'
              ? { canceled: mode === 'cancel', filePath: ' "/fixture/output" ' }
              : { canceled: mode === 'cancel', filePaths: ['/fixture/selected'] }
          }
          const shellCall = async (...a) => {
            trace.push(['shell', ...a])
            if (mode === 'shell-error') {
              throw original
            }
            return ''
          }
          const electron = {
            ipcMain: {
              handle: (name, fn) => {
                handlers[name] = fn
              }
            },
            BrowserWindow: { getFocusedWindow: () => (focused ? { id: 'focused' } : undefined) },
            dialog: {
              showOpenDialog: (...a) => dialogResult('dialog', ...a),
              showSaveDialog: (...a) => dialogResult('save', ...a)
            },
            clipboard: {
              read: () => 'file:///fixture/a%20b.mp4\n/fixture/plain',
              writeBuffer: (format, buffer) => trace.push(['clipboard', format, [...buffer]])
            },
            shell: {
              openPath: shellCall,
              openExternal: shellCall,
              showItemInFolder: (p) => trace.push(['reveal', p])
            },
            ShareMenu: class {
              constructor(options) {
                trace.push(['share', options])
              }
              popup(options) {
                trace.push(['popup', Object.keys(options)])
                queueMicrotask(options.callback)
              }
            },
            Notification: class {
              static isSupported() {
                return true
              }
              constructor(options) {
                trace.push(['notification', options])
              }
              on(_name, fn) {
                click = fn
              }
              show() {
                trace.push(['show'])
              }
            }
          }
          let load
          load = loader(
            {
              electron,
              $process: { platform, pid: 42 },
              $Date: class extends Date {
                static now() {
                  return 1000
                }
              },
              $console: { error: (...a) => trace.push(['console', ...a]) },
              'node:fs/promises': fileOps,
              'node:child_process': { execFile, execSync: () => '/fixture/downloads\n' },
              'node:os': { homedir: () => '/fixture/home', tmpdir: () => '/fixture/tmp' },
              '@vidbee/ui/lib/url-kind': {
                isBrowserOpenableUrl: (url) => url.startsWith('https:')
              },
              '../../lib/import-local-media': {
                mediaFileDialogFilters: () => [{ name: 'media', extensions: ['mp4'] }]
              },
              '../../lib/markdown-export': {
                markdownWithEmbeddedImages: async (content) => content,
                writeMarkdownPdf: async (...a) => trace.push(['pdf', ...a])
              },
              '../../lib/markdown-pdf': {
                withVidBeeExportAttribution: (content, label) => `${content} attribution:${label}`,
                withVideoSourceLink: (content, source) => `${content} source:${source.url}`
              },
              '../../lib/share-capture-window': {
                captureShareCardPages: async (...a) => {
                  trace.push(['capture', ...a])
                  return [Buffer.from([1]), Buffer.from([2])]
                }
              },
              '../../lib/share-image-split': {
                saveSplitShareImageFiles: async (...a) => {
                  trace.push(['save-parts', ...a])
                  return { path: '/fixture/parts', count: 2 }
                }
              },
              '../../portable': { isPortableMode: false },
              '../../utils/logger': { scopedLoggers: { system: quiet } },
              $require: (id) =>
                id === 'electron-ipc-decorator'
                  ? load('node_modules/electron-ipc-decorator/dist/index.js')
                  : undefined
            },
            mutant
          )
          const service = new (load(
            'apps/desktop/src/main/ipc/services/file-system-service.ts'
          ).FileSystemService)()
          assert(service)
          const results = []
          for (const [method, args] of calls) {
            let settled = false,
              at = 0
            const start = trace.length
            const pending = handlers[`fs.${method}`]({}, ...args).then(
              (value) => {
                settled = true
                return { value, turn: at }
              },
              (error) => {
                recordRejectionError(error)
                settled = true
                assert.equal(error, original, 'Filesystem/decorator must retain original identity')
                return {
                  error: { name: error.name, code: error.code, message: error.message },
                  identity: true,
                  turn: at
                }
              }
            )
            const prefix = trace.slice(start)
            for (; !settled && at < 100; at++) {
              await Promise.resolve()
            }
            assert(settled, `${method} did not settle`)
            results.push({ method, prefix, result: await pending })
          }
          if (click) {
            const unhandled = (error) => {
              assert.equal(error, original)
              trace.push(['unhandled-notification', error.name, error.message, error.code])
            }
            process.on('unhandledRejection', unhandled)
            try {
              click()
              await turns()
              await new Promise((resolve) => setImmediate(resolve))
            } finally {
              process.removeListener('unhandledRejection', unhandled)
            }
          }
          rows.push({ platform, mode, focused, results, trace })
        }
      }
    }
    return rows
  },
  async 'F/cookies-sniff-health-races'(mutant) {
    const out = []
    for (const sample of [
      '# comment only',
      'plain',
      '\0binary',
      'SQLite format 3\0',
      'site\tTRUE\t/\tFALSE\t0\tkey\tvalue',
      ''
    ]) {
      for (const errorCode of [undefined, 'ENOENT', 'EIO']) {
        const trace = []
        const buffer = Buffer.from(sample)
        const load = loader(
          {
            'electron-ipc-decorator': { IpcService: class {}, IpcMethod: () => () => {} },
            electron: {},
            'node:fs/promises': {
              open: async () => {
                if (errorCode) {
                  throw Object.assign(rememberOriginalError(new Error(errorCode)), {
                    code: errorCode
                  })
                }
                return {
                  read: async (target) => {
                    buffer.copy(target)
                    return { bytesRead: buffer.length }
                  },
                  close: async () => trace.push('close')
                }
              }
            },
            '../../lib/import-local-media': {},
            '../../lib/markdown-export': {},
            '../../lib/markdown-pdf': {},
            '../../lib/share-capture-window': {},
            '../../lib/share-image-split': {},
            '../../portable': {},
            '../../utils/logger': { scopedLoggers: { system: quiet } },
            '@vidbee/ui/lib/url-kind': {}
          },
          mutant
        )
        const svc = new (load(
          'apps/desktop/src/main/ipc/services/file-system-service.ts'
        ).FileSystemService)()
        out.push({
          sample,
          errorCode,
          result: await svc.validateCookiesFile({}, '/fixture/cookies'),
          trace
        })
      }
    }
    return out
  },
  async 'F/thumbnail-cache-magic-dedup-failures'(mutant) {
    const out = []
    for (const mode of [
      'fresh',
      'cached-unknown',
      'cached-empty',
      'cached-wrong-magic',
      'not-image',
      'publish-error',
      'fetch-error'
    ]) {
      const trace = [],
        gate = deferred()
      let fetched = 0
      const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        files = {}
      const load = loader(
        {
          electron: { app: { getPath: () => '/fixture/profile' } },
          'node:fs': { existsSync: () => true },
          'node:fs/promises': {
            stat: async (p) => {
              trace.push(['stat', p])
              if (mode.startsWith('cached') && p.endsWith('.jpg')) {
                return { isFile: () => true, size: mode === 'cached-empty' ? 0 : 5 }
              }
              throw rememberOriginalError(new Error('absent'))
            },
            readFile: async () =>
              mode === 'cached-wrong-magic' ? png : Buffer.from('unknown-magic'),
            open: async () => ({
              read: async (buffer) => ({
                buffer,
                bytesRead: (mode === 'cached-wrong-magic'
                  ? png
                  : Buffer.from('unknown-magic')
                ).copy(buffer)
              }),
              close: async () => undefined
            }),
            unlink: async (p) => trace.push(['unlink', p])
          },
          '../utils/logger': {
            scopedLoggers: {
              thumbnail: {
                ...quiet,
                error: (message, error) => trace.push(['error', message, error.message])
              }
            }
          },
          './thumbnail-download': {
            fetchThumbnail: async (url) => {
              trace.push(['fetch', url])
              fetched++
              await gate.promise
              if (mode === 'fetch-error') {
                throw rememberOriginalError(new Error('fetch sentinel'))
              }
              return {
                buffer: mode === 'not-image' ? Buffer.from('invalid') : png,
                contentType: null
              }
            },
            writeThumbnailAtomically: async (p, b) => {
              trace.push(['publish', p, [...b]])
              if (mode === 'publish-error') {
                throw rememberOriginalError(new Error('publish sentinel'))
              }
              files[p] = [...b]
            }
          }
        },
        mutant
      )
      const cache = new (load(`${lib}thumbnail-cache.ts`).ThumbnailCache)('/fixture/profile'),
        first = cache.getThumbnailUrl('https://fixture.invalid/a.jpg'),
        second = cache.getThumbnailUrl('https://fixture.invalid/a.jpg')
      await turns()
      trace.push(['shared-fetches', fetched])
      gate.resolve()
      out.push({
        mode,
        results: await Promise.all([first, second]),
        trace,
        files,
        bypass: await cache.getThumbnailUrl('data:image/png;base64,AA==')
      })
    }
    return out
  },
  async 'F/poster-source-seek-cache'(mutant) {
    const out = []
    for (const filePath of [
      '/fixture/missing.mp4',
      '/fixture/empty.mp4',
      '/fixture/not-media.txt',
      undefined
    ]) {
      const trace = []
      const load = loader(
        {
          'node:fs/promises': {
            readdir: async () => ['z.mp4', 'a.jpg', 'sidecar.json'],
            stat: async (p) => {
              trace.push(['stat', p])
              if (p.includes('missing')) {
                throw rememberOriginalError(new Error('absent'))
              }
              return { isFile: () => true, size: p.includes('empty') ? 0 : 12, mtimeMs: 1.25 }
            }
          }
        },
        mutant
      )
      const api = load(`${lib}local-poster-args.ts`)
      out.push({
        filePath,
        result: await api.resolvePosterSource({ filePath, directory: '/fixture/collection' }),
        seek: api.posterSeekPlan(filePath ?? 'still.jpg'),
        trace
      })
    }
    for (const mode of ['fallback', 'cached', 'failure']) {
      const trace = []
      let attempts = 0
      const execFile = (binary, args, options, callback) => {
        trace.push(['exec', binary, args, options])
        attempts++
        callback(
          mode === 'failure' || (mode === 'fallback' && attempts === 1)
            ? rememberOriginalError(new Error('render sentinel'))
            : null,
          '',
          ''
        )
      }
      const load = loader(
        {
          $process: { pid: 42 },
          electron: { app: { getPath: () => '/fixture/profile' } },
          'node:fs': { existsSync: () => true },
          'node:fs/promises': {
            stat: async (p) => ({
              isFile: () => true,
              size: mode === 'cached' || p.endsWith('.tmp') ? 8 : 0
            }),
            rename: async (...a) => trace.push(['rename', ...a]),
            rm: async (...a) => trace.push(['rm', ...a])
          },
          'node:child_process': { execFile },
          './local-poster-args': {
            resolvePosterSource: async () => ({ path: '/fixture/source.mp4', key: 'fixed' }),
            posterSeekPlan: () => [1, 0],
            buildPosterArgs: (...a) => a
          },
          './ffmpeg-manager': {
            ffmpegManager: { ensureInitialized: async () => '/fixture/ffmpeg' }
          },
          '../utils/logger': { scopedLoggers: { thumbnail: quiet } }
        },
        mutant
      )
      const cache = new (load(`${lib}local-poster.ts`).LocalPosterCache)('/fixture/profile')
      out.push({
        mode,
        result: await cache.getPosterUrl({ filePath: '/fixture/source.mp4' }),
        trace
      })
    }
    return out
  },
  async 'F/player-codecs-conversion-cache'(mutant) {
    const out = []
    for (const platform of ['linux', 'win32', 'darwin']) {
      for (const extension of ['mp4', 'webm', 'mkv', 'mp3']) {
        for (const video of ['h264', 'hevc', 'vp9', 'prores', null]) {
          for (const audio of ['aac', 'opus', 'flac', null]) {
            const api = loader({}, mutant)(`${lib}playable-media.ts`)
            out.push({
              platform,
              extension,
              video,
              audio,
              plan: api.planPlayableMedia(
                `/fixture/input.${extension}`,
                { video, audio, videoPixFmt: video === 'h264' ? 'yuv444p' : null },
                '/fixture/preview.mp4',
                platform
              )
            })
          }
        }
      }
    }
    for (const mode of [
      'remux',
      'transcode',
      'fallback',
      'both-fail',
      'cached',
      'competing-cacheDir',
      'empty'
    ]) {
      const trace = [],
        children = [],
        files = {}
      let probes = 0,
        spawned = 0
      const finishProbes = []
      const execFile = (binary, args, callback) => {
        probes++
        trace.push(['probe', binary, args])
        const complete = () =>
          callback(null, {
            stdout:
              mode === 'transcode'
                ? 'prores,video,yuv444p\nflac,audio'
                : 'h264,video,yuv420p\naac,audio'
          })
        if (mode === 'competing-cacheDir') {
          finishProbes.push(complete)
        } else {
          queueMicrotask(complete)
        }
      }
      // Node's custom promisifier preserves execFile's stdout/stderr object, matching the native function.
      execFile[promisify.custom] = (...args) =>
        new Promise((resolve, reject) =>
          execFile(...args, (error, value) => (error ? reject(error) : resolve(value)))
        )
      const spawn = (binary, args, options) => {
        const child = new EventEmitter()
        child.stderr = new EventEmitter()
        child.pid = 42
        children.push(child)
        spawned++
        trace.push(['spawn', binary, args, options])
        queueMicrotask(() => {
          const fail = mode === 'both-fail' || (mode === 'fallback' && spawned === 1)
          if (fail) {
            child.stderr.emit(
              'data',
              Buffer.from(spawned === 1 ? 'original remux failure' : 'fallback failure')
            )
          }
          if (!fail && mode !== 'empty') {
            files[args.at(-1)] = 8
          }
          child.emit('close', fail ? 7 : 0, null)
        })
        return child
      }
      const fsHost = {
        statSync: (p) => ({
          size: files[p] ?? (p.includes('/source') ? 12 : mode === 'cached' ? 5 : 0),
          mtimeMs: 1.25,
          isFile: () => true
        }),
        existsSync: (p) => p.includes('/source') || mode === 'cached' || Object.hasOwn(files, p),
        mkdirSync: (...a) => trace.push(['mkdir', ...a]),
        renameSync: (from, to) => {
          trace.push(['rename', from, to])
          files[to] = files[from]
          delete files[from]
        },
        unlinkSync: (p) => {
          trace.push(['unlink', p])
          delete files[p]
        }
      }
      const load = loader(
          {
            'node:fs': fsHost,
            'node:child_process': { execFile, spawn },
            'node:os': { tmpdir: () => '/fixture/tmp' },
            '@vidbee/task-queue-legacy/process': {
              backgroundChildSpawnOptions: () => ({ detached: true }),
              lowerChildPriority: () => {}
            }
          },
          mutant
        ),
        api = load(`${lib}playable-media.ts`)
      const first = outcome(
        api.preparePlayableMedia('/fixture/ffmpeg', '/fixture/source.mkv', {
          cacheDir: '/fixture/cacheA'
        })
      )
      let second
      if (mode === 'competing-cacheDir') {
        second = outcome(
          api.preparePlayableMedia('/fixture/ffmpeg', '/fixture/source.mkv', {
            cacheDir: '/fixture/cacheB'
          })
        )
        for (const complete of finishProbes) {
          complete()
        }
      }
      out.push({
        mode,
        result: await first,
        second: second ? await second : undefined,
        probes,
        trace,
        files
      })
    }
    return out
  }
}
export const fMutations = [
  mutation(
    'F/files-all-methods-platforms',
    'apps/desktop/src/main/ipc/services/file-system-service.ts',
    "return target.trim().replace(/^['\"]|['\"]$/g, '')",
    'return target',
    'drop trim/quote interpretation'
  ),
  mutation(
    'F/cookies-sniff-health-races',
    'apps/desktop/src/main/ipc/services/file-system-service.ts',
    '/^[#\\s]/.test(text)',
    'false',
    'tighten permissive picker sniff'
  ),
  mutation(
    'F/thumbnail-cache-magic-dedup-failures',
    `${lib}thumbnail-cache.ts`,
    'if (this.pending.has(originalUrl)) {',
    'if (false) {',
    'duplicate same-URL fetch'
  ),
  mutation(
    'F/poster-source-seek-cache',
    `${lib}local-poster-args.ts`,
    'if (request.filePath && isPosterSource(request.filePath)) {',
    'if (false) {',
    'missing recognized file falls back to directory'
  ),
  mutation(
    'F/player-codecs-conversion-cache',
    `${lib}playable-media.ts`,
    'const key = prepareKey(filePath)',
    'const key = prepareKey(filePath) + options?.cacheDir',
    'share preview by cacheDir'
  )
]
