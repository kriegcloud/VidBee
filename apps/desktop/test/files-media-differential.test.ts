import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as S from 'effect/Schema'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'
import { layer as exportLayer } from '../src/main/lib/DesktopExport.layer'
import { DesktopExport } from '../src/main/lib/DesktopExport.service'
import { layer as filesLayer } from '../src/main/lib/Files.layer'
import { Files } from '../src/main/lib/Files.service'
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
  if (error === undefined || error === null) {
    return undefined
  }
  const current = error instanceof Error ? error : Cause.squash(error)
  if (S.is(MainFailure)(current)) {
    return current.legacyMessage
  }
  return current instanceof Error ? current.message : String(current)
}

const thrownOf = (exit) => {
  if (!Exit.isFailure(exit)) {
    return undefined
  }
  const failure = Cause.squash(exit.cause)
  return S.is(MainFailure)(failure) ? failure.original : failure
}

const runPort = (effect) => Effect.runPromise(effect)
const pause = () => new Promise((resolve) => setTimeout(resolve, 20))

// Legacy modules run in a vm realm, so their arrays and option objects are not
// reference-equal to the host values the port records. Copy enumerable fields
// into host objects before comparing a whole trace.
const stable = (value, seen = new WeakSet()) => {
  if (typeof value !== 'object' || value === null) {
    return value
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message }
  }
  if (ArrayBuffer.isView(value)) {
    return { bytes: Buffer.from(value).toString('hex') }
  }
  if (seen.has(value)) {
    return '[circular]'
  }
  seen.add(value)
  if (Array.isArray(value)) {
    return Array.from(value, (item) => stable(item, seen))
  }
  const copy = {}
  for (const key of Object.keys(value)) {
    copy[key] = stable(value[key], seen)
  }
  return copy
}
const same = (actual, expected) => assert.deepEqual(stable(actual), stable(expected))

const cryptoStub = new Proxy(crypto, {
  get(target, property, receiver) {
    if (property === 'randomUUID') {
      return () => 'temp'
    }
    const value = Reflect.get(target, property, receiver)
    return typeof value === 'function' ? value.bind(target) : value
  }
})

const cachePathFor = (url) => {
  const hash = crypto.createHash('sha1').update(url).digest('hex')
  return path.join('/fixture/user/thumbnails', hash)
}

const makeCacheSide = (seed, fetchBody) => {
  const files = new Map(seed)
  const trace: unknown[] = []
  const note = (row) => {
    trace.push(row)
  }
  const stat = async (filePath) => {
    note(['stat', filePath])
    const bytes = files.get(filePath)
    if (!bytes) {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    }
    return { isFile: () => true, size: bytes.length, mtimeMs: 4 }
  }
  const writeFile = async (filePath, bytes, options) => {
    const flag = typeof options === 'string' ? options : options?.flag
    note(['write', filePath, flag ?? null])
    files.set(filePath, Uint8Array.from(bytes))
  }
  const rename = async (from, to) => {
    const bytes = files.get(from)
    if (bytes) {
      files.set(to, bytes)
    }
    files.delete(from)
    note(['rename', from, to])
  }
  const rm = async (filePath) => {
    files.delete(filePath)
    note(['rm', filePath])
  }
  const disk = {
    userDataPath: () => '/fixture/user',
    existsSync: (filePath) => files.has(filePath),
    mkdirSync: (directory, options) => {
      note(['mkdir', directory, options ?? null])
    },
    randomId: () => 'temp',
    logError: (message, error) => {
      note(['log', message, error instanceof Error ? error.message : String(error)])
    },
    readFile: async (filePath) => {
      note(['read', filePath])
      const bytes = files.get(filePath)
      if (!bytes) {
        throw new Error('missing')
      }
      return Buffer.from(bytes)
    },
    rename,
    rm,
    stat,
    unlink: async (filePath) => {
      note(['unlink', filePath])
      files.delete(filePath)
    },
    writeFile,
    fetchThumbnail: async (url) => {
      note(['fetch', url])
      const body = await fetchBody(url)
      return { buffer: Buffer.from(body.buffer), contentType: body.contentType }
    }
  }
  return { disk, trace, files, stat, writeFile, rename, rm }
}

const loadCache = (side, fetchThumbnail) => {
  const fsPromises = {
    stat: side.stat,
    readFile: side.disk.readFile,
    unlink: side.disk.unlink,
    writeFile: side.writeFile,
    rename: side.rename,
    rm: side.rm
  }
  const download = sourceLoader({
    'node:crypto': cryptoStub,
    'node:fs/promises': fsPromises
  })('apps/desktop/src/main/lib/thumbnail-download.ts')
  const load = sourceLoader({
    'node:crypto': cryptoStub,
    'node:fs': {
      existsSync: (filePath) => side.files.has(filePath),
      mkdirSync: (directory, options) => {
        side.trace.push(['mkdir', directory, options ?? null])
      }
    },
    'node:fs/promises': fsPromises,
    $require: (id, filename) => {
      if (!String(filename).endsWith('thumbnail-cache.ts')) {
        return undefined
      }
      if (id === 'electron') {
        return { app: { getPath: () => '/fixture/user' } }
      }
      if (id === '../utils/logger') {
        return {
          scopedLoggers: {
            thumbnail: {
              error: (message, error) => {
                side.trace.push([
                  'log',
                  message,
                  error instanceof Error ? error.message : String(error)
                ])
              }
            }
          }
        }
      }
      if (id === './thumbnail-download') {
        return { fetchThumbnail, writeThumbnailAtomically: download.writeThumbnailAtomically }
      }
      return undefined
    }
  })
  return load('apps/desktop/src/main/lib/thumbnail-cache.ts')
}

test('thumbnail cache matches mkdir, wx rename, the log prefix and same-url dedup', async () => {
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
    },
    {
      url: remote,
      seed: [],
      fetchBody: () => Promise.reject(new Error('fetch failed'))
    }
  ]
  for (const item of cases) {
    const legacySide = makeCacheSide(item.seed, item.fetchBody)
    const portSide = makeCacheSide(item.seed, item.fetchBody)
    const legacyModule = loadCache(legacySide, async (url) => {
      legacySide.trace.push(['fetch', url])
      const body = await item.fetchBody(url)
      return { buffer: Buffer.from(body.buffer), contentType: body.contentType }
    })
    const legacy = await new legacyModule.ThumbnailCache('/fixture/user').getThumbnailUrl(item.url)
    const ported = await runPort(
      ThumbnailCache.pipe(
        Effect.flatMap((cache) => cache.pathFor(item.url)),
        Effect.provide(cacheLayer(portSide.disk))
      )
    )
    assert.equal(ported, legacy)
    same(portSide.trace, legacySide.trace)
  }
  let release: (value?: unknown) => void
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const body = () => gate.then(() => ({ buffer: png, contentType: 'image/png' }))
  const legacySide = makeCacheSide([], body)
  const portSide = makeCacheSide([], body)
  const legacyModule = loadCache(legacySide, async (url) => {
    legacySide.trace.push(['fetch', url])
    const fetched = await body()
    return { buffer: Buffer.from(fetched.buffer), contentType: fetched.contentType }
  })
  const legacyCache = new legacyModule.ThumbnailCache('/fixture/user')
  const left = legacyCache.getThumbnailUrl(remote)
  const right = legacyCache.getThumbnailUrl(remote)
  await pause()
  const portCache = await runPort(
    ThumbnailCache.pipe(
      Effect.provide(
        cacheLayer({
          ...portSide.disk,
          fetchThumbnail: async (url) => {
            portSide.trace.push(['fetch', url])
            const fetched = await body()
            return { buffer: Buffer.from(fetched.buffer), contentType: fetched.contentType }
          }
        })
      )
    )
  )
  const portLeft = runPort(portCache.pathFor(remote))
  const portRight = runPort(portCache.pathFor(remote))
  await pause()
  assert.equal(legacySide.trace.filter((row) => row[0] === 'fetch').length, 1)
  assert.equal(portSide.trace.filter((row) => row[0] === 'fetch').length, 1)
  release()
  const legacyUrls = await Promise.all([left, right])
  const portUrls = await Promise.all([portLeft, portRight])
  same(portUrls, legacyUrls)
  same(portSide.trace, legacySide.trace)
  assert.equal(
    portSide.trace.some(
      (row) => row[0] === 'write' && row[2] === 'wx' && String(row[1]).endsWith('.temp.tmp')
    ),
    true
  )
  assert.equal(
    portSide.trace.some((row) => row[0] === 'mkdir' && row[2]?.recursive === true),
    true
  )
  assert.equal(
    portSide.trace.some((row) => row[0] === 'rename'),
    true
  )
})

const posterStat = (files) => async (filePath) => {
  const info = files.get(filePath)
  if (!info) {
    throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  }
  return { isFile: () => true, size: info.size, mtimeMs: info.mtimeMs }
}

const loadPoster = (files, _trace, execFile) => {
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
      if (id === 'node:fs/promises') {
        return {
          stat: posterStat(files),
          readdir: async () => ['still.png'],
          rename: async () => undefined,
          rm: async () => undefined
        }
      }
      if (id === 'node:child_process') {
        return { execFile }
      }
      return undefined
    }
  })
  return load('apps/desktop/src/main/lib/local-poster.ts')
}

test('local poster matches seek order, exec options, the render cap and same-key dedup', async () => {
  const files = new Map([
    ['/library/still.png', { size: 8, mtimeMs: 3 }],
    ['/library/a.mp4', { size: 4, mtimeMs: 1 }],
    ['/library/b.mp4', { size: 4, mtimeMs: 1 }],
    ['/library/c.mp4', { size: 4, mtimeMs: 1 }],
    ['/library/clip.mp4', { size: 40, mtimeMs: 9 }]
  ])
  const legacyTrace: unknown[] = []
  const portTrace: unknown[] = []
  let release: (value?: unknown) => void
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const record = (trace, args, options) => {
    trace.push({
      args: [...args],
      options: { timeout: options?.timeout ?? null, windowsHide: options?.windowsHide ?? null }
    })
  }
  const legacyModule = loadPoster(files, legacyTrace, (_binary, args, options, callback) => {
    record(legacyTrace, args, options)
    gate.then(() => callback(Object.assign(new Error('ffmpeg exited 3'), { code: 3 })))
  })
  const legacyCache = new legacyModule.LocalPosterCache('/fixture/user', 2)
  const disk = {
    userDataPath: () => '/fixture/user',
    existsSync: () => true,
    mkdirSync: () => undefined,
    stat: posterStat(files),
    readdir: async () => ['still.png'],
    rename: async () => undefined,
    rm: async () => undefined,
    ffmpeg: async () => 'ffmpeg',
    exec: (_binary, args, options) => {
      record(portTrace, args, options)
      return gate.then(() => 3)
    },
    pid: process.pid,
    logDebug: () => undefined
  }
  const portService = await runPort(LocalPoster.pipe(Effect.provide(posterLayer(disk))))
  const legacyJobs = ['/library/a.mp4', '/library/b.mp4', '/library/c.mp4'].map((filePath) =>
    legacyCache.getPosterUrl({ filePath })
  )
  const portRendered = await runPort(
    Effect.gen(function* () {
      const fibers = yield* Effect.forEach(
        ['/library/a.mp4', '/library/b.mp4', '/library/c.mp4'],
        (filePath) => Effect.forkChild(portService.pathFor({ filePath })),
        { concurrency: 1 }
      )
      yield* Effect.promise(() => pause())
      return yield* Effect.sync(() => {
        assert.equal(legacyTrace.length, 2)
        assert.equal(portTrace.length, 2)
        release()
        return fibers
      }).pipe(
        Effect.flatMap((fibers) =>
          Effect.forEach(fibers, (fiber) => Fiber.join(fiber), { concurrency: 1 })
        )
      )
    })
  )
  const legacyRendered = await Promise.all(legacyJobs)
  same(portRendered, legacyRendered)
  assert.deepEqual(portRendered, [null, null, null])
  same(portTrace, legacyTrace)
  const portSeek = portTrace.filter((row) =>
    row.args.some((arg) => String(arg).endsWith('/library/a.mp4'))
  )
  assert.equal(portSeek[0].args.includes('-ss'), true)
  assert.equal(portSeek[0].args.includes('1'), true)
  assert.equal(portSeek[1].args.includes('-ss'), false)
  assert.deepEqual(portSeek[0].options, { timeout: 20_000, windowsHide: true })

  const dedupeLegacy: unknown[] = []
  const dedupePort: unknown[] = []
  let dedupeRelease: (value?: unknown) => void
  const dedupeGate = new Promise((resolve) => {
    dedupeRelease = resolve
  })
  const dedupeModule = loadPoster(files, dedupeLegacy, (_binary, args, options, callback) => {
    record(dedupeLegacy, args, options)
    dedupeGate.then(() => callback(Object.assign(new Error('ffmpeg exited 3'), { code: 3 })))
  })
  const dedupeCache = new dedupeModule.LocalPosterCache('/fixture/user', 2)
  const first = dedupeCache.getPosterUrl({ filePath: '/library/clip.mp4' })
  await pause()
  const second = dedupeCache.getPosterUrl({ filePath: '/library/clip.mp4' })
  const dedupeDisk = {
    ...disk,
    exec: (_binary, args, options) => {
      record(dedupePort, args, options)
      return dedupeGate.then(() => 3)
    }
  }
  const dedupeService = await runPort(LocalPoster.pipe(Effect.provide(posterLayer(dedupeDisk))))
  const portFirst = runPort(dedupeService.pathFor({ filePath: '/library/clip.mp4' }))
  await pause()
  const portSecond = runPort(dedupeService.pathFor({ filePath: '/library/clip.mp4' }))
  await pause()
  assert.equal(dedupeLegacy.length, 1)
  assert.equal(dedupePort.length, 1)
  dedupeRelease()
  same([await first, await second], [null, null])
  same(await Promise.all([portFirst, portSecond]), [null, null])
  same(dedupePort, dedupeLegacy)
})

test('player mode, success and warn logs, and dispose match the legacy host', async () => {
  const boom = new Error('prepare failed')
  const prepared = { mode: 'remux', playablePath: '/fixture/preview/clip.mp4' }
  const loadHost = (prepare, logs) => {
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
          return { isNativelyPlayableAudio: (filePath) => String(filePath).endsWith('.mp3') }
        }
        if (id === '../utils/logger') {
          return {
            scopedLoggers: {
              player: {
                info: (...args) => logs.push(['info', ...args]),
                warn: (...args) => logs.push(['warn', ...args])
              }
            }
          }
        }
        if (id === './ffmpeg-manager') {
          return {
            ffmpegManager: { ensureInitialized: async () => 'ffmpeg', getPath: () => 'ffmpeg' }
          }
        }
        if (id === './playable-media') {
          return { preparePlayableMedia: prepare }
        }
        return undefined
      }
    })
    return load('apps/desktop/src/main/lib/player-host.ts').getPlayerHost()
  }
  const legacyLogs: unknown[] = []
  const portLogs: unknown[] = []
  const legacy = loadHost(async () => prepared, legacyLogs)
  const host = {
    cacheDir: () => path.join('/fixture', 'html5-preview'),
    exists: (filePath) => filePath !== '/missing.mp4',
    ffmpegPath: async () => 'ffmpeg',
    logInfo: (...args) => {
      portLogs.push(['info', ...args])
    },
    logWarn: (...args) => {
      portLogs.push(['warn', ...args])
    },
    nativeAudio: (filePath) => String(filePath).endsWith('.mp3'),
    syncIconMenu: () => undefined,
    prepare: async () => prepared
  }
  const legacySuccess = await legacy.attach({ filePath: '/clip.mp3' })
  const portSuccess = await runPort(
    Player.pipe(
      Effect.flatMap((player) => player.attach({ filePath: '/clip.mp3' })),
      Effect.provide(playerLayer(host))
    )
  )
  same(portSuccess, legacySuccess)
  assert.equal(portSuccess.playablePath, '/clip.mp3')
  same(portLogs, legacyLogs)
  assert.equal(
    portLogs.some(
      (row) => row[0] === 'info' && row[1] === 'Prepared in-page media:' && row[2] === 'original'
    ),
    true
  )

  const legacyWarn: unknown[] = []
  const portWarn: unknown[] = []
  const warned = loadHost(async () => {
    throw boom
  }, legacyWarn)
  await assert.rejects(
    () => warned.attach({ filePath: '/clip.mp4' }),
    (error) => error === boom
  )
  const portExit = await runPort(
    Effect.exit(
      Player.pipe(
        Effect.flatMap((player) => player.attach({ filePath: '/clip.mp4' })),
        Effect.provide(
          playerLayer({
            ...host,
            logInfo: (...args) => portWarn.push(['info', ...args]),
            logWarn: (...args) => portWarn.push(['warn', ...args]),
            prepare: async () => {
              throw boom
            }
          })
        )
      )
    )
  )
  assert.equal(thrownOf(portExit), boom)
  same(portWarn, legacyWarn)
  assert.equal(portWarn[0][1], 'Failed to prepare in-page media:')
  assert.equal(portWarn[0][3], boom)
  assert.equal(legacyWarn[0][3], boom)

  let release: (value?: unknown) => void
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const legacyDisposeLogs: unknown[] = []
  const portDisposeLogs: unknown[] = []
  const disposing = loadHost(async () => pending, legacyDisposeLogs)
  const inflight = disposing.attach({ filePath: '/clip.mp4' })
  await disposing.dispose()
  release(prepared)
  const disposed = await inflight
  let portRelease: (value?: unknown) => void
  const portPending = new Promise((resolve) => {
    portRelease = resolve
  })
  const disposedPort = await runPort(
    Effect.gen(function* () {
      const player = yield* Player
      const fiber = yield* Effect.forkChild(player.attach({ filePath: '/clip.mp4' }))
      yield* Effect.yieldNow
      yield* player.dispose
      portRelease(prepared)
      return yield* Fiber.join(fiber)
    }).pipe(
      Effect.provide(
        playerLayer({
          ...host,
          logInfo: (...args) => portDisposeLogs.push(['info', ...args]),
          logWarn: (...args) => portDisposeLogs.push(['warn', ...args]),
          prepare: async () => portPending
        })
      )
    )
  )
  same(disposedPort, disposed)
  assert.equal(disposedPort.playablePath, prepared.playablePath)
  same(portDisposeLogs, legacyDisposeLogs)
  assert.equal(portDisposeLogs.length, 0)
})

const childOf = (script) => {
  const child = new EventEmitter()
  child.stderr = new EventEmitter()
  child.pid = 4
  const next = script.shift()
  queueMicrotask(() => {
    if (next?.stderr) {
      child.stderr.emit('data', next.stderr)
    }
    const exitCode = next === undefined || next.code === undefined ? 0 : next.code
    child.emit('close', exitCode, next?.signal ?? null)
  })
  return child
}

const playableLoader = (platform, script, trace) => {
  const spawnOptions = () => ({ detached: platform !== 'win32' })
  const load = sourceLoader({
    $process: new Proxy(process, {
      get: (target, key) => (key === 'platform' ? platform : target[key])
    }),
    $require: (id, filename) => {
      if (!String(filename).endsWith('playable-media.ts')) {
        return undefined
      }
      if (id === '@vidbee/task-queue-legacy/process') {
        return {
          backgroundChildSpawnOptions: spawnOptions,
          lowerChildPriority: (pid) => {
            trace.push(['priority', pid])
          }
        }
      }
      if (id === 'node:fs') {
        return {
          existsSync: () => false,
          mkdirSync: (directory, options) => {
            trace.push(['mkdir', directory, options])
          },
          renameSync() {},
          statSync: () => ({ mtimeMs: 5, size: 9, isFile: () => true }),
          unlinkSync() {}
        }
      }
      if (id === 'node:child_process') {
        return {
          execFile: (command, args, options, callback) => {
            const done = typeof callback === 'function' ? callback : options
            trace.push(['execFile', command, [...args]])
            done(null, { stdout: script.stdout, stderr: '' })
          },
          spawn: (command, args, options) => {
            trace.push([
              'spawn',
              command,
              [...args],
              { detached: options.detached, stdio: [...options.stdio] }
            ])
            return childOf(script.closes)
          }
        }
      }
      return undefined
    }
  })
  return load('apps/desktop/src/main/lib/playable-media.ts')
}

const runPlayable = async (filePath, platform, stdout, closes) => {
  const legacyTrace: unknown[] = []
  const portTrace: unknown[] = []
  const legacyCloses = closes.map((row) => ({ ...row }))
  const portCloses = closes.map((row) => ({ ...row }))
  const legacy = playableLoader(platform, { stdout, closes: legacyCloses }, legacyTrace)
  const legacyResult = await legacy
    .preparePlayableMedia('ffmpeg', filePath, { cacheDir: '/fixture/preview' })
    .then(
      (value) => ({ value, error: undefined }),
      (error) => ({ value: undefined, error })
    )
  let index = 0
  const portResult = await runPort(
    Effect.exit(
      PlayableMedia.pipe(
        Effect.flatMap((media) => media.prepare('ffmpeg', filePath, '/fixture/preview')),
        Effect.provide(
          playableLayer({
            platform,
            exists: () => false,
            mkdir: (directory, options) => {
              portTrace.push(['mkdir', directory, options])
            },
            rename: () => undefined,
            unlink: () => undefined,
            stat: () => ({ mtimeMs: 5, size: 9 }),
            backgroundChildSpawnOptions: () => ({ detached: platform !== 'win32' }),
            lowerChildPriority: (pid) => {
              portTrace.push(['priority', pid])
            },
            execFile: (command, args) => {
              portTrace.push(['execFile', command, [...args]])
              return Promise.resolve({ stdout })
            },
            spawn: (command, args, options) => {
              portTrace.push([
                'spawn',
                command,
                [...args],
                { detached: options.detached, stdio: [...options.stdio] }
              ])
              const next = portCloses[index] ?? { code: 0, signal: null }
              index += 1
              const stderrListeners: unknown[] = []
              const closeListeners: unknown[] = []
              queueMicrotask(() => {
                if (next.stderr) {
                  for (const listener of stderrListeners) {
                    listener(next.stderr)
                  }
                }
                for (const listener of closeListeners) {
                  listener(next.code ?? null, next.signal ?? null)
                }
              })
              return {
                pid: 4,
                stderr: { on: (_event, listener) => stderrListeners.push(listener) },
                on: (event, listener) => {
                  if (event === 'close') {
                    closeListeners.push(listener)
                  }
                }
              }
            }
          })
        )
      )
    )
  )
  const portValue = Exit.isSuccess(portResult) ? portResult.value : undefined
  const portError = Exit.isFailure(portResult) ? thrownOf(portResult) : undefined
  same(portTrace, legacyTrace)
  same(portValue ?? null, legacyResult.value ?? null)
  assert.equal(messageOf(portError), messageOf(legacyResult.error))
  return { trace: portTrace, value: portValue, error: portError }
}

test('playable prepare matches probe argv, stderr, pixfmt, webm and win32 codecs', async () => {
  const probeArgs = [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_name,codec_type,pix_fmt',
    '-of',
    'csv=p=0',
    '/library/clip.mkv'
  ]
  const boom = await runPlayable('/library/clip.mkv', 'linux', 'mpeg2video,video,\nac3,audio,\n', [
    { code: 3, signal: null, stderr: Buffer.from('boom') }
  ])
  assert.equal(messageOf(boom.error), 'boom')
  assert.deepEqual(boom.trace[0], ['execFile', 'ffprobe', probeArgs])
  const signaled = await runPlayable(
    '/library/clip.mkv',
    'linux',
    'mpeg2video,video,\nac3,audio,\n',
    [{ code: null, signal: 'SIGKILL', stderr: Buffer.alloc(0) }]
  )
  assert.equal(messageOf(signaled.error), 'ffmpeg exited with signal SIGKILL')
  const empty = await runPlayable(
    '/library/clip.mkv',
    'linux',
    'h264,video,yuv420p\naac,audio,\n',
    [{ code: 0, signal: null, stderr: Buffer.alloc(0) }]
  )
  assert.equal(messageOf(empty.error), 'ffmpeg produced an empty preview file')
  const capped = await runPlayable(
    '/library/clip.mkv',
    'linux',
    'mpeg2video,video,\nac3,audio,\n',
    [{ code: 3, signal: null, stderr: Buffer.alloc(70_000, 97) }]
  )
  assert.equal(messageOf(capped.error).length, 64 * 1024)
  const yuv = await runPlayable('/library/clip.mp4', 'linux', 'h264,video,yuv444p\naac,audio,\n', [
    { code: 0, signal: null, stderr: Buffer.alloc(0) }
  ])
  assert.equal(messageOf(yuv.error), 'ffmpeg produced an empty preview file')
  assert.equal(
    yuv.trace.some((row) => row[0] === 'spawn' && row[2].includes('libx264')),
    true
  )
  const plain = await runPlayable('/library/clip.mp4', 'linux', 'h264,video,\naac,audio,\n', [])
  assert.equal(plain.value.mode, 'original')
  assert.equal(
    plain.trace.some((row) => row[0] === 'spawn'),
    false
  )
  const webm = await runPlayable(
    '/library/clip.webm',
    'linux',
    'vp9,video,yuv420p\nopus,audio,\n',
    []
  )
  assert.equal(webm.value.mode, 'original')
  const windows = await runPlayable(
    '/library/clip.mp4',
    'win32',
    'av1,video,yuv420p\naac,audio,\n',
    [{ code: 0, signal: null, stderr: Buffer.alloc(0) }]
  )
  assert.equal(messageOf(windows.error), 'ffmpeg produced an empty preview file')
  assert.equal(
    windows.trace.some((row) => row[0] === 'spawn' && row[3].detached === false),
    true
  )
  const image = await runPlayable(
    '/library/clip.mp4',
    'linux',
    'mjpeg,video,yuvj420p\nh264,video,yuv420p\naac,audio,\n',
    []
  )
  assert.equal(image.value.mode, 'original')
})

test('export bytes, mkdtemp, partition and rm match a nonempty store', async () => {
  const artifact = { name: 'shot.png' }
  const legacyTrace: unknown[] = []
  const portTrace: unknown[] = []
  const html = new Map()
  const load = sourceLoader({
    $require: (id, filename) => {
      if (!String(filename).endsWith('markdown-export.ts')) {
        return undefined
      }
      if (id === 'electron') {
        return {
          BrowserWindow: class {
            constructor(options) {
              legacyTrace.push(['partition', options.webPreferences.partition])
            }
            isDestroyed() {
              return false
            }
            destroy() {}
            webContents = { setWindowOpenHandler() {} }
          }
        }
      }
      if (id === './agent-chat-store') {
        return { getAgentChatStore: () => ({ get: () => ({ artifacts: [artifact] }) }) }
      }
      if (id === './agent-media') {
        return { readAgentArtifactImage: async () => new Uint8Array() }
      }
      if (id === '../../compatibility/shared/agent-markdown') {
        return {
          embedArtifactImages: async (markdown, artifacts) =>
            `${markdown}\n${artifacts[0]?.name ?? ''}`
        }
      }
      if (id === './markdown-pdf') {
        return {
          markdownToPrintableHtml: (markdown) => markdown,
          printHtmlToPdf: async (htmlPath, createWindow) => {
            createWindow()
            return Buffer.from(html.get(htmlPath) ?? '')
          }
        }
      }
      if (id === 'node:fs/promises') {
        return {
          mkdtemp: async (prefix) => {
            legacyTrace.push(['mkdtemp', prefix])
            return `${prefix}dir`
          },
          rm: async (directory, options) => {
            legacyTrace.push(['rm', directory, options])
          },
          writeFile: async (file, bytes, options) => {
            if (typeof options === 'string' || options === undefined) {
              html.set(file, String(bytes))
              legacyTrace.push(['html', file, String(bytes)])
              return
            }
            legacyTrace.push(['output', file, Buffer.from(bytes).toString('utf8'), options.flag])
          }
        }
      }
      if (id === 'node:os') {
        return { tmpdir: () => '/fixture/tmp' }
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
  const stored = new Map()
  await runPort(
    DesktopExport.pipe(
      Effect.flatMap((service) =>
        service.writePdf('/fixture/out.pdf', { markdown: 'Body', threadId: 'thread-1' })
      ),
      Effect.provide(
        exportLayer({
          embed: async (markdown, artifacts) => `${markdown}\n${artifacts[0]?.name ?? ''}`,
          loadArtifacts: async () => [{ name: 'shot.png' }],
          renderHtml: (markdown) => markdown,
          tmpdir: () => '/fixture/tmp',
          mkdtemp: async (prefix) => {
            portTrace.push(['mkdtemp', prefix])
            return `${prefix}dir`
          },
          writeHtml: async (file, contents) => {
            stored.set(file, contents)
            portTrace.push(['html', file, contents])
          },
          printPdf: async (htmlPath, options) => {
            portTrace.push(['partition', options.partition])
            return new TextEncoder().encode(stored.get(htmlPath) ?? '')
          },
          rm: async (directory, options) => {
            portTrace.push(['rm', directory, options])
          },
          writeFile: async (file, bytes, flag) => {
            portTrace.push(['output', file, new TextDecoder().decode(bytes), flag])
          }
        })
      )
    )
  )
  same(portTrace, legacyTrace)
  assert.equal(String(portTrace.find((row) => row[0] === 'output')?.[2]).includes('shot.png'), true)
  assert.equal(
    String(portTrace.find((row) => row[0] === 'mkdtemp')?.[1]).endsWith('vidbee-pdf-'),
    true
  )
  assert.equal(portTrace.find((row) => row[0] === 'partition')?.[1], 'vidbee-pdf-vidbee-pdf-dir')
  assert.deepEqual(portTrace.find((row) => row[0] === 'rm')?.slice(1), [
    '/fixture/tmp/vidbee-pdf-dir',
    { recursive: true, force: true }
  ])
})

const loadFiles = (platform, electron, logs) => {
  const load = sourceLoader({
    $process: new Proxy(process, {
      get: (target, key) => (key === 'platform' ? platform : target[key])
    }),
    $require: (id, filename) => {
      if (!String(filename).endsWith('file-system-service.ts')) {
        return undefined
      }
      if (id === 'node:fs/promises') {
        return { stat: async () => ({ isFile: () => true, isDirectory: () => false }) }
      }
      if (id === 'node:child_process') {
        return {
          execFile: (_command, _args, options, callback) => {
            const done = typeof callback === 'function' ? callback : options
            done(new Error('clipboard failed'))
          },
          execSync: () => ''
        }
      }
      if (id.startsWith('node:')) {
        return undefined
      }
      if (id === 'electron') {
        return electron
      }
      if (id === 'electron-ipc-decorator') {
        return { IpcService: class {}, IpcMethod: () => () => {} }
      }
      if (id === '@vidbee/ui/lib/url-kind') {
        return { isBrowserOpenableUrl: (url) => String(url).startsWith('https:') }
      }
      if (id === '../../utils/logger') {
        return {
          scopedLoggers: {
            system: {
              warn: (...args) => logs.push(args),
              error: (...args) => logs.push(args)
            }
          }
        }
      }
      if (id === '../legacy/Files.entry') {
        return { bindFiles() {}, IpcMethod: () => () => {} }
      }
      if (id === 'node:fs/promises') {
        return { stat: async () => ({ isFile: () => true, isDirectory: () => false }) }
      }
      return {}
    }
  })
  return load('apps/desktop/src/main/ipc/services/file-system-service.ts')
}

test('files external open, clipboard payloads and non-darwin share match the legacy service', async () => {
  const refusal = new Error('blocked')
  const legacyLogs: unknown[] = []
  const portLogs: unknown[] = []
  const legacyElectron = {
    shell: {
      openExternal: async () => {
        throw refusal
      }
    },
    clipboard: { read: () => 'file:///tmp/a\n', writeBuffer: () => undefined },
    Notification: { isSupported: () => false },
    ShareMenu: class {
      constructor() {
        legacyLogs.push(['share'])
      }
    },
    BrowserWindow: { getFocusedWindow: () => undefined },
    dialog: {}
  }
  const legacyModule = loadFiles('linux', legacyElectron, legacyLogs)
  const legacy = new legacyModule.FileSystemService()
  const opened = await legacy.openExternal({}, 'https://example.test')
  const refused = await legacy.openExternal({}, 'file:///tmp/a')
  const shared = await legacy.shareFile(
    {},
    { data: new Uint8Array([1]).buffer, fileName: 'clip.png' }
  )
  const filesHost = (overrides) => ({
    platform: 'linux',
    portableDir: null,
    homedir: () => '/fixture/home',
    xdgDownload: () => '/fixture/downloads',
    clipboardRead: () => '',
    fileUrlToPath: (url) => url,
    showOpen: async () => ({ canceled: true, filePaths: [] }),
    showSave: async () => ({ canceled: true }),
    focused: () => false,
    stat: async () => ({ isFile: () => true, isDirectory: () => false }),
    writeText: async () => undefined,
    writeBytes: async () => undefined,
    readSample: async () => new Uint8Array(),
    unlink: async () => undefined,
    rmdir: async () => undefined,
    readdir: async () => [],
    openPath: async () => '',
    openExternal: async () => undefined,
    reveal: () => undefined,
    isWebUrl: (url) => String(url).startsWith('https:'),
    execFile: async () => undefined,
    logWarn: (message) => portLogs.push([message]),
    logError: (message, error) => portLogs.push([message, error]),
    toFileUrl: (filePath) => pathToFileURL(filePath).toString(),
    writeClipboard: () => undefined,
    share: async () => true,
    notify: () => ({ supported: true, onClick: () => undefined, show: () => undefined }),
    trace: () => undefined,
    embedMarkdown: async (content) => content,
    attributeMarkdown: (content) => content,
    sourceMarkdown: (content) => content,
    writePdf: async () => undefined,
    captureShare: async () => [],
    saveShareParts: async () => ({ path: '/fixture/parts', count: 0 }),
    ...overrides
  })
  const portOpened = await runPort(
    Files.pipe(
      Effect.flatMap((files) => files.openExternal('https://example.test')),
      Effect.provide(
        filesLayer(
          filesHost({
            openExternal: async () => {
              throw refusal
            }
          })
        )
      )
    )
  )
  const portRefused = await runPort(
    Files.pipe(
      Effect.flatMap((files) => files.openExternal('file:///tmp/a')),
      Effect.provide(filesLayer(filesHost()))
    )
  )
  const shares: unknown[] = []
  const portShared = await runPort(
    Files.pipe(
      Effect.flatMap((files) =>
        files.shareFile({ data: Uint8Array.from([1]), fileName: 'clip.png' })
      ),
      Effect.provide(
        filesLayer(
          filesHost({
            share: async (fileName) => {
              shares.push(fileName)
              return true
            }
          })
        )
      )
    )
  )
  assert.equal(portOpened, opened)
  assert.equal(portOpened, false)
  assert.equal(portRefused, refused)
  assert.equal(portRefused, false)
  assert.equal(portShared, shared)
  assert.equal(portShared, false)
  same(shares, [])
  same(portLogs, legacyLogs)
  assert.equal(
    portLogs.some((row) => row[0] === 'Failed to open external URL:' && row[1] === refusal),
    true
  )
  assert.equal(
    portLogs.some((row) => row[0] === 'Refused to open a non-web URL externally'),
    true
  )

  for (const platform of ['linux', 'darwin', 'win32']) {
    const legacyWrites: unknown[] = []
    const portWrites: unknown[] = []
    const legacyErrors: unknown[] = []
    const portErrors: unknown[] = []
    const electron = {
      shell: {},
      clipboard: {
        read: () => 'file:///tmp/a\n',
        writeBuffer: (format, bytes) =>
          legacyWrites.push([format, Buffer.from(bytes).toString('hex')])
      },
      Notification: { isSupported: () => false },
      ShareMenu: class {},
      BrowserWindow: {},
      dialog: {}
    }
    const module = loadFiles(platform, electron, legacyErrors)
    const service = new module.FileSystemService()
    if (platform !== 'linux') {
      electron.shell = {}
    }
    const copied = await service.copyFileToClipboard({}, 'clip.mp4')
    const read = service.readClipboardFilePaths({})
    const portCopied = await runPort(
      Files.pipe(
        Effect.flatMap((files) => files.copyFileToClipboard('clip.mp4')),
        Effect.provide(
          filesLayer(
            filesHost({
              platform,
              execFile: async () => {
                throw new Error('clipboard failed')
              },
              logError: (message, error) =>
                portErrors.push([message, error instanceof Error ? error.message : String(error)]),
              writeClipboard: (format, bytes) =>
                portWrites.push([format, Buffer.from(bytes).toString('hex')])
            })
          )
        )
      )
    )
    const portRead = await runPort(
      Files.pipe(
        Effect.flatMap((files) => files.readClipboardFilePaths),
        Effect.provide(
          filesLayer(
            filesHost({
              platform,
              clipboardRead: () => 'file:///tmp/a\n',
              fileUrlToPath: (url) => {
                const parsed = new URL(url)
                return decodeURIComponent(parsed.pathname)
              }
            })
          )
        )
      )
    )
    assert.equal(portCopied, copied)
    assert.equal(portCopied, true)
    same(portWrites, legacyWrites)
    assert.equal(portWrites.length > 0, true)
    if (platform === 'darwin') {
      same(portRead, read)
      same(portRead, ['/tmp/a'])
    } else {
      same(portRead, [])
      same(read, [])
    }
  }
})
