import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as RpcTest from 'effect/rpc/RpcTest'
import { transformSync } from 'esbuild'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service.ts'
import { makeBrowserCookiesHandlers } from '../src/main/ipc/BrowserCookiesRpc.layer.ts'
import {
  CardCommand,
  MermaidCommand,
  PlayerCommand
} from '../src/main/ipc/CapabilityDelivery.model.ts'
import { PlayerDelivery } from '../src/main/ipc/CapabilityDelivery.service.ts'
import { ElectronRpcServer } from '../src/main/ipc/ElectronRpcServer.layer.ts'
import { makeFilesHandlers } from '../src/main/ipc/FilesRpc.layer.ts'
import { makePlayerHandlers } from '../src/main/ipc/PlayerRpc.layer.ts'
import { makeThumbnailHandlers } from '../src/main/ipc/ThumbnailRpc.layer.ts'
import { isFsPermissionDenied } from '../src/main/lib/BrowserCookieFiles.driver.ts'
import { browserCookiesOwnersLayer } from '../src/main/lib/BrowserCookies.layer.ts'
import { layer as filesLayer } from '../src/main/lib/Files.layer.ts'
import { LocalPoster } from '../src/main/lib/LocalPoster.service.ts'
import { carry, tryHost } from '../src/main/lib/MediaFiles.driver.ts'
import { layer as playerLayer } from '../src/main/lib/Player.layer.ts'
import { layer as thumbnailLayer } from '../src/main/lib/Thumbnail.layer.ts'
import { ThumbnailCache } from '../src/main/lib/ThumbnailCache.service.ts'
import { makeOperations } from '../src/main/runtime/ApplicationOperations.layer.ts'
import { ApplicationOperations } from '../src/main/runtime/ApplicationOperations.service.ts'
import { BrowserCookiesRpcs } from '../src/shared/BrowserCookies.rpc.ts'
import { ExtensionConnection } from '../src/shared/Downloads.model.ts'
import { FilesRpcs } from '../src/shared/Files.rpc.ts'
import { PlayerRpcs } from '../src/shared/Player.rpc.ts'
import { ThumbnailRpcs } from '../src/shared/Thumbnail.rpc.ts'
import { ShareCaptureReadyMessage } from '../src/shared/types/share-card.ts'

const require = createRequire(import.meta.url)
const decorators = { IpcService: class {}, IpcMethod: () => () => {} }
const loadBase = (entry, mocks, globals = {}) => {
  const cache = new Map()
  const load = (file) => {
    if (cache.has(file)) {
      return cache.get(file).exports
    }
    const source = execFileSync('git', ['show', `f28d553c:${file}`], { encoding: 'utf8' })
    const code = transformSync(source, {
      loader: 'ts',
      format: 'cjs',
      define: { 'import.meta.dirname': '"/fixture"' },
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }).code
    const module = { exports: {} }
    cache.set(file, module)
    const resolve = (id) => {
      if (Object.hasOwn(mocks, id)) {
        return mocks[id]
      }
      if (id === 'electron-ipc-decorator') {
        return decorators
      }
      if (id.startsWith('../legacy/')) {
        return { ...decorators, bindFiles() {}, bindThumbnail() {}, bindPlayer() {} }
      }
      if (id.startsWith('.')) {
        return load(
          path.posix.normalize(path.posix.join(path.posix.dirname(file), id.replace(/\.js$/, ''))) +
            '.ts'
        )
      }
      return require(id)
    }
    vm.runInNewContext(
      code,
      {
        module,
        exports: module.exports,
        require: resolve,
        Buffer,
        TextEncoder,
        TextDecoder,
        URL,
        process,
        console,
        ...globals
      },
      { filename: `base:${file}` }
    )
    return module.exports
  }
  return load(entry)
}
const loadEntry = (file, mocks, globals = {}) => {
  const source = readFileSync(file, 'utf8')
  const code = transformSync(source, {
    loader: 'ts',
    format: 'cjs',
    define: { 'import.meta.dirname': '"/fixture"' }
  }).code
  const module = { exports: {} }
  vm.runInNewContext(
    code,
    {
      module,
      exports: module.exports,
      Buffer,
      process,
      Promise,
      ...globals,
      require: (id) => (Object.hasOwn(mocks, id) ? mocks[id] : require(id))
    },
    { filename: file }
  )
  return module.exports
}
const server = {
  requestLease: () => Effect.succeed({ request: { session: '17/1', client: 1 } }),
  ownSubscription: () => Effect.void
}
const rpc = (group, handlers, services, run) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const operations = yield* makeOperations({ reserve: () => true, release() {} })
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            handlers.pipe(
              Layer.provide(
                Layer.mergeAll(
                  services,
                  Layer.succeed(ElectronRpcServer, server),
                  Layer.succeed(ApplicationOperations, operations)
                )
              )
            )
          )
        )
        const result = yield* run(client)
        yield* operations.drain
        return result
      })
    )
  )
const outcome = async (run) => {
  try {
    return { _tag: 'Success', value: await run() }
  } catch (error) {
    return { _tag: 'Failure', error }
  }
}
const compare = (reply, expected, kind, label) => {
  expect(reply.cuts).toEqual([])
  expect(reply.exit._tag).toBe(expected._tag)
  if (expected._tag === 'Success') {
    expect.soft(reply.exit.value, label).toEqual(expected.value)
  } else {
    expect(reply.exit.error.message).toBe(expected.error.message)
    expect(reply.exit.error.kind).toBe(kind)
    expect(Reflect.ownKeys(reply.exit.error)).not.toContain('original')
  }
}

for (const mode of ['success', 'miss', 'failure']) {
  it(`Thumbnail RPC differential against git-loaded decorator: ${mode}`, async () => {
    const trace = []
    const original = new Error('cache failure')
    const thumb = async (url) => {
      trace.push(['thumbnail', url])
      if (mode === 'failure') {
        throw original
      }
      return mode === 'miss' ? null : '/cache/a.png'
    }
    const poster = async (request) => {
      trace.push(['poster', request])
      if (mode === 'failure') {
        throw original
      }
      return mode === 'miss' ? null : '/cache/poster.png'
    }
    const base = new (loadBase('apps/desktop/src/main/ipc/services/thumbnail-service.ts', {
      '../../lib/thumbnail-cache': { thumbnailCache: { getThumbnailUrl: thumb } },
      '../../lib/local-poster': { localPosterCache: { getPosterUrl: poster } }
    }).ThumbnailService)()
    const services = loadEntry('apps/desktop/src/main/ipc/legacy/ThumbnailSupplier.entry.ts', {
      '../../lib/Thumbnail.layer': { layer: thumbnailLayer },
      '../../lib/ThumbnailCache.service': { ThumbnailCache },
      '../../lib/LocalPoster.service': { LocalPoster },
      '../../lib/MediaFiles.driver': { tryHost },
      '../../lib/thumbnail-cache': { thumbnailCache: { getThumbnailUrl: thumb } },
      '../../lib/local-poster': { localPosterCache: { getPosterUrl: poster } }
    }).thumbnailSupplierLayer
    const cases = [
      [
        'GetThumbnailPath',
        { url: 'https://example.test/a' },
        'getThumbnailPath',
        'https://example.test/a'
      ],
      ['GetThumbnailPath', { url: null }, 'getThumbnailPath', null],
      ['GetThumbnailPath', {}, 'getThumbnailPath', undefined],
      ['GetThumbnailPath', { url: '' }, 'getThumbnailPath', ''],
      [
        'GetLocalPoster',
        { request: { filePath: '/clip.mp4' } },
        'getLocalPoster',
        { filePath: '/clip.mp4' }
      ],
      ['GetLocalPoster', {}, 'getLocalPoster', undefined]
    ]
    for (const [tag, payload, method, arg] of cases) {
      trace.length = 0
      const expected = await outcome(() => base[method]({}, arg))
      const expectedTrace = [...trace]
      trace.length = 0
      const reply = await rpc(ThumbnailRpcs, makeThumbnailHandlers, services, (client) =>
        client[`Thumbnail.${tag}`](payload)
      )
      compare(reply, expected, 'file')
      expect(trace).toEqual(expectedTrace)
    }
  })
}

for (const mode of ['success', 'missing', 'failure', 'audio']) {
  it(`Player unary RPC differential through the strict layer: ${mode}`, async () => {
    const trace = []
    const original = new Error('prepare failure')
    const exists = (target) => {
      trace.push(['exists', target])
      return mode !== 'missing'
    }
    const audio = (target) => {
      trace.push(['audio', target])
      return mode === 'audio'
    }
    const initialize = async () => {
      trace.push(['initialize'])
    }
    const ffmpeg = () => {
      trace.push(['ffmpeg'])
      return '/ffmpeg'
    }
    const prepare = async (binary, target, options) => {
      trace.push(['prepare', binary, target, options])
      if (mode === 'failure') {
        throw original
      }
      return { mode: 'original', playablePath: target }
    }
    const logs = {
      info: (...args) => trace.push(['info', ...args]),
      warn: (...args) => trace.push(['warn', ...args])
    }
    const nativeHost = loadBase('apps/desktop/src/main/lib/player-host.ts', {
      'node:fs': { existsSync: exists },
      electron: {
        app: {
          getPath: () => {
            trace.push(['cache'])
            return '/cache'
          }
        }
      },
      '../../shared/utils/native-playable': { isNativelyPlayableAudio: audio },
      '../utils/logger': { scopedLoggers: { player: logs } },
      './ffmpeg-manager': { ffmpegManager: { ensureInitialized: initialize, getPath: ffmpeg } },
      './playable-media': { preparePlayableMedia: prepare }
    })
    const menu = (state) => {
      trace.push(['menu', state])
    }
    const base = new (loadBase('apps/desktop/src/main/ipc/services/player-service.ts', {
      '../../lib/player-host': nativeHost,
      '../../lib/app-icon-menu': { setAppIconMenuState: menu }
    }).PlayerService)()
    let generation = 0
    const sharedGeneration = { advance: () => ++generation, current: () => generation }
    const suppliedPlayer = loadEntry('apps/desktop/src/main/ipc/legacy/PlayerSupplier.entry.ts', {
      'node:fs': { existsSync: exists },
      electron: {
        app: {
          getPath: () => {
            trace.push(['cache'])
            return '/cache'
          }
        }
      },
      '../../../shared/utils/native-playable': { isNativelyPlayableAudio: audio },
      '../../lib/app-icon-menu': { setAppIconMenuState: menu },
      '../../lib/ffmpeg-manager': {
        ffmpegManager: { ensureInitialized: initialize, getPath: ffmpeg }
      },
      '../../lib/player-host': {
        getPlayerHost: () => ({ borrowRpcGeneration: () => sharedGeneration })
      },
      '../../lib/Player.layer': { layer: playerLayer },
      '../../lib/playable-media': { preparePlayableMedia: prepare },
      '../../utils/logger': { scopedLoggers: { player: logs } }
    }).playerSupplierLayer
    const services = Layer.mergeAll(
      suppliedPlayer,
      Layer.succeed(PlayerDelivery, { listen: () => () => {} })
    )
    const streams = makeDownloadsStreams({
      server,
      epoch: 'epoch',
      coalesce: () => {
        throw new Error('not a download stream')
      }
    })
    for (const [tag, payload, method, args] of [
      ['Attach', { input: { filePath: '/clip.mp4' } }, 'attach', [{ filePath: '/clip.mp4' }]],
      ['Detach', undefined, 'detach', []],
      [
        'SyncIconMenu',
        { state: { canNext: true, canPrevious: false, canToggle: true, playing: true } },
        'syncIconMenu',
        [{ canNext: true, canPrevious: false, canToggle: true, playing: true }]
      ]
    ]) {
      trace.length = 0
      const expected = await outcome(() => base[method]({}, ...args))
      const expectedTrace = [...trace]
      trace.length = 0
      const reply = await rpc(PlayerRpcs, makePlayerHandlers(streams), services, (client) =>
        client[`Player.${tag}`](payload)
      )
      compare(reply, expected, 'file')
      expect(trace).toEqual(expectedTrace)
    }
  })
}

const fileCases = [
  ['ReadClipboardFilePaths', undefined, 'readClipboardFilePaths', []],
  ['SelectDirectory', undefined, 'selectDirectory', []],
  ['SelectFile', undefined, 'selectFile', []],
  ['SelectMediaFiles', undefined, 'selectMediaFiles', []],
  ['GetDefaultDownloadPath', undefined, 'getDefaultDownloadPath', []],
  ['OpenMacFilesAndFoldersSettings', undefined, 'openMacFilesAndFoldersSettings', []],
  ...[
    'OpenFileLocation',
    'OpenFile',
    'CopyFileToClipboard',
    'FileExists',
    'ValidateCookiesFile'
  ].map((name) => [
    name,
    { filePath: '/clip.mp4' },
    name[0].toLowerCase() + name.slice(1),
    ['/clip.mp4']
  ]),
  ['DeleteFile', { filePath: '/clip.mp4', allowMissing: true }, 'deleteFile', ['/clip.mp4', true]],
  ['OpenExternal', { url: 'https://example.test' }, 'openExternal', ['https://example.test']],
  [
    'SaveTextFile',
    { options: { content: 'hello', defaultFileName: 'note.txt' } },
    'saveTextFile',
    [{ content: 'hello', defaultFileName: 'note.txt' }]
  ],
  [
    'SaveMarkdownPdf',
    { options: { markdown: 'hello', defaultFileName: 'note.pdf' } },
    'saveMarkdownPdf',
    [{ markdown: 'hello', defaultFileName: 'note.pdf' }]
  ],
  [
    'SaveBinaryFile',
    { options: { data: new Uint8Array([1, 2]), defaultFileName: 'note.bin' } },
    'saveBinaryFile',
    [{ data: new Uint8Array([1, 2]).buffer, defaultFileName: 'note.bin' }]
  ],
  [
    'SaveSplitShareImage',
    {
      options: {
        payload: { kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' },
        defaultFileName: 'card.png'
      }
    },
    'saveSplitShareImage',
    [
      {
        payload: { kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' },
        defaultFileName: 'card.png'
      }
    ]
  ],
  [
    'ShareFile',
    { options: { data: new Uint8Array([1]), fileName: 'share.png' } },
    'shareFile',
    [{ data: new Uint8Array([1]).buffer, fileName: 'share.png' }]
  ],
  [
    'ShowDownloadCompletedNotification',
    { title: 'done', body: 'body', filePaths: ['/clip.mp4'], downloadPath: '/downloads' },
    'showDownloadCompletedNotification',
    ['done', 'body', ['/clip.mp4'], '/downloads']
  ]
]
for (const mode of ['success', 'missing', 'failure', 'cancel']) {
  it(`Files every unary through RpcTest against git-loaded decorator: ${mode}`, async () => {
    const trace = []
    const original = Object.assign(new Error('file failure'), {
      code: mode === 'missing' ? 'ENOENT' : 'EIO'
    })
    const stat = async (target) => {
      trace.push(['stat', target])
      if (mode === 'missing' || mode === 'failure') {
        throw original
      }
      return { isFile: () => true, isDirectory: () => false }
    }
    const open = async (options) => {
      trace.push(['open-dialog', options])
      if (mode === 'failure') {
        throw original
      }
      return { canceled: mode === 'cancel', filePaths: mode === 'cancel' ? [] : ['/clip.mp4'] }
    }
    const save = async (options) => {
      trace.push(['save-dialog', options])
      if (mode === 'failure') {
        throw original
      }
      return mode === 'cancel' ? { canceled: true } : { canceled: false, filePath: '/saved' }
    }
    const external = async (url) => {
      trace.push(['external', url])
      if (mode === 'failure') {
        throw original
      }
    }
    const openPath = async (target) => {
      trace.push(['open-path', target])
      if (mode === 'failure') {
        throw original
      }
      return ''
    }
    const reveal = (target) => {
      trace.push(['reveal', target])
      if (mode === 'failure') {
        throw original
      }
    }
    const unlink = async (target) => {
      trace.push(['unlink', target])
      if (mode === 'failure') {
        throw original
      }
    }
    const write = async (target, _data, encoding) => {
      trace.push(['write', target, encoding])
      if (mode === 'failure') {
        throw original
      }
    }
    const embed = async (content, thread) => {
      trace.push(['embed', content, thread])
      return content
    }
    const pdf = async (target, options) => {
      trace.push(['pdf', target, options])
      if (mode === 'failure') {
        throw original
      }
    }
    const read = async (target) => {
      trace.push(['read', target])
      if (mode === 'missing' || mode === 'failure') {
        throw original
      }
      return Buffer.from('# Netscape HTTP Cookie File')
    }
    const log = {
      warn: (...args) => trace.push(['warn', ...args]),
      error: (...args) => trace.push(['error', ...args])
    }
    const home = () => '/home/fixture'
    const xdg = () => '/downloads'
    const parts = async (directory, options) => {
      trace.push(['parts', directory, options.defaultFileName])
      return { path: '/parts', count: options.images.length }
    }
    const capture = async (payload, count) => {
      trace.push(['capture', payload, count])
      if (mode === 'failure') {
        throw original
      }
      return [Buffer.from([1])]
    }
    const base = new (loadBase('apps/desktop/src/main/ipc/services/file-system-service.ts', {
      'node:fs/promises': {
        stat,
        writeFile: write,
        unlink,
        rmdir: unlink,
        readdir: async () => [],
        open: async (target) => {
          const bytes = await read(target)
          return {
            read: async (buffer) => {
              buffer.set(bytes)
              return { bytesRead: bytes.length }
            },
            close: async () => {}
          }
        }
      },
      'node:os': { homedir: home },
      'node:child_process': { execSync: xdg, execFile: (_cmd, _args, callback) => callback(null) },
      electron: {
        BrowserWindow: { getFocusedWindow: () => null },
        clipboard: { read: () => '', writeBuffer: () => {} },
        dialog: { showOpenDialog: open, showSaveDialog: save },
        shell: { openExternal: external, openPath, showItemInFolder: reveal },
        Notification: { isSupported: () => false }
      },
      '../../portable': { isPortableMode: false },
      '../../utils/logger': { scopedLoggers: { system: log } },
      '@vidbee/ui/lib/url-kind': { isBrowserOpenableUrl: (url) => url.startsWith('https:') },
      '../../lib/markdown-export': { markdownWithEmbeddedImages: embed, writeMarkdownPdf: pdf },
      '../../lib/markdown-pdf': {},
      '../../lib/share-capture-window': { captureShareCardPages: capture },
      '../../lib/share-image-split': { saveSplitShareImageFiles: parts }
    }).FileSystemService)()
    const { filesSupplierLayer } = loadEntry(
      'apps/desktop/src/main/ipc/legacy/FilesSupplier.entry.ts',
      {
        'node:child_process': {
          execSync: xdg,
          execFile: (_cmd, _args, callback) => callback(null)
        },
        'node:fs/promises': {
          stat,
          writeFile: write,
          unlink,
          rmdir: unlink,
          readdir: async () => [],
          open: async (target) => {
            const bytes = await read(target)
            return {
              read: async (buffer) => {
                buffer.set(bytes)
                return { bytesRead: bytes.length }
              },
              close: async () => {}
            }
          }
        },
        'node:os': { homedir: home },
        electron: {
          BrowserWindow: { getFocusedWindow: () => null },
          clipboard: { read: () => '', writeBuffer: () => {} },
          dialog: { showOpenDialog: open, showSaveDialog: save },
          shell: { openExternal: external, openPath, showItemInFolder: reveal },
          Notification: { isSupported: () => false }
        },
        '../../../shared/types/share-card': require('../src/shared/types/share-card.ts'),
        '../../lib/Files.layer': { layer: filesLayer },
        '../../portable': { isPortableMode: false },
        '../../utils/logger': { scopedLoggers: { system: log } },
        '@vidbee/ui/lib/url-kind': { isBrowserOpenableUrl: (url) => url.startsWith('https:') },
        '../../lib/markdown-export': { markdownWithEmbeddedImages: embed, writeMarkdownPdf: pdf },
        '../../lib/markdown-pdf': {},
        '../../lib/share-capture-window': { captureShareCardPages: capture },
        '../../lib/share-image-split': { saveSplitShareImageFiles: parts }
      }
    )
    for (const [tag, payload, method, args] of fileCases) {
      trace.length = 0
      const expected = await outcome(() => base[method]({}, ...args))
      const expectedTrace = [...trace]
      trace.length = 0
      const reply = await rpc(FilesRpcs, makeFilesHandlers, filesSupplierLayer, (client) =>
        client[`Files.${tag}`](payload)
      )
      compare(reply, expected, 'file', tag)
      expect.soft(trace, tag).toEqual(expectedTrace)
    }
  })
}

for (const mode of ['empty', 'extension', 'discovery-failure', 'missing-file']) {
  it(`BrowserCookies every procedure differential: ${mode}`, async () => {
    const trace = []
    const original = new Error('directory discovery failed')
    const connection = { connected: false, sites: [], sources: [] }
    const health = mode === 'extension' ? { source: 'extension', status: 'ok', sites: [] } : null
    const directory = (target) => {
      trace.push(['directory', target])
      return false
    }
    const extension = {
      getExtensionCookieConnection: () => {
        trace.push(['connection'])
        return connection
      },
      setExtensionCookieSourceOrder: (ids) => {
        trace.push(['order', ids])
        return connection
      },
      removeExtensionCookieSource: (id) => {
        trace.push(['remove', id])
        return connection
      },
      extensionCookieHealth: () => {
        trace.push(['health'])
        return health
      }
    }
    const sample = (target) => {
      trace.push(['open', target])
      return undefined
    }
    const filesystem = {
      statSync: (target) => {
        if (!directory(target)) {
          throw original
        }
      },
      readdirSync: () => {
        throw original
      },
      existsSync: () => false,
      openSync: (target) => {
        sample(target)
        throw original
      },
      promises: {
        open: async (target) => {
          sample(target)
          throw original
        }
      }
    }
    if (mode === 'discovery-failure') {
      filesystem.statSync = (target) => {
        trace.push(['directory', target])
        throw original
      }
    }
    const base = new (loadBase('apps/desktop/src/main/ipc/services/browser-cookies-service.ts', {
      'node:fs': filesystem,
      'node:os': { homedir: () => '/home/fixture', platform: () => 'linux' },
      '../../lib/extension-cookies': extension,
      '../../lib/browser-cookie-access': {
        inspectBrowserCookieAccess: () => {
          throw new Error('unexpected configured browser health')
        }
      },
      '../../utils/path-helpers': { resolvePathWithHome: (target) => target }
    }).BrowserCookiesService)()
    const services = loadEntry('apps/desktop/src/main/ipc/legacy/BrowserCookiesSupplier.entry.ts', {
      'node:fs': filesystem,
      'node:os': { homedir: () => '/home/fixture', platform: () => 'linux' },
      '../../lib/BrowserCookies.layer': { browserCookiesOwnersLayer },
      '../../lib/BrowserCookieFiles.driver': { isFsPermissionDenied },
      '../../../shared/Downloads.model': { ExtensionConnection },
      '../../lib/MediaFiles.driver': { carry },
      '../../lib/extension-cookies': extension
    }).browserCookiesSupplierLayer
    for (const [tag, payload, method, args] of [
      ['ListInstalledBrowsers', undefined, 'listInstalledBrowsers', []],
      ['GetExtensionConnection', undefined, 'getExtensionConnection', []],
      [
        'SetExtensionSourceOrder',
        { sourceIds: ['b', 'a'] },
        'setExtensionSourceOrder',
        [['b', 'a']]
      ],
      ['RemoveExtensionSource', { sourceId: 'a' }, 'removeExtensionSource', ['a']],
      [
        'InspectCookieHealth',
        {
          input: {
            browser: '',
            profile: '',
            cookiesPath: mode === 'missing-file' ? '/cookies' : ''
          }
        },
        'inspectCookieHealth',
        [{ browser: '', profile: '', cookiesPath: mode === 'missing-file' ? '/cookies' : '' }]
      ],
      ['GetBrowserProfilePath', { browser: 'firefox' }, 'getBrowserProfilePath', ['firefox']],
      [
        'ValidateBrowserProfilePath',
        { browser: 'chrome', profilePath: '/profile' },
        'validateBrowserProfilePath',
        ['chrome', '/profile']
      ]
    ]) {
      trace.length = 0
      const expected = await outcome(() => base[method]({}, ...args))
      const expectedTrace = [...trace]
      trace.length = 0
      const reply = await rpc(BrowserCookiesRpcs, makeBrowserCookiesHandlers, services, (client) =>
        client[`BrowserCookies.${tag}`](payload)
      )
      compare(reply, expected, 'cookie', tag)
      expect(trace, tag).toEqual(expectedTrace)
    }
  })
}

import * as Deferred from 'effect/Deferred'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Stream from 'effect/Stream'
import { CaptureDelivery } from '../src/main/ipc/CapabilityDelivery.service.ts'
import { makeShareCaptureHandlers } from '../src/main/ipc/ShareCaptureRpc.layer.ts'
import { ShareCaptureRpcs } from '../src/shared/ShareCapture.rpc.ts'

it('capture RPC owns both live streams and rejects every invalid Ready before its application prefix', async () => {
  const trace = []
  const received = []
  const listeners = {}
  const sender = { id: 17 }
  const message = { requestId: 0, width: 1, height: 1 }
  let prefixes = 0
  const streams = makeDownloadsStreams({
    server,
    epoch: 'epoch',
    coalesce: () => {
      throw new Error('unexpected coalescer')
    }
  })
  await rpc(
    ShareCaptureRpcs,
    makeShareCaptureHandlers(streams),
    loadEntry('apps/desktop/src/main/ipc/legacy/CapabilityDelivery.entry.ts', {
      electron: { BrowserWindow: { getAllWindows: () => [{ webContents: sender }] } },
      '../../../shared/types/share-card': { ShareCaptureReadyMessage },
      '../../lib/app-icon-menu': { listenPlayerRpcCommands: () => () => {} },
      '../../lib/MediaFiles.driver': { carry },
      '../../lib/share-capture-window': {
        shareCaptureRpcDelivery: {
          card: (receive) => {
            trace.push(['card', '17/1'])
            listeners.card = (command) => receive(sender, command)
            return () => {
              trace.push(['off-card'])
              Reflect.deleteProperty(listeners, 'card')
            }
          },
          mermaid: (receive) => {
            trace.push(['mermaid', '17/1'])
            listeners.mermaid = (command) => receive(sender, command)
            return () => {
              trace.push(['off-mermaid'])
              Reflect.deleteProperty(listeners, 'mermaid')
            }
          },
          ready: (actualSender, message) => {
            prefixes++
            expect(actualSender).toBe(sender)
            trace.push(['ready', '17/1', message])
          }
        }
      },
      '../CapabilityDelivery.model': { CardCommand, MermaidCommand, PlayerCommand },
      '../CapabilityDelivery.service': { CaptureDelivery, PlayerDelivery }
    }).capabilityDeliveryLayer,
    (client) =>
      Effect.gen(function* () {
        const observed = yield* Deferred.make()
        const cardReady = yield* Deferred.make()
        const mermaidObservation = yield* Deferred.make()
        const mermaidReady = yield* Deferred.make()
        const cardFiber = yield* Effect.forkScoped(
          client['ShareCapture.Watch']().pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                received.push(event)
                if (event._tag === 'Observation') {
                  Deferred.doneUnsafe(observed, Exit.void)
                }
                if (event._tag === 'Registered') {
                  Deferred.doneUnsafe(cardReady, Exit.succeed(event.token))
                }
              })
            )
          )
        )
        const mermaidFiber = yield* Effect.forkScoped(
          client['ShareCapture.WatchMermaid']().pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                received.push(event)
                if (event._tag === 'Observation') {
                  Deferred.doneUnsafe(mermaidObservation, Exit.void)
                }
                if (event._tag === 'Registered') {
                  Deferred.doneUnsafe(mermaidReady, Exit.succeed(event.token))
                }
              })
            )
          )
        )
        const card = yield* Deferred.await(cardReady)
        const mermaid = yield* Deferred.await(mermaidReady)
        const invalid = [
          [],
          [card],
          [mermaid],
          [card, card],
          [mermaid, mermaid],
          [card, mermaid, card],
          [{ ...card, family: 'downloads' }, mermaid],
          [{ ...card, client: 'foreign' }, mermaid],
          [{ ...card, generation: 0 }, mermaid],
          [{ ...card, serial: 999 }, mermaid],
          [{ ...card, document: 'foreign' }, mermaid]
        ]
        for (const tokens of invalid) {
          const exit = yield* Effect.exit(client['ShareCapture.Ready']({ tokens, message }))
          expect(Exit.isFailure(exit)).toBe(true)
          expect(trace).toEqual([
            ['card', '17/1'],
            ['mermaid', '17/1']
          ])
        }
        const success = yield* client['ShareCapture.Ready']({ tokens: [mermaid, card], message })
        expect(success).toEqual({ exit: { _tag: 'Success', value: undefined }, cuts: [] })
        expect(trace[2]).toEqual(['ready', '17/1', message])
        const command = {
          requestId: 7,
          payload: { kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' }
        }
        listeners.card(command)
        yield* Deferred.await(observed)
        expect(received[2]).toEqual({
          _tag: 'Observation',
          token: card,
          epoch: 'epoch',
          sequence: 1,
          value: command
        })
        const mermaidCommand = {
          requestId: 8,
          payload: { source: 'graph LR; a-->b', format: 'png', theme: 'dark' }
        }
        listeners.mermaid(mermaidCommand)
        yield* Deferred.await(mermaidObservation)
        expect(received[3]).toEqual({
          _tag: 'Observation',
          token: mermaid,
          epoch: 'epoch',
          sequence: 1,
          value: mermaidCommand
        })
        yield* Fiber.interrupt(cardFiber)
        const closed = yield* Effect.exit(
          client['ShareCapture.Ready']({ tokens: [card, mermaid], message })
        )
        expect(Exit.isFailure(closed)).toBe(true)
        expect(prefixes).toBe(1)
        const replacementReady = yield* Deferred.make()
        const replacementFiber = yield* Effect.forkScoped(
          client['ShareCapture.Watch']().pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                if (event._tag === 'Registered') {
                  Deferred.doneUnsafe(replacementReady, Exit.succeed(event.token))
                }
              })
            )
          )
        )
        const replacement = yield* Deferred.await(replacementReady)
        const replaced = yield* Effect.exit(
          client['ShareCapture.Ready']({ tokens: [card, mermaid], message })
        )
        expect(Exit.isFailure(replaced)).toBe(true)
        expect(prefixes).toBe(1)
        const renewed = yield* client['ShareCapture.Ready']({
          tokens: [replacement, mermaid],
          message
        })
        expect(renewed.exit._tag).toBe('Success')
        expect(prefixes).toBe(2)
        yield* Fiber.interrupt(replacementFiber)
        yield* Fiber.interrupt(mermaidFiber)
      })
  )
  expect(listeners).toEqual({})
  expect(trace).toEqual([
    ['card', '17/1'],
    ['mermaid', '17/1'],
    ['ready', '17/1', message],
    ['off-card'],
    ['card', '17/1'],
    ['ready', '17/1', message],
    ['off-card'],
    ['off-mermaid']
  ])
})

for (const mode of ['empty', 'not-ready', 'window-gone']) {
  it(`capture delivery preserves the git-loaded hidden owner's failure trace: ${mode}`, async () => {
    const run = async (native) => {
      const trace = []
      const timers = []
      let ready
      let window
      let host
      class Window {
        constructor() {
          window = this
          trace.push('create')
          this.webContents = {
            setBackgroundThrottling: (value) => trace.push(['throttle', value]),
            isDestroyed: () => false,
            send: (channel, message) => {
              trace.push(['send', channel, message])
              queueMicrotask(() => {
                if (mode === 'window-gone') {
                  host.destroyShareCaptureWindow()
                } else {
                  answer({ requestId: message.requestId, width: 0, height: 0 })
                }
              })
            }
          }
        }
        isDestroyed() {
          return false
        }
        on() {}
        destroy() {
          trace.push('destroy')
        }
        loadURL(url) {
          trace.push(['load', url])
          queueMicrotask(() =>
            mode === 'not-ready' ? timers[0]() : answer({ requestId: 0, width: 1, height: 1 })
          )
          return Promise.resolve()
        }
      }
      const answer = (message) => {
        trace.push(['ready', message])
        if (native) {
          host.rpcDelivery.ready(window.webContents, message)
        } else {
          ready({ sender: window.webContents }, message)
        }
      }
      const deps = {
        BrowserWindow: Window,
        clipboard: { writeImage() {} },
        nativeImage: {},
        ipcMain: {
          on: (_channel, callback) => {
            trace.push('listen-ready')
            ready = callback
          }
        }
      }
      const mocks = {
        '@shared/constants': { APP_PROTOCOL_SCHEME: 'vidbee://' },
        '@shared/types/mermaid-export': require('../src/shared/types/mermaid-export.ts'),
        '../../compatibility/shared/types/share-card': require('../src/shared/types/share-card.ts'),
        electron: deps,
        '../../renderer/src/transport/DocumentDelivery.errors': {},
        '../legacy/foundation-windows': { registerFoundationWindow() {} },
        '../utils/logger': {
          scopedLoggers: { window: { warn: (value) => trace.push(['warn', value]) } }
        },
        './share-image-split': {}
      }
      const globals = {
        queueMicrotask,
        setTimeout: (callback, ms) => {
          trace.push(['timer', ms])
          timers.push(callback)
          return callback
        },
        clearTimeout: () => trace.push('clear-timer')
      }
      const exported = native
        ? loadEntry('apps/desktop/src/main/lib/share-capture-window.ts', mocks, globals)
        : loadBase('apps/desktop/src/main/lib/share-capture-window.ts', mocks, globals)
      host = exported.createShareCaptureHost(deps)
      const result = await outcome(() =>
        host.captureShareCardPng({ kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' })
      )
      expect(result._tag).toBe('Failure')
      return { trace, message: result.error.message }
    }
    const expected = await run(false)
    const actual = await run(true)
    expect(actual).toEqual(expected)
  })
}

it('Player Watch delivers ordered commands without replay and releases its source', async () => {
  let publish
  let released = 0
  const streams = makeDownloadsStreams({
    server,
    epoch: 'epoch',
    coalesce: () => {
      throw new Error('unexpected downloads')
    }
  })
  const values = await rpc(
    PlayerRpcs,
    makePlayerHandlers(streams),
    Layer.mergeAll(
      Layer.succeed(PlayerDelivery, {
        listen: (document, receive) => {
          expect(document).toBe('17/1')
          publish = receive
          return () => {
            released++
          }
        }
      }),
      Layer.succeed(require('../src/main/lib/Player.service.ts').Player, {})
    ),
    (client) =>
      Effect.gen(function* () {
        const registration = yield* Deferred.make()
        const observed = []
        const fiber = yield* Effect.forkScoped(
          client['Player.WatchIconMenu']().pipe(
            Stream.take(4),
            Stream.runForEach((value) =>
              Effect.sync(() => {
                observed.push(value)
                if (value._tag === 'Registered') {
                  Deferred.doneUnsafe(registration, Exit.succeed(value.token))
                }
              })
            )
          )
        )
        const token = yield* Deferred.await(registration)
        expect(observed).toEqual([{ _tag: 'Registered', token, epoch: 'epoch' }])
        for (const command of ['next', 'previous', 'toggle']) {
          publish(command)
        }
        yield* Fiber.join(fiber)
        expect(observed).toEqual([
          { _tag: 'Registered', token, epoch: 'epoch' },
          ...['next', 'previous', 'toggle'].map((value, index) => ({
            _tag: 'Observation',
            token,
            epoch: 'epoch',
            sequence: index + 1,
            value
          }))
        ])
        return observed
      })
  )
  expect(values).toHaveLength(4)
  expect(released).toBe(1)
})
