import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { test } from 'node:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as S from 'effect/Schema'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'
import { layer as exportLayer } from '../src/main/lib/DesktopExport.layer'
import { DesktopExport } from '../src/main/lib/DesktopExport.service'
import { layer as posterLayer } from '../src/main/lib/LocalPoster.layer'
import { LocalPoster } from '../src/main/lib/LocalPoster.service'
import { MainFailure } from '../src/main/lib/MainFailure.errors'
import { layer as playableLayer } from '../src/main/lib/PlayableMedia.layer'
import { PlayableMedia } from '../src/main/lib/PlayableMedia.service'
import { layer as playerLayer } from '../src/main/lib/Player.layer'
import { Player } from '../src/main/lib/Player.service'
import { layer as cacheLayer } from '../src/main/lib/ThumbnailCache.layer'
import { ThumbnailCache } from '../src/main/lib/ThumbnailCache.service'
import { APP_PROTOCOL_SCHEME } from '../src/shared/constants'

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0x00])

const messageOf = (error) => {
  const current = error instanceof Error ? error : Cause.squash(error)
  if (S.is(MainFailure)(current)) {
    return current.legacyMessage
  }
  return current instanceof Error ? current.message : String(current)
}

const runPort = (effect) => Effect.runPromise(effect)

const cachePathFor = (url) => {
  const hash = crypto.createHash('sha1').update(url).digest('hex')
  return path.join('/fixture/user/thumbnails', hash)
}

const makeCacheFs = (seed, fetchBody) => {
  const files = new Map(seed)
  const ops: string[] = []
  const note = (name, filePath) => {
    if (String(filePath).includes('.tmp')) {
      return
    }
    ops.push(`${name} ${filePath}`)
  }
  const stat = async (filePath) => {
    note('stat', filePath)
    const bytes = files.get(filePath)
    if (!bytes) {
      const error = new Error('missing')
      error.code = 'ENOENT'
      throw error
    }
    return { isFile: () => true, size: bytes.length, mtimeMs: 4 }
  }
  const disk = {
    userDataPath: () => '/fixture/user',
    existsSync: (filePath) => files.has(filePath) || filePath === '/fixture/user/thumbnails',
    mkdirSync: (directory) => {
      note('mkdir', directory)
    },
    randomId: () => 'temp',
    logError: () => {
      ops.push('log')
    },
    readFile: async (filePath) => {
      note('read', filePath)
      const bytes = files.get(filePath)
      if (!bytes) {
        throw new Error('missing')
      }
      return Buffer.from(bytes)
    },
    rename: async (from, to) => {
      const bytes = files.get(from)
      if (bytes) {
        files.set(to, bytes)
      }
      files.delete(from)
      note('rename', to)
    },
    rm: async (filePath) => {
      files.delete(filePath)
    },
    stat,
    unlink: async (filePath) => {
      note('unlink', filePath)
      files.delete(filePath)
    },
    writeFile: async (filePath, bytes) => {
      files.set(filePath, Uint8Array.from(bytes))
    },
    fetchThumbnail: async (url) => {
      ops.push(`fetch ${url}`)
      const body = await fetchBody(url)
      return { buffer: Buffer.from(body.buffer), contentType: body.contentType }
    }
  }
  const promises = {
    stat,
    readFile: disk.readFile,
    unlink: disk.unlink,
    writeFile: async (filePath, bytes) => {
      files.set(filePath, Uint8Array.from(bytes))
    },
    rename: disk.rename,
    rm: disk.rm
  }
  return { disk, ops, promises, files }
}

const loadCache = (promises, fetchThumbnail) => {
  const load = sourceLoader({
    $require: (id, filename) => {
      if (!String(filename).endsWith('thumbnail-cache.ts')) {
        return undefined
      }
      if (id === 'electron') {
        return { app: { getPath: () => '/fixture/user' } }
      }
      if (id === '../utils/logger') {
        return { scopedLoggers: { thumbnail: { error() {} } } }
      }
      if (id === 'node:fs') {
        return { existsSync: () => true, mkdirSync() {} }
      }
      if (id === 'node:fs/promises') {
        return promises
      }
      if (id === './thumbnail-download') {
        return {
          fetchThumbnail,
          writeThumbnailAtomically: async (destination, buffer) => {
            const temporary = `${destination}.legacy.tmp`
            await promises.writeFile(temporary, buffer)
            await promises.rename(temporary, destination)
            await promises.rm(temporary)
          }
        }
      }
      return undefined
    }
  })
  return load('apps/desktop/src/main/lib/thumbnail-cache.ts')
}

test('thumbnail cache matches the legacy url, eviction and null boundary', async () => {
  const remote = 'https://cdn.example/thumb.png'
  const hashed = `${cachePathFor(remote)}.jpg`
  const cases = [
    { url: '', seed: [], fetchBody: () => Promise.reject(new Error('unused')) },
    {
      url: `${APP_PROTOCOL_SCHEME}thumbnails/a.jpg`,
      seed: [],
      fetchBody: () => Promise.reject(new Error('unused'))
    },
    { url: 'file:///clip.png', seed: [], fetchBody: () => Promise.reject(new Error('unused')) },
    {
      url: 'data:image/png;base64,aaaa',
      seed: [],
      fetchBody: () => Promise.reject(new Error('unused'))
    },
    {
      url: remote,
      seed: [[hashed, png]],
      fetchBody: () => Promise.reject(new Error('lookup failed'))
    },
    {
      url: remote,
      seed: [],
      fetchBody: () => Promise.resolve({ buffer: jpeg, contentType: 'image/jpeg' })
    }
  ]
  for (const item of cases) {
    const legacyStore = makeCacheFs(item.seed, item.fetchBody)
    const portStore = makeCacheFs(item.seed, item.fetchBody)
    const legacyModule = loadCache(legacyStore.promises, async (url) => {
      legacyStore.ops.push(`fetch ${url}`)
      const body = await item.fetchBody(url)
      return { buffer: Buffer.from(body.buffer), contentType: body.contentType }
    })
    const legacy = await new legacyModule.ThumbnailCache('/fixture/user').getThumbnailUrl(item.url)
    const ported = await runPort(
      ThumbnailCache.pipe(
        Effect.flatMap((cache) => cache.pathFor(item.url)),
        Effect.provide(cacheLayer(portStore.disk))
      )
    )
    assert.equal(ported, legacy)
    assert.deepEqual(
      portStore.ops.filter((op) => op.startsWith('unlink') || op.startsWith('fetch')),
      legacyStore.ops.filter((op) => op.startsWith('unlink') || op.startsWith('fetch'))
    )
  }
})

test('local poster matches the legacy miss, cache hit and seek arguments', async () => {
  const execs: (readonly string[])[] = []
  const files = new Map([
    ['/library/still.png', { size: 8, mtimeMs: 3 }],
    ['/fixture/user/thumbnails/poster-cached.jpg', { size: 12, mtimeMs: 1 }]
  ])
  const statOf = async (filePath) => {
    const info = files.get(filePath)
    if (!info) {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    }
    return { isFile: () => true, size: info.size, mtimeMs: info.mtimeMs }
  }
  const load = sourceLoader({
    $require: (id, filename) => {
      const name = String(filename)
      if (!(name.endsWith('local-poster.ts') || name.endsWith('local-poster-args.ts'))) {
        return undefined
      }
      if (id === 'electron') {
        return { app: { getPath: () => '/fixture/user' } }
      }
      if (id === '../utils/logger') {
        return { scopedLoggers: { thumbnail: { debug() {}, error() {} } } }
      }
      if (id === './ffmpeg-manager') {
        return {
          ffmpegManager: { ensureInitialized: async () => 'ffmpeg', getPath: () => 'ffmpeg' }
        }
      }
      if (id === 'node:fs') {
        return { existsSync: () => true, mkdirSync() {} }
      }
      if (id === 'node:child_process') {
        return { execFile() {} }
      }
      if (id === 'node:fs/promises') {
        return {
          stat: statOf,
          readdir: async () => ['still.png'],
          rename: async () => undefined,
          rm: async () => undefined
        }
      }
      return undefined
    }
  })
  const legacyModule = load('apps/desktop/src/main/lib/local-poster.ts')
  const legacyCache = new legacyModule.LocalPosterCache('/fixture/user', 2)
  const disk = {
    userDataPath: () => '/fixture/user',
    existsSync: () => true,
    mkdirSync: () => undefined,
    stat: statOf,
    readdir: async () => ['still.png'],
    rename: async () => undefined,
    rm: async () => undefined,
    ffmpeg: async () => 'ffmpeg',
    exec: async (_binary, args) => {
      execs.push(args)
      return 3
    },
    pid: 7,
    logDebug: () => undefined
  }
  const missed = await legacyCache.getPosterUrl({
    filePath: '/library/clip.mp4',
    directory: '/library'
  })
  const portMiss = await runPort(
    LocalPoster.pipe(
      Effect.flatMap((poster) =>
        poster.pathFor({ filePath: '/library/clip.mp4', directory: '/library' })
      ),
      Effect.provide(posterLayer(disk))
    )
  )
  assert.equal(portMiss, missed)
  assert.equal(portMiss, null)
  assert.equal(execs.length, 0)
  const key = crypto.createHash('sha1').update('/library/still.png:3:8').digest('hex')
  files.set(`/fixture/user/thumbnails/poster-${key}.jpg`, { size: 20, mtimeMs: 2 })
  const legacyHit = await legacyCache.getPosterUrl({ filePath: '/library/still.png' })
  const portHit = await runPort(
    LocalPoster.pipe(
      Effect.flatMap((poster) => poster.pathFor({ filePath: '/library/still.png' })),
      Effect.provide(posterLayer(disk))
    )
  )
  assert.equal(portHit, legacyHit)
  assert.equal(String(portHit).includes(`poster-${key}.jpg`), true)
  files.delete(`/fixture/user/thumbnails/poster-${key}.jpg`)
  files.set('/library/clip.mp4', { size: 40, mtimeMs: 9 })
  const loadExec = sourceLoader({
    $require: (id, filename) => {
      const name = String(filename)
      if (!(name.endsWith('local-poster.ts') || name.endsWith('local-poster-args.ts'))) {
        return undefined
      }
      if (id === 'electron') {
        return { app: { getPath: () => '/fixture/user' } }
      }
      if (id === '../utils/logger') {
        return { scopedLoggers: { thumbnail: { debug() {}, error() {} } } }
      }
      if (id === './ffmpeg-manager') {
        return {
          ffmpegManager: { ensureInitialized: async () => 'ffmpeg', getPath: () => 'ffmpeg' }
        }
      }
      if (id === 'node:fs') {
        return { existsSync: () => true, mkdirSync() {} }
      }
      if (id === 'node:fs/promises') {
        return {
          stat: statOf,
          readdir: async () => [],
          rename: async () => undefined,
          rm: async () => undefined
        }
      }
      if (id === 'node:child_process') {
        return {
          execFile: (_binary, args, _options, callback) => {
            execs.push(args)
            const done = typeof callback === 'function' ? callback : _options
            done(Object.assign(new Error('ffmpeg exited 3'), { code: 3 }))
          }
        }
      }
      return undefined
    }
  })
  execs.length = 0
  const renderedModule = loadExec('apps/desktop/src/main/lib/local-poster.ts')
  const RenderedPoster = renderedModule.LocalPosterCache
  const rendered = await new RenderedPoster('/fixture/user', 2).getPosterUrl({
    filePath: '/library/clip.mp4'
  })
  const portRendered = await runPort(
    LocalPoster.pipe(
      Effect.flatMap((poster) => poster.pathFor({ filePath: '/library/clip.mp4' })),
      Effect.provide(
        posterLayer({
          ...disk,
          exec: async (_binary, args) => {
            execs.push(args)
            return 3
          }
        })
      )
    )
  )
  assert.equal(rendered, null)
  assert.equal(portRendered, null)
  assert.equal(
    execs.some((args) => args.includes('-ss') && args.includes('1')),
    true
  )
})

test('player detach during prepare matches the legacy path and missing-file error', async () => {
  let release: (value: { readonly mode: string; readonly playablePath: string }) => void = () =>
    undefined
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const logs: string[] = []
  const prepared = { mode: 'remux', playablePath: '/fixture/preview/clip.mp4' }
  const load = sourceLoader({
    $require: (id, filename) => {
      if (!String(filename).endsWith('player-host.ts')) {
        return undefined
      }
      if (id === 'electron') {
        return { app: { getPath: () => '/fixture' } }
      }
      if (id === 'node:fs') {
        return { existsSync: (filePath) => filePath !== '/missing.mp4' }
      }
      if (id === '../../shared/utils/native-playable') {
        return { isNativelyPlayableAudio: () => false }
      }
      if (id === '../utils/logger') {
        return {
          scopedLoggers: { player: { info: (...args) => logs.push(args.join(' ')), warn() {} } }
        }
      }
      if (id === './ffmpeg-manager') {
        return {
          ffmpegManager: { ensureInitialized: async () => 'ffmpeg', getPath: () => 'ffmpeg' }
        }
      }
      if (id === './playable-media') {
        return { preparePlayableMedia: async () => pending }
      }
      return undefined
    }
  })
  const legacy = load('apps/desktop/src/main/lib/player-host.ts').getPlayerHost()
  const legacyAttach = legacy.attach({ filePath: '/clip.mp4' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  await legacy.detach()
  release(prepared)
  const legacyResult = await legacyAttach
  const portLogs: string[] = []
  let portRelease: (value: { readonly mode: string; readonly playablePath: string }) => void = () =>
    undefined
  const portPending = new Promise((resolve) => {
    portRelease = resolve
  })
  const host = {
    cacheDir: () => path.join('/fixture', 'html5-preview'),
    exists: (filePath) => filePath !== '/missing.mp4',
    ffmpegPath: async () => 'ffmpeg',
    logInfo: (...args) => {
      portLogs.push(args.join(' '))
    },
    logWarn: () => undefined,
    nativeAudio: () => false,
    syncIconMenu: () => undefined,
    prepare: async (_ffmpeg, _file, cacheDir) => {
      assert.equal(cacheDir, path.join('/fixture', 'html5-preview'))
      return portPending
    }
  }
  const ported = await runPort(
    Effect.gen(function* () {
      const player = yield* Player
      const fiber = yield* Effect.forkChild(player.attach({ filePath: '/clip.mp4' }))
      yield* Effect.yieldNow
      yield* player.detach
      portRelease(prepared)
      return yield* Fiber.join(fiber)
    }).pipe(Effect.provide(playerLayer(host)))
  )
  assert.equal(ported.playablePath, legacyResult.playablePath)
  assert.deepEqual(portLogs, logs)
  await assert.rejects(() => legacy.attach({ filePath: '/missing.mp4' }), {
    message: 'Media file is missing: /missing.mp4'
  })
  const missing = await runPort(
    Effect.exit(
      Player.pipe(
        Effect.flatMap((player) => player.attach({ filePath: '/missing.mp4' })),
        Effect.provide(playerLayer(host))
      )
    )
  )
  assert.equal(Exit.isFailure(missing), true)
  if (Exit.isFailure(missing)) {
    assert.equal(messageOf(Cause.squash(missing.cause)), 'Media file is missing: /missing.mp4')
  }
})

test('playable prepare matches the legacy cache directory and exit strings', async () => {
  const script = [
    { code: 7, signal: null },
    { code: 9, signal: null }
  ]
  const mkdir: string[] = []
  const load = sourceLoader({
    $require: (id, filename) => {
      if (!String(filename).endsWith('playable-media.ts')) {
        return undefined
      }
      if (id === '@vidbee/task-queue-legacy/process') {
        return { backgroundChildSpawnOptions: () => ({}), lowerChildPriority() {} }
      }
      if (id === 'node:fs') {
        return {
          existsSync: () => false,
          mkdirSync: (directory) => mkdir.push(directory),
          renameSync() {},
          statSync: () => ({ mtimeMs: 5, size: 9, isFile: () => true }),
          unlinkSync() {}
        }
      }
      if (id === 'node:child_process') {
        return {
          execFile: (_cmd, _args, _options, callback) => {
            const done = typeof callback === 'function' ? callback : _options
            done(null, { stdout: 'h264,video,yuv420p\naac,audio,\n', stderr: '' })
          },
          spawn: () => {
            const child = new EventEmitter()
            child.stderr = new EventEmitter()
            child.pid = 1
            const next = script.shift()
            queueMicrotask(() => child.emit('close', next.code, next.signal))
            return child
          }
        }
      }
      return undefined
    }
  })
  const legacy = load('apps/desktop/src/main/lib/playable-media.ts')
  const legacyError = await legacy
    .preparePlayableMedia('ffmpeg', '/library/clip.mkv', { cacheDir: '/fixture/preview' })
    .then(
      () => undefined,
      (error) => error
    )
  const runs = [
    { code: 7, signal: null, stderr: '' },
    { code: 9, signal: null, stderr: '' }
  ]
  const portMkdir: string[] = []
  const portError = await runPort(
    Effect.exit(
      PlayableMedia.pipe(
        Effect.flatMap((media) => media.prepare('ffmpeg', '/library/clip.mkv', '/fixture/preview')),
        Effect.provide(
          playableLayer({
            exists: () => false,
            mkdir: (directory) => portMkdir.push(directory),
            platform: process.platform,
            probe: async () => ({ audio: 'aac', video: 'h264', videoPixFmt: 'yuv420p' }),
            rename: () => undefined,
            run: async () => {
              const next = runs.shift()
              return next
            },
            stat: () => ({ mtimeMs: 5, size: 9 }),
            unlink: () => undefined
          })
        )
      )
    )
  )
  assert.equal(messageOf(Cause.squash(portError.cause)), legacyError.message)
  assert.equal(legacyError.message, 'ffmpeg exited with code 7')
  assert.deepEqual(portMkdir, mkdir)
  assert.equal(mkdir.includes('/fixture/preview'), true)
})

test('export store load and wx flag match the legacy writer', async () => {
  const loads: string[] = []
  const flags: string[] = []
  const load = sourceLoader({
    $require: (id, filename) => {
      if (!String(filename).endsWith('markdown-export.ts')) {
        return undefined
      }
      if (id === 'electron') {
        return {
          BrowserWindow: class {
            isDestroyed() {
              return false
            }
            destroy() {}
          }
        }
      }
      if (id === './agent-chat-store') {
        return {
          getAgentChatStore: () => ({
            get: (threadId) => {
              loads.push(threadId)
              return { artifacts: [] }
            }
          })
        }
      }
      if (id === './agent-media') {
        return { readAgentArtifactImage: async () => new Uint8Array() }
      }
      if (id === '../../compatibility/shared/agent-markdown') {
        return { embedArtifactImages: async (markdown) => markdown }
      }
      if (id === './markdown-pdf') {
        return {
          markdownToPrintableHtml: (markdown) => markdown,
          printHtmlToPdf: async () => Buffer.from('pdf'),
          type: {}
        }
      }
      if (id === 'node:fs/promises') {
        return {
          mkdtemp: async (prefix) => `${prefix}dir`,
          rm: async () => undefined,
          writeFile: async (_file, _bytes, options) => {
            if (options?.flag) {
              flags.push(String(options.flag))
            }
          }
        }
      }
      return undefined
    }
  })
  const legacy = load('apps/desktop/src/main/lib/markdown-export.ts')
  await legacy.writeMarkdownPdf(
    '/fixture/out.pdf',
    { markdown: 'Body', threadId: 'thread-1' },
    undefined,
    true
  )
  await legacy.writeMarkdownPdf(
    '/fixture/out.pdf',
    { markdown: 'Body', threadId: 'thread-1', artifacts: [] },
    undefined,
    false
  )
  const portFlags: string[] = []
  const portLoads: string[] = []
  const access = {
    embed: async (markdown) => markdown,
    loadArtifacts: async (threadId) => {
      portLoads.push(threadId)
      return []
    },
    printPdf: async () => Uint8Array.from([1]),
    renderHtml: (markdown) => markdown,
    writeFile: async (_file, _bytes, flag) => {
      portFlags.push(flag)
    }
  }
  await runPort(
    DesktopExport.pipe(
      Effect.flatMap((service) =>
        Effect.gen(function* () {
          yield* service.writePdf('/fixture/out.pdf', { markdown: 'Body', threadId: 'thread-1' })
          yield* service.writePdf('/fixture/out.pdf', {
            markdown: 'Body',
            threadId: 'thread-1',
            artifacts: [],
            overwrite: false
          })
        })
      ),
      Effect.provide(exportLayer(access))
    )
  )
  assert.deepEqual(portLoads, loads)
  assert.deepEqual(portFlags, flags)
  assert.deepEqual(loads, ['thread-1'])
  assert.deepEqual(flags, ['w', 'wx'])
})
