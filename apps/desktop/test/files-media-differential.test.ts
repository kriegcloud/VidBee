import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { afterEach, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Scheduler from 'effect/Scheduler'
import * as S from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'
import { posterKey } from '../src/main/ipc/legacy/Thumbnail.entry'
import { layer as exportLayer } from '../src/main/lib/DesktopExport.layer'
import { DesktopExport } from '../src/main/lib/DesktopExport.service'
import { layer as filesLayer } from '../src/main/lib/Files.layer'
import { Files } from '../src/main/lib/Files.service'
import { LegacyOwnerRejection } from '../src/main/lib/LegacyOwnerRejection.model'
import { layer as posterLayer } from '../src/main/lib/LocalPoster.layer'
import { LocalPoster } from '../src/main/lib/LocalPoster.service'
import { MainFailure } from '../src/main/lib/MainFailure.errors'
import { makePosterTask } from '../src/main/lib/MediaFiles.driver'
import { layer as playableLayer } from '../src/main/lib/PlayableMedia.layer'
import { PlayableMedia } from '../src/main/lib/PlayableMedia.service'
import { layer as playerLayer } from '../src/main/lib/Player.layer'
import { Player } from '../src/main/lib/Player.service'
import { layer as cacheLayer } from '../src/main/lib/ThumbnailCache.layer'
import { ThumbnailCache } from '../src/main/lib/ThumbnailCache.service'
import { APP_PROTOCOL_SCHEME } from '../src/shared/constants'

// These fixtures have no folder of converted copies.
const idlePreviews = {
  basename: (filePath: string) => path.basename(filePath),
  isAbsolute: () => false,
  join: (directory: string, name: string) => path.join(directory, name),
  lstat: () => ({ isDirectory: () => false, isFile: () => false, mtimeMs: 1, size: 0 }),
  now: () => 1,
  readDirectory: () => [],
  unlink: () => undefined,
  utimes: () => undefined
}

// Extracted services must keep their Layer scope alive through all requests.
const posterScopes = new Set<Scope.Closeable>()
const livePoster = async (disk) => {
  const scope = Scope.makeUnsafe()
  posterScopes.add(scope)
  const context = await Effect.runPromise(Layer.buildWithScope(posterLayer(disk), scope))
  return Context.get(context, LocalPoster)
}
afterEach(async () => {
  for (const scope of posterScopes) {
    await Effect.runPromise(Scope.close(scope, Exit.void))
  }
  posterScopes.clear()
})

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
  return S.is(MainFailure)(failure) || S.is(LegacyOwnerRejection)(failure)
    ? failure.original
    : failure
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
    readHead: async (filePath) => {
      note(['read', filePath])
      const bytes = files.get(filePath)
      if (!bytes) {
        throw new Error('missing')
      }
      return Buffer.from(bytes).subarray(0, 256)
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
    open: async (filePath) => {
      const head = await side.disk.readHead(filePath)
      return {
        read: async (buffer) => ({ buffer, bytesRead: head.copy(buffer) }),
        close: async () => undefined
      }
    },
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
    },
    {
      url: 'https://cdn.example/plain.txt',
      seed: [],
      fetchBody: () =>
        Promise.resolve({ buffer: Uint8Array.from([1, 2, 3, 4]), contentType: 'text/plain' })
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
    if (item.url.endsWith('plain.txt')) {
      assert.equal(ported, null)
      assert.equal(
        portSide.trace.some(
          (row) => row[0] === 'log' && row[2] === 'Thumbnail response is not an image'
        ),
        true
      )
    }
  }
  const gate = Promise.withResolvers<void>()
  const legacyFetch = Promise.withResolvers<void>()
  const portFetch = Promise.withResolvers<void>()
  const body = () => gate.promise.then(() => ({ buffer: png, contentType: 'image/png' }))
  const legacySide = makeCacheSide([], body)
  const portSide = makeCacheSide([], body)
  const legacyModule = loadCache(legacySide, async (url) => {
    legacySide.trace.push(['fetch', url])
    legacyFetch.resolve()
    const fetched = await body()
    return { buffer: Buffer.from(fetched.buffer), contentType: fetched.contentType }
  })
  const legacyCache = new legacyModule.ThumbnailCache('/fixture/user')
  const left = legacyCache.getThumbnailUrl(remote)
  const right = legacyCache.getThumbnailUrl(remote)
  const portCache = await runPort(
    ThumbnailCache.pipe(
      Effect.provide(
        cacheLayer({
          ...portSide.disk,
          fetchThumbnail: async (url) => {
            portSide.trace.push(['fetch', url])
            portFetch.resolve()
            const fetched = await body()
            return { buffer: Buffer.from(fetched.buffer), contentType: fetched.contentType }
          }
        })
      )
    )
  )
  const portLeft = runPort(portCache.pathFor(remote))
  const portRight = runPort(portCache.pathFor(remote))
  try {
    await Promise.all([
      Promise.race([
        legacyFetch.promise,
        left.then(() => assert.fail('legacy fetch did not start'))
      ]),
      Promise.race([
        portFetch.promise,
        portLeft.then(() => assert.fail('ported fetch did not start'))
      ])
    ])
    assert.equal(legacySide.trace.filter((row) => row[0] === 'fetch').length, 1)
    assert.equal(portSide.trace.filter((row) => row[0] === 'fetch').length, 1)
  } finally {
    gate.resolve()
  }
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

const loadPoster = (files, notes, execFile, hooks = {}) => {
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
        return {
          scopedLoggers: {
            thumbnail: {
              debug: (...args) => notes?.push(['debug', ...args]),
              error() {}
            }
          }
        }
      }
      if (id === './ffmpeg-manager') {
        return {
          ffmpegManager: {
            ensureInitialized: hooks.ensureInitialized ?? (async () => 'ffmpeg'),
            getPath: () => 'ffmpeg'
          }
        }
      }
      if (id === 'node:fs') {
        return { existsSync: () => true, mkdirSync() {} }
      }
      if (id === 'node:fs/promises') {
        return {
          stat: hooks.stat ?? posterStat(files),
          readdir: hooks.readdir ?? (async () => ['still.png']),
          rename: hooks.rename ?? (async () => undefined),
          rm: async (filePath, options) => {
            notes?.push(['rm', filePath, options ?? null])
            if (hooks.rm) {
              await hooks.rm(filePath, options)
            }
          }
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
  // The fake host settles in microtasks. Drain a turn, not a timed sleep.
  const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve))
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
    trace.push({ args: [...args], options: { ...options } })
  }
  const legacyModule = loadPoster(files, null, (_binary, args, options, callback) => {
    record(legacyTrace, args, options)
    gate.then(() => callback(Object.assign(new Error('ffmpeg exited 3'), { code: 3 })))
  })
  const legacyCache = new legacyModule.LocalPosterCache('/fixture/user', 2)
  const disk = {
    key: posterKey,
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
  const portService = await livePoster(disk)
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
      yield* Effect.promise(() => nextTurn())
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
  const legacySeek = legacyTrace.filter((row) =>
    row.args.some((arg) => String(arg).endsWith('/library/a.mp4'))
  )
  same(portSeek[0].options, legacySeek[0].options)
  same(portSeek[0].options, { timeout: 20_000, windowsHide: true })

  const dedupeLegacy: unknown[] = []
  const dedupePort: unknown[] = []
  let dedupeRelease: (value?: unknown) => void
  const dedupeGate = new Promise((resolve) => {
    dedupeRelease = resolve
  })
  const dedupeModule = loadPoster(files, null, (_binary, args, options, callback) => {
    record(dedupeLegacy, args, options)
    dedupeGate.then(() => callback(Object.assign(new Error('ffmpeg exited 3'), { code: 3 })))
  })
  const dedupeCache = new dedupeModule.LocalPosterCache('/fixture/user', 2)
  const first = dedupeCache.getPosterUrl({ filePath: '/library/clip.mp4' })
  await nextTurn()
  const second = dedupeCache.getPosterUrl({ filePath: '/library/clip.mp4' })
  const dedupeDisk = {
    ...disk,
    exec: (_binary, args, options) => {
      record(dedupePort, args, options)
      return dedupeGate.then(() => 3)
    }
  }
  const dedupeService = await livePoster(dedupeDisk)
  const portFirst = runPort(dedupeService.pathFor({ filePath: '/library/clip.mp4' }))
  await nextTurn()
  const portSecond = runPort(dedupeService.pathFor({ filePath: '/library/clip.mp4' }))
  await nextTurn()
  assert.equal(dedupeLegacy.length, 1)
  assert.equal(dedupePort.length, 1)
  dedupeRelease()
  same([await first, await second], [null, null])
  same(await Promise.all([portFirst, portSecond]), [null, null])
  same(dedupePort, dedupeLegacy)
})

const posterDisk = (files, notes, exec, hooks = {}) => ({
  key: posterKey,
  userDataPath: () => '/fixture/user',
  existsSync: () => true,
  mkdirSync: () => undefined,
  stat: hooks.stat ?? posterStat(files),
  readdir: hooks.readdir ?? (async () => ['still.png']),
  rename: hooks.rename ?? (async () => undefined),
  rm: async (filePath, options) => {
    notes.push(['rm', filePath, options ?? null])
    if (hooks.rm) {
      await hooks.rm(filePath, options)
    }
  },
  ffmpeg: hooks.ffmpeg ?? (async () => 'ffmpeg'),
  exec,
  pid: process.pid,
  logDebug: (message, error) => {
    notes.push(['debug', message, error])
  }
})

test('poster outer failure logs the legacy debug line and removes the temp file with force', async () => {
  const files = new Map([['/library/clip.mp4', { size: 40, mtimeMs: 9 }]])
  const boom = new Error('ffmpeg missing')
  const legacyNotes: unknown[] = []
  const portNotes: unknown[] = []
  const legacyModule = loadPoster(
    files,
    legacyNotes,
    () => {
      throw new Error('exec should not run')
    },
    {
      ensureInitialized: async () => {
        throw boom
      }
    }
  )
  const legacy = await new legacyModule.LocalPosterCache('/fixture/user', 2).getPosterUrl({
    filePath: '/library/clip.mp4'
  })
  const ported = await runPort(
    LocalPoster.pipe(
      Effect.flatMap((poster) => poster.pathFor({ filePath: '/library/clip.mp4' })),
      Effect.provide(
        posterLayer(
          posterDisk(
            files,
            portNotes,
            async () => {
              throw new Error('exec should not run')
            },
            {
              ffmpeg: async () => {
                throw boom
              }
            }
          )
        )
      )
    )
  )
  assert.equal(ported, legacy)
  assert.equal(ported, null)
  same(portNotes, legacyNotes)
  assert.equal(portNotes[0][0], 'debug')
  assert.equal(portNotes[0][1], 'Failed to render local poster:')
  assert.equal(portNotes[0][2], boom)
  assert.equal(legacyNotes[0][2], boom)
  same(
    portNotes.filter((row) => row[0] === 'rm').map((row) => row[2]),
    [{ force: true }]
  )
})

test('poster miss removes the temp file with force and does not debug an exit code', async () => {
  const files = new Map([['/library/still.png', { size: 8, mtimeMs: 3 }]])
  const legacyNotes: unknown[] = []
  const portNotes: unknown[] = []
  const legacyModule = loadPoster(files, legacyNotes, (_binary, _args, _options, callback) => {
    callback(Object.assign(new Error('ffmpeg exited 3'), { code: 3 }))
  })
  const legacy = await new legacyModule.LocalPosterCache('/fixture/user', 2).getPosterUrl({
    filePath: '/library/still.png'
  })
  const ported = await runPort(
    LocalPoster.pipe(
      Effect.flatMap((poster) => poster.pathFor({ filePath: '/library/still.png' })),
      Effect.provide(posterLayer(posterDisk(files, portNotes, async () => 3)))
    )
  )
  assert.equal(ported, legacy)
  assert.equal(ported, null)
  same(portNotes, legacyNotes)
  same(
    portNotes.filter((row) => row[0] === 'debug'),
    []
  )
  same(
    portNotes.filter((row) => row[0] === 'rm').map((row) => row[2]),
    [{ force: true }]
  )
})

test('poster miss with a failing temp rm debugs that error and removes again', async () => {
  const files = new Map([['/library/still.png', { size: 8, mtimeMs: 3 }]])
  const rmError = new Error('rm refused')
  const failFirst = () => {
    let calls = 0
    return {
      rm: async () => {
        calls += 1
        if (calls === 1) {
          throw rmError
        }
      }
    }
  }
  const legacyNotes: unknown[] = []
  const portNotes: unknown[] = []
  const legacyModule = loadPoster(
    files,
    legacyNotes,
    (_binary, _args, _options, callback) => {
      callback(Object.assign(new Error('ffmpeg exited 3'), { code: 3 }))
    },
    failFirst()
  )
  const legacy = await new legacyModule.LocalPosterCache('/fixture/user', 2).getPosterUrl({
    filePath: '/library/still.png'
  })
  const ported = await runPort(
    LocalPoster.pipe(
      Effect.flatMap((poster) => poster.pathFor({ filePath: '/library/still.png' })),
      Effect.provide(posterLayer(posterDisk(files, portNotes, async () => 3, failFirst())))
    )
  )
  assert.equal(ported, legacy)
  assert.equal(ported, null)
  same(portNotes, legacyNotes)
  same(
    portNotes.filter((row) => row[0] !== 'exec').map((row) => row[0]),
    ['rm', 'debug', 'rm']
  )
  assert.equal(portNotes.find((row) => row[0] === 'debug')?.[2], rmError)
  assert.equal(legacyNotes.find((row) => row[0] === 'debug')?.[2], rmError)
})

test('cached poster urls are equal', async () => {
  const filePath = '/library/clip.mp4'
  const info = { size: 40, mtimeMs: 9 }
  const key = crypto
    .createHash('sha1')
    .update(`${filePath}:${info.mtimeMs}:${info.size}`)
    .digest('hex')
  const cached = path.join('/fixture/user', 'thumbnails', `poster-${key}.jpg`)
  const files = new Map([
    [filePath, info],
    [cached, { size: 12, mtimeMs: 2 }]
  ])
  const legacyNotes: unknown[] = []
  const portNotes: unknown[] = []
  const legacyModule = loadPoster(files, legacyNotes, () => {
    throw new Error('cached poster must not exec')
  })
  const legacyHit = await new legacyModule.LocalPosterCache('/fixture/user', 2).getPosterUrl({
    filePath
  })
  const portHit = await runPort(
    LocalPoster.pipe(
      Effect.flatMap((poster) => poster.pathFor({ filePath })),
      Effect.provide(
        posterLayer(
          posterDisk(files, portNotes, async () => {
            throw new Error('cached poster must not exec')
          })
        )
      )
    )
  )
  assert.equal(portHit, legacyHit)
  same(portHit, legacyHit)
  assert.equal(String(portHit).startsWith(`${APP_PROTOCOL_SCHEME}thumbnails/poster-`), true)
  same(portNotes, [])
  same(legacyNotes, [])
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
            ffmpegManager: {
              ensureInitialized: async () => '/resolved/ffmpeg',
              getPath: () => '/resolved/ffmpeg'
            }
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
  const legacyPrepared: unknown[] = []
  const portPrepared: unknown[] = []
  const legacy = loadHost(async (ffmpeg, filePath, options) => {
    legacyPrepared.push([ffmpeg, filePath, options?.cacheDir])
    return prepared
  }, legacyLogs)
  const host = {
    cacheDir: () => path.join('/fixture', 'html5-preview'),
    exists: (filePath) => filePath !== '/missing.mp4',
    ffmpegPath: async () => '/resolved/ffmpeg',
    logInfo: (...args) => {
      portLogs.push(['info', ...args])
    },
    logWarn: (...args) => {
      portLogs.push(['warn', ...args])
    },
    nativeAudio: (filePath) => String(filePath).endsWith('.mp3'),
    syncIconMenu: () => undefined,
    prepare: async (ffmpeg, filePath, cacheDir) => {
      portPrepared.push([ffmpeg, filePath, cacheDir])
      return prepared
    }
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
  const legacyVideo = await legacy.attach({ filePath: '/clip.mkv' })
  const portVideo = await runPort(
    Player.pipe(
      Effect.flatMap((player) => player.attach({ filePath: '/clip.mkv' })),
      Effect.provide(playerLayer(host))
    )
  )
  same(portVideo, legacyVideo)
  same(portPrepared, legacyPrepared)
  same(portPrepared, [['/resolved/ffmpeg', '/clip.mkv', path.join('/fixture', 'html5-preview')]])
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

test('player syncIconMenu forwards the icon state', async () => {
  const state = { canNext: false, canPrevious: true, canToggle: true, playing: false }
  const legacyStates: unknown[] = []
  const portStates: unknown[] = []
  const load = sourceLoader({
    $require: (id, filename) => {
      if (!String(filename).endsWith('player-service.ts')) {
        return undefined
      }
      if (id === '../../lib/app-icon-menu') {
        return { setAppIconMenuState: (next) => legacyStates.push(next) }
      }
      if (id === '../../lib/player-host') {
        return { getPlayerHost: () => ({}) }
      }
      if (id === '../legacy/Player.entry') {
        return { bindPlayer() {}, IpcMethod: () => () => {} }
      }
      if (id === 'electron-ipc-decorator') {
        return { IpcService: class {}, IpcMethod: () => () => {} }
      }
      return undefined
    }
  })
  const legacy = new (load('apps/desktop/src/main/ipc/services/player-service.ts').PlayerService)()
  legacy.syncIconMenu({}, state)
  await runPort(
    Player.pipe(
      Effect.flatMap((player) => player.syncIconMenu(state)),
      Effect.provide(
        playerLayer({
          cacheDir: () => '/fixture/preview',
          exists: () => true,
          ffmpegPath: async () => '/resolved/ffmpeg',
          logInfo: () => undefined,
          logWarn: () => undefined,
          nativeAudio: () => false,
          prepare: async () => ({ mode: 'original', playablePath: '/clip.mp4' }),
          syncIconMenu: (next) => portStates.push(next)
        })
      )
    )
  )
  same(portStates, legacyStates)
  same(portStates, [state])
})

const childOf = (script) => {
  const child = new EventEmitter()
  child.stderr = new EventEmitter()
  child.pid = 4
  const next = script.shift()
  queueMicrotask(() => {
    if (next?.error && child.listenerCount('error') > 0) {
      child.emit('error', next.error)
    }
    if (next?.stderr) {
      child.stderr.emit('data', next.stderr)
    }
    const exitCode = next === undefined || next.code === undefined ? 0 : next.code
    child.emit('close', exitCode, next?.signal ?? null)
  })
  return child
}

const spawnOptionsOf = (options) => {
  const recorded = {}
  for (const key of Object.keys(options)) {
    recorded[key] = key === 'stdio' ? [...options.stdio] : options[key]
  }
  return recorded
}

// One ffprobe answer from `codec,type,pixels` rows, with or without the container facts.
const probeAnswer = (rows, format = {}) =>
  JSON.stringify({
    format,
    streams: rows
      .split('\n')
      .filter((row) => row.includes(','))
      .map((row) => {
        const [codec_name, codec_type, pix_fmt] = row.split(',')
        return {
          codec_name,
          codec_type,
          ...(pix_fmt ? { pix_fmt } : {}),
          disposition: { default: 1, attached_pic: 0 }
        }
      })
  })
// A whole segment of four bytes, which names a Cues index.
const cuesHead = Buffer.from([0x18, 0x53, 0x80, 0x67, 0x84, 0x1c, 0x53, 0xbb, 0x6b])

const playableLoader = (platform, script, trace, host = {}) => {
  const exists = host.exists ?? (() => false)
  const stat = host.stat ?? (() => ({ mtimeMs: 5, size: 9, isFile: () => true }))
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
          closeSync() {},
          existsSync: (filePath) => exists(filePath),
          fstatSync: () => stat(),
          mkdirSync: (directory, options) => {
            trace.push(['mkdir', directory, options])
          },
          openSync: (filePath) => {
            trace.push(['head', filePath])
            return 3
          },
          readSync: (_file, target) => (host.head ?? Buffer.alloc(0)).copy(target),
          renameSync() {},
          statSync: (filePath) => stat(filePath),
          unlinkSync() {}
        }
      }
      if (id === 'node:child_process') {
        return {
          execFile: (command, args, options, callback) => {
            const done = typeof callback === 'function' ? callback : options
            trace.push(['execFile', command, [...args]])
            const finish = () => done(null, { stdout: script.stdout, stderr: '' })
            if (script.hold) {
              script.hold.then(finish)
              return
            }
            finish()
          },
          spawn: (command, args, options) => {
            trace.push(['spawn', command, [...args], spawnOptionsOf(options)])
            return childOf(script.closes)
          }
        }
      }
      return undefined
    }
  })
  return load('apps/desktop/src/main/lib/playable-media.ts')
}

const runPlayable = async (filePath, platform, rows, closes, host = {}) => {
  const stdout = probeAnswer(rows, host.format)
  const legacyTrace: unknown[] = []
  const portTrace: unknown[] = []
  const legacyCloses = closes.map((row) => ({ ...row }))
  const portCloses = closes.map((row) => ({ ...row }))
  const exists = host.exists ?? (() => false)
  const stat = host.stat ?? (() => ({ mtimeMs: 5, size: 9 }))
  const legacy = playableLoader(
    platform,
    { stdout, closes: legacyCloses, hold: host.hold },
    legacyTrace,
    { exists, head: host.head, stat: (filePath) => ({ ...stat(filePath), isFile: () => true }) }
  )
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
            exists,
            previews: idlePreviews,
            readHead: (target) => {
              portTrace.push(['head', target])
              return host.head ?? new Uint8Array()
            },
            mkdir: (directory, options) => {
              portTrace.push(['mkdir', directory, options])
            },
            rename: () => undefined,
            unlink: () => undefined,
            stat,
            backgroundChildSpawnOptions: () => ({ detached: platform !== 'win32' }),
            lowerChildPriority: (pid) => {
              portTrace.push(['priority', pid])
            },
            execFile: (command, args) => {
              portTrace.push(['execFile', command, [...args]])
              if (host.hold) {
                return host.hold.then(() => ({ stdout }))
              }
              return Promise.resolve({ stdout })
            },
            spawn: (command, args, options) => {
              portTrace.push(['spawn', command, [...args], spawnOptionsOf(options)])
              const next = portCloses[index] ?? { code: 0, signal: null }
              index += 1
              const stderrListeners: unknown[] = []
              const closeListeners: unknown[] = []
              const errorListeners: unknown[] = []
              queueMicrotask(() => {
                if (next.error && errorListeners.length > 0) {
                  for (const listener of errorListeners) {
                    listener(next.error)
                  }
                }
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
                  if (event === 'error') {
                    errorListeners.push(listener)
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
    'format=format_name,duration,start_time:stream=codec_type,codec_name,pix_fmt,start_time:stream_disposition=default,attached_pic',
    '-of',
    'json',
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
  const spawned = yuv.trace.find((row) => row[0] === 'spawn')
  same(spawned[3], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] })
  const spaced = await runPlayable(
    '/library/clip.mkv',
    'linux',
    'mpeg2video,video,\nac3,audio,\n',
    [{ code: 3, signal: null, stderr: Buffer.from('  boom \n') }]
  )
  assert.equal(messageOf(spaced.error), 'boom')
})

test('playable originals are cleared by the same single probe in both versions', async () => {
  const mkv = { format_name: 'matroska,webm', duration: '2.0' }
  const rows = 'h264,video,yuv420p\naac,audio,\n'
  const failed = [{ code: 0, signal: null, stderr: Buffer.alloc(0) }]
  const direct = await runPlayable('/library/clip.mkv', 'linux', rows, failed, {
    format: mkv,
    head: cuesHead
  })
  assert.equal(direct.value.mode, 'original')
  assert.equal(direct.value.playablePath, '/library/clip.mkv')
  assert.deepEqual(
    direct.trace.map((row) => row[0]),
    ['execFile', 'head']
  )
  const unindexed = await runPlayable('/library/clip.mkv', 'linux', rows, failed, { format: mkv })
  assert.equal(messageOf(unindexed.error), 'ffmpeg produced an empty preview file')
  const mov = await runPlayable('/library/clip.mov', 'win32', rows, failed, {
    format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '2.0' }
  })
  assert.equal(mov.value.mode, 'original')
  assert.deepEqual(
    mov.trace.map((row) => row[0]),
    ['execFile']
  )
})

test('playable child error matches the legacy rejection', async () => {
  const boom = new Error('spawn failed')
  const failed = await runPlayable(
    '/library/clip.mkv',
    'linux',
    'mpeg2video,video,\nac3,audio,\n',
    [{ error: boom, code: 7, signal: null, stderr: Buffer.alloc(0) }]
  )
  assert.equal(messageOf(failed.error), 'spawn failed')
  assert.equal(failed.error, boom)
})

test('playable inflight key includes mtime and size', async () => {
  let release = () => undefined
  const hold = new Promise((resolve) => {
    release = resolve
  })
  let legacyMtime = 10
  let portMtime = 10
  const legacyTrace: unknown[] = []
  const portTrace: unknown[] = []
  const legacy = playableLoader(
    'linux',
    { stdout: probeAnswer('mpeg2video,video,\nac3,audio,\n'), closes: [], hold },
    legacyTrace,
    {
      stat: () => ({ mtimeMs: legacyMtime++, size: 4, isFile: () => true })
    }
  )
  const legacyFirst = legacy.preparePlayableMedia('ffmpeg', '/library/clip.mkv', {
    cacheDir: '/fixture/preview'
  })
  await pause()
  const legacySecond = legacy.preparePlayableMedia('ffmpeg', '/library/clip.mkv', {
    cacheDir: '/fixture/preview'
  })
  await pause()
  assert.equal(legacyTrace.filter((row) => row[0] === 'execFile').length, 2)
  let index = 0
  const portCloses = [
    { code: 0, signal: null },
    { code: 0, signal: null }
  ]
  const ported = await runPort(
    PlayableMedia.pipe(
      Effect.provide(
        playableLayer({
          platform: 'linux',
          exists: () => false,
          previews: idlePreviews,
          readHead: () => new Uint8Array(),
          mkdir: () => undefined,
          rename: () => undefined,
          unlink: () => undefined,
          stat: () => ({ mtimeMs: portMtime++, size: 4 }),
          backgroundChildSpawnOptions: () => ({ detached: true }),
          lowerChildPriority: () => undefined,
          execFile: (command, args) => {
            portTrace.push(['execFile', command, [...args]])
            return hold.then(() => ({ stdout: probeAnswer('mpeg2video,video,\nac3,audio,\n') }))
          },
          spawn: () => {
            const next = portCloses[index] ?? { code: 0, signal: null }
            index += 1
            const closeListeners: unknown[] = []
            queueMicrotask(() => {
              for (const listener of closeListeners) {
                listener(next.code, next.signal)
              }
            })
            return {
              pid: 4,
              stderr: { on: () => undefined },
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
  const portFirst = runPort(ported.prepare('ffmpeg', '/library/clip.mkv', '/fixture/preview'))
  await pause()
  const portSecond = runPort(ported.prepare('ffmpeg', '/library/clip.mkv', '/fixture/preview'))
  await pause()
  assert.equal(portTrace.filter((row) => row[0] === 'execFile').length, 2)
  same(
    portTrace.filter((row) => row[0] === 'execFile').length,
    legacyTrace.filter((row) => row[0] === 'execFile').length
  )
  release()
  await Promise.allSettled([legacyFirst, legacySecond, portFirst, portSecond])
})

test('playable probe with no codecs is transcode', async () => {
  const legacyTrace: unknown[] = []
  const portTrace: unknown[] = []
  const legacy = playableLoader('linux', { stdout: '\n', closes: [] }, legacyTrace)
  const codecs = await legacy.probeMediaCodecs('ffprobe', '/library/clip.mkv')
  const probed = await runPort(
    PlayableMedia.pipe(
      Effect.flatMap((media) => media.probe('ffprobe', '/library/clip.mkv')),
      Effect.provide(
        playableLayer({
          platform: 'linux',
          exists: () => false,
          previews: idlePreviews,
          readHead: () => new Uint8Array(),
          mkdir: () => undefined,
          rename: () => undefined,
          unlink: () => undefined,
          stat: () => ({ mtimeMs: 5, size: 9 }),
          backgroundChildSpawnOptions: () => ({ detached: true }),
          lowerChildPriority: () => undefined,
          execFile: (command, args) => {
            portTrace.push(['execFile', command, [...args]])
            return Promise.resolve({ stdout: '\n' })
          },
          spawn: () => ({ pid: 4, stderr: { on: () => undefined }, on: () => undefined })
        })
      )
    )
  )
  same({ audio: codecs.audio ?? null, video: codecs.video ?? null }, { audio: null, video: null })
  same(
    portTrace.filter((row) => row[0] === 'execFile'),
    legacyTrace.filter((row) => row[0] === 'execFile')
  )
  assert.equal(probed.mode, 'transcode')
  assert.equal(probed.playablePath, '/library/clip.mkv')
})

test('playable empty file is unusable', async () => {
  const empty = await runPlayable(
    '/library/clip.mkv',
    'linux',
    'mpeg2video,video,\nac3,audio,\n',
    [{ code: 0, signal: null, stderr: Buffer.alloc(0) }],
    { exists: () => true, stat: () => ({ mtimeMs: 5, size: 0 }) }
  )
  assert.equal(messageOf(empty.error), 'ffmpeg produced an empty preview file')
  assert.equal(
    empty.trace.some((row) => row[0] === 'spawn'),
    true
  )
})

let exportTimeoutGate = Promise.resolve()
const withExportTimeout = async (run) => {
  const previous = exportTimeoutGate
  let release = () => undefined
  exportTimeoutGate = new Promise((resolve) => {
    release = resolve
  })
  await previous
  const delays: unknown[] = []
  const original = AbortSignal.timeout
  AbortSignal.timeout = (milliseconds) => {
    delays.push(milliseconds)
    return original.call(AbortSignal, milliseconds)
  }
  try {
    return await run(delays)
  } finally {
    AbortSignal.timeout = original
    release()
  }
}

test('export bytes, mkdtemp, partition and rm match a nonempty store', async () => {
  await withExportTimeout(async (delays) => {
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
    assert.equal(
      String(portTrace.find((row) => row[0] === 'output')?.[2]).includes('shot.png'),
      true
    )
    assert.equal(
      String(portTrace.find((row) => row[0] === 'mkdtemp')?.[1]).endsWith('vidbee-pdf-'),
      true
    )
    assert.equal(portTrace.find((row) => row[0] === 'partition')?.[1], 'vidbee-pdf-vidbee-pdf-dir')
    assert.deepEqual(portTrace.find((row) => row[0] === 'rm')?.slice(1), [
      '/fixture/tmp/vidbee-pdf-dir',
      { recursive: true, force: true }
    ])
    same(delays, [60_000, 60_000])
  })
})

test('export aborts before embed and keeps the 60s timeout', async () => {
  const reason = new Error('stopped')
  const controller = new AbortController()
  controller.abort(reason)
  const legacyEmbeds: unknown[] = []
  const portEmbeds: unknown[] = []
  await withExportTimeout(async (delays) => {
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
              get: () => {
                legacyEmbeds.push('load')
                return { artifacts: [{ name: 'shot.png' }] }
              }
            })
          }
        }
        if (id === './agent-media') {
          return { readAgentArtifactImage: async () => new Uint8Array() }
        }
        if (id === '../../compatibility/shared/agent-markdown') {
          return {
            embedArtifactImages: async () => {
              legacyEmbeds.push('embed')
              return 'embedded'
            }
          }
        }
        if (id === './markdown-pdf') {
          return {
            markdownToPrintableHtml: (markdown) => markdown,
            printHtmlToPdf: async () => Buffer.from('')
          }
        }
        if (id === 'node:fs/promises') {
          return {
            mkdtemp: async (prefix) => `${prefix}dir`,
            rm: async () => undefined,
            writeFile: async () => undefined
          }
        }
        if (id === 'node:os') {
          return { tmpdir: () => '/fixture/tmp' }
        }
        return undefined
      }
    })
    const legacy = load('apps/desktop/src/main/lib/markdown-export.ts')
    await assert.rejects(
      () =>
        legacy.writeMarkdownPdf(
          '/fixture/out.pdf',
          { markdown: 'Body', threadId: 'thread-1' },
          controller.signal,
          true
        ),
      (error) => error === reason
    )
    const portExit = await runPort(
      Effect.exit(
        DesktopExport.pipe(
          Effect.flatMap((service) =>
            service.writePdf(
              '/fixture/out.pdf',
              { markdown: 'Body', threadId: 'thread-1' },
              controller.signal
            )
          ),
          Effect.provide(
            exportLayer({
              embed: async () => {
                portEmbeds.push('embed')
                return 'embedded'
              },
              loadArtifacts: async () => {
                portEmbeds.push('load')
                return [{ name: 'shot.png' }]
              },
              renderHtml: (markdown) => markdown,
              tmpdir: () => '/fixture/tmp',
              mkdtemp: async (prefix) => `${prefix}dir`,
              writeHtml: async () => undefined,
              printPdf: async () => new Uint8Array(),
              rm: async () => undefined,
              writeFile: async () => undefined
            })
          )
        )
      )
    )
    assert.equal(thrownOf(portExit), reason)
    same(portEmbeds, legacyEmbeds)
    same(portEmbeds, [])
    same(delays, [60_000, 60_000])
  })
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
    createBytes: async () => true,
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

const mediaFilesHost = (overrides) => ({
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
  createBytes: async () => true,
  readSample: async () => new Uint8Array(),
  unlink: async () => undefined,
  rmdir: async () => undefined,
  readdir: async () => [],
  openPath: async () => '',
  openExternal: async () => undefined,
  reveal: () => undefined,
  isWebUrl: (url) => String(url).startsWith('https:'),
  execFile: async () => undefined,
  logWarn: () => undefined,
  logError: () => undefined,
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

test('non-darwin mac files settings returns false', async () => {
  const legacyOpens: unknown[] = []
  const portOpens: unknown[] = []
  const legacyLogs: unknown[] = []
  const portLogs: unknown[] = []
  const electron = {
    shell: {
      openExternal: async (url) => {
        legacyOpens.push(url)
      }
    },
    clipboard: {},
    Notification: { isSupported: () => false },
    ShareMenu: class {},
    BrowserWindow: {},
    dialog: {}
  }
  const legacyModule = loadFiles('linux', electron, legacyLogs)
  const legacy = await new legacyModule.FileSystemService().openMacFilesAndFoldersSettings({})
  const ported = await runPort(
    Files.pipe(
      Effect.flatMap((files) => files.openMacFilesAndFoldersSettings),
      Effect.provide(
        filesLayer(
          mediaFilesHost({
            platform: 'linux',
            openExternal: async (url) => {
              portOpens.push(url)
            },
            logError: (message, error) => portLogs.push([message, error])
          })
        )
      )
    )
  )
  assert.equal(ported, legacy)
  assert.equal(ported, false)
  same(portOpens, legacyOpens)
  same(portOpens, [])
  same(portLogs, legacyLogs)
})

test('darwin mac files settings tries both urls and logs the legacy failure', async () => {
  const first = new Error('first settings url failed')
  const legacyOpens: unknown[] = []
  const portOpens: unknown[] = []
  const legacyLogs: unknown[] = []
  const portLogs: unknown[] = []
  let attempt = 0
  const electron = {
    shell: {
      openExternal: async (url) => {
        legacyOpens.push(url)
        attempt += 1
        if (attempt === 1) {
          throw first
        }
      }
    },
    clipboard: {},
    Notification: { isSupported: () => false },
    ShareMenu: class {},
    BrowserWindow: {},
    dialog: {}
  }
  const openedModule = loadFiles('darwin', electron, legacyLogs)
  const opened = await new openedModule.FileSystemService().openMacFilesAndFoldersSettings({})
  let portAttempt = 0
  const portOpened = await runPort(
    Files.pipe(
      Effect.flatMap((files) => files.openMacFilesAndFoldersSettings),
      Effect.provide(
        filesLayer(
          mediaFilesHost({
            platform: 'darwin',
            openExternal: async (url) => {
              portOpens.push(url)
              portAttempt += 1
              if (portAttempt === 1) {
                throw first
              }
            },
            logError: (message, error) => portLogs.push([message, error ?? null])
          })
        )
      )
    )
  )
  assert.equal(portOpened, opened)
  assert.equal(portOpened, true)
  same(portOpens, legacyOpens)
  same(portOpens, [
    'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
    'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FilesAndFolders'
  ])
  same(portLogs, [])

  const failedOpens: unknown[] = []
  const failedLogs: unknown[] = []
  const failedPortOpens: unknown[] = []
  const failedPortLogs: unknown[] = []
  const failing = {
    shell: {
      openExternal: async (url) => {
        failedOpens.push(url)
        throw first
      }
    },
    clipboard: {},
    Notification: { isSupported: () => false },
    ShareMenu: class {},
    BrowserWindow: {},
    dialog: {}
  }
  const failedModule = loadFiles('darwin', failing, failedLogs)
  const failed = await new failedModule.FileSystemService().openMacFilesAndFoldersSettings({})
  const portFailed = await runPort(
    Files.pipe(
      Effect.flatMap((files) => files.openMacFilesAndFoldersSettings),
      Effect.provide(
        filesLayer(
          mediaFilesHost({
            platform: 'darwin',
            openExternal: async (url) => {
              failedPortOpens.push(url)
              throw first
            },
            logError: (...args) => failedPortLogs.push(args)
          })
        )
      )
    )
  )
  assert.equal(portFailed, failed)
  assert.equal(portFailed, false)
  same(failedPortOpens, failedOpens)
  same(failedPortLogs, failedLogs)
  same(failedPortLogs, [['Failed to open Files & Folders settings']])
})

test('darwin share writes the legacy temp path', async () => {
  const now = 1_700_000_000_000
  const pid = 42
  const legacyWrites: unknown[] = []
  const legacyMenus: unknown[] = []
  const load = sourceLoader({
    $Date: class extends Date {
      static now() {
        return now
      }
    },
    $process: new Proxy(process, {
      get: (target, key) => {
        if (key === 'platform') {
          return 'darwin'
        }
        if (key === 'pid') {
          return pid
        }
        const value = target[key]
        return typeof value === 'function' ? value.bind(target) : value
      }
    }),
    $require: (id, filename) => {
      if (!String(filename).endsWith('file-system-service.ts')) {
        return undefined
      }
      if (id === 'node:os') {
        return { tmpdir: () => '/fixture/tmp' }
      }
      if (id === 'node:fs/promises') {
        return {
          writeFile: async (filePath, bytes) => {
            legacyWrites.push([filePath, Buffer.from(bytes).toString('hex')])
          },
          stat: async () => ({ isFile: () => true, isDirectory: () => false })
        }
      }
      if (id === 'electron') {
        return {
          ShareMenu: class {
            constructor(options) {
              legacyMenus.push(options)
            }
            popup(options) {
              options.callback()
            }
          },
          BrowserWindow: { getFocusedWindow: () => undefined },
          shell: {},
          clipboard: {},
          Notification: { isSupported: () => false },
          dialog: {}
        }
      }
      if (id === 'electron-ipc-decorator') {
        return { IpcService: class {}, IpcMethod: () => () => {} }
      }
      if (id === '@vidbee/ui/lib/url-kind') {
        return { isBrowserOpenableUrl: () => false }
      }
      if (id === '../../utils/logger') {
        return { scopedLoggers: { system: { warn() {}, error() {} } } }
      }
      if (id === '../legacy/Files.entry') {
        return { bindFiles() {}, IpcMethod: () => () => {} }
      }
      if (id.startsWith('node:')) {
        return undefined
      }
      return {}
    }
  })
  const legacy = new (load(
    'apps/desktop/src/main/ipc/services/file-system-service.ts'
  ).FileSystemService)()
  const bytes = Uint8Array.from([1, 2, 3])
  const shared = await legacy.shareFile({}, { data: bytes.buffer, fileName: 'dir/a<b>.png' })
  const portShares: unknown[] = []
  const portShared = await runPort(
    Files.pipe(
      Effect.flatMap((files) => files.shareFile({ data: bytes, fileName: 'dir/a<b>.png' })),
      Effect.provide(
        filesLayer(
          mediaFilesHost({
            platform: 'darwin',
            share: async (fileName, data) => {
              portShares.push([fileName, Buffer.from(data).toString('hex')])
              return true
            }
          })
        )
      )
    )
  )
  const expectedPath = path.join('/fixture/tmp', `vidbee-share-${pid}-${now}-a_b_.png`)
  assert.equal(shared, true)
  assert.equal(portShared, shared)
  same(legacyWrites, [[expectedPath, Buffer.from(bytes).toString('hex')]])
  same(legacyMenus, [{ filePaths: [expectedPath] }])
  same(portShares, [['a_b_.png', Buffer.from(bytes).toString('hex')]])
})

// An async digest must not become an extra host suspension between stat and
// admission. Force its losing order instead of hoping the thread pool races.
test('local poster preserves admission when an asynchronous digest would finish b before a', async (t) => {
  const files = new Map([
    ['/library/a.mp4', { size: 4, mtimeMs: 1 }],
    ['/library/b.mp4', { size: 4, mtimeMs: 1 }],
    ['/library/c.mp4', { size: 4, mtimeMs: 1 }]
  ])
  const held = Promise.withResolvers<void>()
  const digest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle)
  t.mock.method(globalThis.crypto.subtle, 'digest', (algorithm, input) => {
    const text = new TextDecoder().decode(input)
    return text.startsWith('/library/a.mp4:')
      ? held.promise.then(() => digest(algorithm, input))
      : digest(algorithm, input)
  })
  const legacyTrace: unknown[] = []
  const portTrace: unknown[] = []
  const legacyModule = loadPoster(files, null, (_binary, args, options, callback) => {
    legacyTrace.push({ args: [...args], options: { ...options } })
    callback(Object.assign(new Error('ffmpeg exited 3'), { code: 3 }))
  })
  const service = await livePoster(
    posterDisk(files, [], async (_binary, args, options) => {
      portTrace.push({ args: [...args], options: { ...options } })
      if (args.includes('/library/b.mp4')) {
        held.resolve()
      }
      return 3
    })
  )
  const legacy = new legacyModule.LocalPosterCache('/fixture/user', 2)
  const inputs = ['/library/a.mp4', '/library/b.mp4', '/library/c.mp4']
  const expected = await Promise.all(inputs.map((filePath) => legacy.getPosterUrl({ filePath })))
  const actual = await Promise.all(inputs.map((filePath) => runPort(service.pathFor({ filePath }))))
  same(actual, expected)
  same(portTrace, legacyTrace)
})

// Hold every host operation independently. Completion batches cover both queue
// handoff and retries racing with another holder, without a real-time sleep.
test('local poster waiting jobs and retries follow base across controlled host completion orders', async () => {
  const inputs = ['/library/a.mp4', '/library/b.mp4', '/library/c.mp4']
  const files = new Map(inputs.map((filePath) => [filePath, { size: 4, mtimeMs: 1 }]))
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
  const makeHost = (seed) => {
    const pending: Array<{ label: string; settle: () => void }> = []
    const trace: unknown[] = []
    const defer = <A>(label: string, value: A, reject = false): Promise<A> => {
      const gate = Promise.withResolvers<A>()
      pending.push({
        label,
        settle: () => (reject ? gate.reject(new Error('missing')) : gate.resolve(value))
      })
      return gate.promise
    }
    const execCode = (args) =>
      seed <= 96 || (seed + inputs.indexOf(args[args.indexOf('-i') + 1])) % 3 === 0 ? 3 : 0
    const recordExec = (args, options) => {
      trace.push({ args: [...args], options: { ...options } })
      const source = args[args.indexOf('-i') + 1]
      return `exec:${source}:${args.includes('-ss') ? 1 : 0}`
    }
    const host = posterDisk(
      files,
      [],
      (_binary, args, options) => {
        return defer(recordExec(args, options), execCode(args))
      },
      { ffmpeg: () => defer('ffmpeg', 'ffmpeg') }
    )
    host.stat = (filePath) => {
      const info =
        files.get(filePath) ??
        (filePath.endsWith('.tmp') && seed % 2 === 0 ? { size: 8, mtimeMs: 1 } : undefined)
      return defer(
        `stat:${filePath}`,
        { isFile: () => true, size: info?.size ?? 0, mtimeMs: info?.mtimeMs ?? 0 },
        !info
      )
    }
    host.rm = (filePath) => defer(`rm:${filePath}`, undefined)
    host.rename = (from, to) => defer(`rename:${from}:${to}`, undefined)
    return { host, pending, trace, recordExec, execCode }
  }
  for (let seed = 1; seed <= 192; seed += 1) {
    const left = makeHost(seed)
    const right = makeHost(seed)
    const legacyModule = loadPoster(
      files,
      null,
      (_binary, args, options, callback) => {
        left.pending.push({
          label: left.recordExec(args, options),
          settle: () =>
            callback(
              left.execCode(args) === 0
                ? null
                : Object.assign(new Error('ffmpeg exited 3'), { code: 3 })
            )
        })
      },
      {
        ensureInitialized: left.host.ffmpeg,
        rm: left.host.rm,
        stat: left.host.stat,
        rename: left.host.rename
      }
    )
    const legacy = new legacyModule.LocalPosterCache('/fixture/user', 2)
    const service = await livePoster(right.host)
    const leftJobs = inputs.map((filePath) => legacy.getPosterUrl({ filePath }))
    const rightJobs = inputs.map((filePath) =>
      runPort(
        service
          .pathFor({ filePath })
          .pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, seed % 2 === 0 ? 2048 : 8))
      )
    )
    let random = seed
    const completed: string[] = []
    for (let step = 0; step < 32; step += 1) {
      await turn()
      assert.deepEqual(
        right.pending.map((item) => item.label),
        left.pending.map((item) => item.label),
        `seed=${seed} step=${step} completed=${completed.join(',')}`
      )
      same(right.trace, left.trace)
      if (left.pending.length === 0) {
        break
      }
      random = (random * 1_664_525 + 1_013_904_223) % 4_294_967_296
      const count = 1 + (random % left.pending.length)
      for (let index = 0; index < count; index += 1) {
        random = (random * 1_664_525 + 1_013_904_223) % 4_294_967_296
        const selected = random % left.pending.length
        const item = left.pending.splice(selected, 1)[0]
        completed.push(item.label)
        item.settle()
        right.pending.splice(selected, 1)[0].settle()
      }
    }
    same(await Promise.all(rightJobs), await Promise.all(leftJobs))
    if (seed <= 96) {
      assert.equal(left.trace.length, 6)
    } else {
      assert.ok(left.trace.length >= 3 && left.trace.length <= 6)
    }
    same(right.trace, left.trace)
  }
})

test('synchronous poster keys match base SHA-1 at padding boundaries and for UTF-8 paths', () => {
  const paths = [
    '',
    '/clip.mp4',
    '/路径/🎬.mp4',
    '/bad-\ud800.mp4',
    '/bad-\udfff.mp4',
    ...[55, 56, 63, 64, 119, 120].map((size) => 'a'.repeat(size - 4)),
    ...Array.from({ length: 260 }, (_, size) => 'a'.repeat(size))
  ]
  const infos = [
    { mtimeMs: 0, size: 0 },
    { mtimeMs: 1.25, size: 4096 },
    { mtimeMs: -1, size: 1_000_000 }
  ]
  for (const filePath of paths) {
    for (const info of infos) {
      const expected = crypto
        .createHash('sha1')
        .update(`${filePath}:${info.mtimeMs}:${info.size}`)
        .digest('hex')
      assert.equal(posterKey(filePath, info), expected)
      assert.equal(posterDisk(new Map(), [], async () => 0).key(filePath, info), expected)
    }
  }
})

// Observe exactly like the compatibility runtime: no extra runPromise handler.
const observePoster = (effect) =>
  new Promise((resolve, reject) => {
    const fiber = Effect.runFork(effect, { scheduler: new Scheduler.MixedScheduler('sync') })
    fiber.addObserver((exit) =>
      Exit.isSuccess(exit) ? resolve(exit.value) : reject(thrownOf(exit))
    )
    fiber.currentDispatcher.flush()
  })

const posterScheduleSuite = () => {
  let active: {
    host: ReturnType<typeof posterDisk>
    exec: (
      binary: string,
      args: string[],
      options: object,
      callback: (error: Error | null) => void
    ) => void
  }
  const load = sourceLoader({
    $require: (id, filename) => {
      if (!/local-poster(-args)?\.ts$/.test(String(filename))) {
        return undefined
      }
      if (id === 'electron') {
        return { app: { getPath: () => '/fixture/user' } }
      }
      if (id === '../utils/logger') {
        return {
          scopedLoggers: { thumbnail: { debug: (...args) => active.host.logDebug(...args) } }
        }
      }
      if (id === './ffmpeg-manager') {
        return { ffmpegManager: { ensureInitialized: () => active.host.ffmpeg() } }
      }
      if (id === 'node:fs') {
        return {
          existsSync: (p) => active.host.existsSync(p),
          mkdirSync: (p) => active.host.mkdirSync(p)
        }
      }
      if (id === 'node:fs/promises') {
        return Object.fromEntries(
          ['stat', 'readdir', 'rename', 'rm'].map((op) => [
            op,
            (...args) => active.host[op](...args)
          ])
        )
      }
      if (id === 'node:child_process') {
        return {
          execFile: (binary, args, options, callback) =>
            active.exec(binary, args, options, callback)
        }
      }
      return undefined
    }
  })
  const Base = load('apps/desktop/src/main/lib/local-poster.ts').LocalPosterCache
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
  const coverage = new Set()
  const run = async (seed, small = false, reviewer = false) => {
    const make = () => {
      const trace: unknown[][] = []
      const pending: Array<{ label: string; settle: () => void }> = []
      const completion = (op, args, value, fails, callback?) => {
        // Copy VM-owned containers at the call boundary, never reorder events.
        const values = args.map((arg) =>
          Array.isArray(arg) ? [...arg] : typeof arg === 'object' && arg !== null ? { ...arg } : arg
        )
        trace.push(['call', op, ...values])
        const gate = callback ? undefined : Promise.withResolvers()
        pending.push({
          label: JSON.stringify([op, ...values]),
          settle: () => {
            trace.push(['done', op, ...values, fails ? 'reject' : 'resolve'])
            coverage.add(op + (fails ? ':reject' : ':resolve'))
            const error = new Error(`${op} refused`)
            if (callback) {
              callback(fails ? error : null)
            } else if (fails) {
              gate.reject(error)
            } else {
              gate.resolve(value)
            }
          }
        })
        return gate?.promise
      }
      const failExec = (args) =>
        !small && (seed % 3 === 0 || (args.includes('-ss') && seed % 2 === 0))
      const host = {
        key: posterKey,
        userDataPath: () => '/fixture/user',
        pid: process.pid,
        existsSync: (p) => {
          trace.push(['exists', p])
          return small || seed % 23 !== 0
        },
        mkdirSync: (p) => {
          trace.push(['mkdir', p])
          throw new Error('mkdir refused')
        },
        stat: (p) =>
          completion(
            'stat',
            [p],
            {
              isFile: () => {
                if (reviewer && seed % 5 === 0 && p.includes('poster-') && !p.endsWith('.tmp')) {
                  throw new Error('shared rejected')
                }
                return true
              },
              size: 4,
              mtimeMs: 1
            },
            p.includes('poster-')
              ? p.endsWith('.tmp')
                ? !small && seed % 3 === 0
                : reviewer && seed % 5 === 0
                  ? false
                  : small || seed % 11 !== 0
              : !small && seed % 13 === 0 && p.endsWith('/1.mp4')
          ),
        readdir: (p) => completion('readdir', [p], ['b.mp4', 'a.png', 'no.txt'], seed % 17 === 0),
        ffmpeg: () => completion('ffmpeg', [], 'ffmpeg', !small && seed % 19 === 0),
        exec: (binary, args, options) =>
          completion('exec', [binary, args, options], 0, failExec(args)),
        rename: (p, q) => completion('rename', [p, q], undefined, !small && seed % 5 === 0),
        rm: (p, options) => completion('rm', [p, options], undefined, !small && seed % 7 === 0),
        logDebug: (message, error) => trace.push(['log', message, error.message])
      }
      return {
        trace,
        pending,
        host,
        exec: (binary, args, options, callback) =>
          completion('exec', [binary, args, options], 0, failExec(args), callback)
      }
    }
    const left = make()
    const right = make()
    active = left
    const legacy = new Base('/fixture/user', 2)
    const service = await livePoster(right.host)
    const count = small ? 2 : 3 + (seed % 4)
    const inputs = Array.from({ length: count }, (_, i) =>
      i === count - 1 || small || (reviewer && i < 3)
        ? { filePath: '/media/0.mp4' }
        : seed % 4 === 0 && i === 1
          ? { directory: '/media/dir' }
          : { filePath: `/media/${i}.mp4` }
    )
    const launch = (side, request, index, again) => {
      side.trace.push(['request', index, { ...request }])
      const promise =
        side === left
          ? legacy.getPosterUrl(request)
          : observePoster(
              service
                .pathFor(request)
                .pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, seed % 2 === 0 ? 2048 : 4))
            )
      const settle = (kind, value) => {
        side.trace.push(['result', index, kind, kind === 'reject' ? value.message : value])
        if (again) {
          // Exercise both a newly admitted key and cleanup of the just-finished key.
          const next = small || index % 2 === 0 ? { filePath: `/next${index}.mp4` } : request
          launch(side, next, index + count, false)
        }
      }
      promise.then(
        (value) => settle('resolve', value),
        (error) => settle('reject', error)
      )
    }
    inputs.forEach((request, index) => {
      launch(left, request, index, index < 2)
    })
    inputs.forEach((request, index) => {
      launch(right, request, index, index < 2)
    })
    let state = reviewer ? seed + 2_654_435_769 : seed
    const draw = () => {
      if (reviewer) {
        state = (state * 48_271) % 2_147_483_647
        return state
      }
      state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296
      return state
    }
    for (let step = 0; step < 200; step += 1) {
      await turn()
      assert.deepEqual(
        right.pending.map((x) => x.label),
        left.pending.map((x) => x.label),
        `pending seed=${seed} step=${step}`
      )
      if (left.pending.length === 0) {
        assert.deepEqual(right.trace, left.trace, `complete trace seed=${seed}`)
        assert.equal(left.trace.filter((x) => x[0] === 'result').length, count + 2)
        return
      }
      const batch = 1 + (draw() % left.pending.length)
      for (let i = 0; i < batch; i += 1) {
        const selected = draw() % left.pending.length
        left.pending.splice(selected, 1)[0].settle()
        right.pending.splice(selected, 1)[0].settle()
      }
    }
    assert.fail(`schedule ${seed} did not finish`)
  }
  return { run, coverage }
}

const comparePosterReentry = async (reject) => {
  const side = async (ported) => {
    const trace: unknown[][] = []
    const held = Promise.withResolvers()
    const files = new Map(
      ['/same.mp4', '/next0.mp4', '/next1.mp4'].map((p) => [p, { size: 4, mtimeMs: 1 }])
    )
    const stat = async (p) => {
      trace.push(['stat', p])
      if (p.includes('poster-') && !p.endsWith('.tmp')) {
        throw new Error('missing')
      }
      return { isFile: () => true, size: 4, mtimeMs: 1 }
    }
    const host = posterDisk(files, [], (_binary, args) => {
      const source = args[args.indexOf('-i') + 1]
      trace.push(['exec', source])
      return source === '/same.mp4' ? held.promise.then(() => 0) : Promise.resolve(0)
    })
    host.stat = stat
    host.existsSync = () => !reject
    host.mkdirSync = () => {
      throw new Error('mkdir refused')
    }
    const load = sourceLoader({
      $require: (id, filename) => {
        if (!/local-poster(-args)?\.ts$/.test(String(filename))) {
          return undefined
        }
        if (id === 'electron') {
          return { app: { getPath: () => '/fixture/user' } }
        }
        if (id === '../utils/logger') {
          return { scopedLoggers: { thumbnail: { debug() {} } } }
        }
        if (id === './ffmpeg-manager') {
          return { ffmpegManager: { ensureInitialized: host.ffmpeg } }
        }
        if (id === 'node:fs') {
          return { existsSync: host.existsSync, mkdirSync: host.mkdirSync }
        }
        if (id === 'node:fs/promises') {
          return host
        }
        if (id === 'node:child_process') {
          return {
            execFile: (_binary, args, _options, callback) => {
              const source = args[args.indexOf('-i') + 1]
              trace.push(['exec', source])
              if (source === '/same.mp4') {
                held.promise.then(() => callback(null))
              } else {
                callback(null)
              }
            }
          }
        }
        return undefined
      }
    })
    const base = new (load('apps/desktop/src/main/lib/local-poster.ts').LocalPosterCache)(
      '/fixture/user',
      2
    )
    const service = await livePoster(host)
    const request = (filePath) =>
      ported ? observePoster(service.pathFor({ filePath })) : base.getPosterUrl({ filePath })
    const jobs = [0, 1].map((index) => {
      const done = (kind) => {
        trace.push([kind, index])
        return request(`/next${index}.mp4`).catch((error) => error.message)
      }
      return request('/same.mp4').then(
        () => done('resolve'),
        () => done('reject')
      )
    })
    await new Promise<void>((resolve) => setImmediate(resolve))
    held.resolve()
    await Promise.all(jobs)
    return trace
  }
  assert.deepEqual(
    await side(true),
    await side(false),
    'same-key completion must preserve reentrant admission order'
  )
}

test('same-key completion preserves reentrant admission order', async () => {
  await comparePosterReentry(false)
})

test('same-key rejection settles callers and clears pending before reentry', async () => {
  await comparePosterReentry(true)
  await posterScheduleSuite().run(23)
})

test('local poster complete traces match base over 2400 seeded schedules', async () => {
  const suite = posterScheduleSuite()
  for (let seed = 1; seed <= 2400; seed += 1) {
    await suite.run(seed)
  }
  for (const branch of [
    'stat:resolve',
    'stat:reject',
    'readdir:resolve',
    'readdir:reject',
    'ffmpeg:resolve',
    'ffmpeg:reject',
    'exec:resolve',
    'exec:reject',
    'rename:resolve',
    'rename:reject',
    'rm:resolve',
    'rm:reject'
  ]) {
    assert.ok(suite.coverage.has(branch), branch)
  }
})

const posterTick = () => new Promise<void>((resolve) => setImmediate(resolve))

for (const held of ['stat', 'readdir', 'ffmpeg']) {
  test(`poster caller interruption during ${held} preserves base production`, async () => {
    const side = async (ported) => {
      const trace: unknown[][] = []
      const gate = Promise.withResolvers<void>()
      const entered = Promise.withResolvers<void>()
      const hold = async (op) => {
        if (op === held) {
          entered.resolve()
          await gate.promise
        }
      }
      const stat = async (p) => {
        trace.push(['stat', p])
        if (!p.includes('poster-')) {
          await hold('stat')
        }
        if (p.includes('poster-') && !p.endsWith('.tmp')) {
          throw new Error('missing')
        }
        return { isFile: () => true, size: 4, mtimeMs: 1 }
      }
      const readdir = async (p) => {
        trace.push(['readdir', p])
        await hold('readdir')
        return ['still.png']
      }
      const ffmpeg = async () => {
        trace.push(['ffmpeg'])
        await hold('ffmpeg')
        return 'ffmpeg'
      }
      const rename = async (p, q) => {
        trace.push(['rename', p, q])
      }
      const exec = (_b, args, options) => {
        trace.push(['exec', [...args], { ...options }])
      }
      const base = loadPoster(
        new Map(),
        [],
        (_b, args, options, callback) => {
          exec(_b, args, options)
          callback(null)
        },
        { stat, readdir, rename, ensureInitialized: ffmpeg }
      )
      const service = await livePoster(
        posterDisk(
          new Map(),
          [],
          async (...args) => {
            exec(...args)
            return 0
          },
          { stat, readdir, rename, ffmpeg }
        )
      )
      const request =
        held === 'readdir' ? { directory: '/library' } : { filePath: '/library/still.png' }
      const fiber = ported ? Effect.runFork(service.pathFor(request)) : undefined
      const promise = ported
        ? undefined
        : new base.LocalPosterCache('/fixture/user', 2).getPosterUrl(request)
      try {
        await entered.promise
        if (fiber) {
          await Effect.runPromise(Fiber.interrupt(fiber))
          assert(Exit.isFailure(fiber.pollUnsafe()))
        }
      } finally {
        gate.resolve()
      }
      if (promise) {
        await promise
      }
      for (let i = 0; i < 3; i += 1) {
        await posterTick()
      }
      assert.equal(
        trace.some((row) => row[0] === 'rename'),
        true,
        'abandoned request must still render and rename'
      )
      return trace
    }
    assert.deepEqual(await side(true), await side(false))
  })
}

for (const held of ['exec', 'stat']) {
  test(`poster supervisor drains held ${held} before releasing hosts`, async () => {
    const scope = Scope.makeUnsafe()
    const trace: string[] = []
    let released = false
    let closed = false
    const gate = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    const record = (op) => {
      assert.equal(released, false, `${op} must not access released hosts`)
      trace.push(op)
    }
    await Effect.runPromise(
      Scope.addFinalizer(
        scope,
        Effect.sync(() => {
          released = true
          trace.push('hosts released')
        })
      )
    )
    const disk = posterDisk(
      new Map(),
      [],
      async () => {
        record('exec')
        if (held === 'exec') {
          entered.resolve()
          await gate.promise
        }
        return 0
      },
      {
        stat: async (p) => {
          record('stat')
          if (!p.includes('poster-') && held === 'stat') {
            entered.resolve()
            await gate.promise
          }
          if (p.includes('poster-') && !p.endsWith('.tmp')) {
            throw new Error('missing')
          }
          return { isFile: () => true, size: 4, mtimeMs: 1 }
        },
        ffmpeg: async () => {
          record('ffmpeg')
          return 'ffmpeg'
        },
        rename: async () => {
          record('rename')
        }
      }
    )
    const context = await Effect.runPromise(Layer.buildWithScope(posterLayer(disk), scope))
    const service = Context.get(context, LocalPoster)
    const job = observePoster(service.pathFor({ filePath: '/library/still.png' }))
    await entered.promise
    const close = Effect.runPromise(Scope.close(scope, Exit.void)).then(() => {
      closed = true
      trace.push('closed')
    })
    try {
      await posterTick()
      assert.equal(closed, false, 'scope close must wait for active production')
      assert.equal(released, false, 'hosts stay acquired during drain')
      const before = [...trace]
      assert.equal(await observePoster(service.pathFor({ filePath: '/late.png' })), null)
      assert.deepEqual(trace, before, 'closing supervisor must refuse new discovery')
    } finally {
      gate.resolve()
      await job
      await close
    }
    assert.deepEqual(trace.slice(-3), ['rename', 'hosts released', 'closed'])
    const after = [...trace]
    assert.equal(await observePoster(service.pathFor({ filePath: '/after.png' })), null)
    await posterTick()
    assert.deepEqual(trace, after, 'no host operation after close returns')
  })
}

test('poster duplicate discovery attaches by completion order, not request order', async () => {
  const side = async (ported) => {
    const trace: unknown[][] = []
    const stats = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()]
    let discoveries = 0
    const render = Promise.withResolvers<void>()
    const stat = async (p) => {
      if (!p.includes('poster-')) {
        const index = discoveries++
        trace.push(['discover', index])
        await stats[index].promise
        trace.push(['discovered', index])
      } else if (!p.endsWith('.tmp')) {
        throw new Error('missing')
      }
      return { isFile: () => true, size: 4, mtimeMs: 1 }
    }
    const base = loadPoster(
      new Map(),
      [],
      (_b, _a, _o, callback) => {
        trace.push(['exec'])
        render.promise.then(() => callback(null))
      },
      { stat }
    )
    const service = await livePoster(
      posterDisk(
        new Map(),
        [],
        async () => {
          trace.push(['exec'])
          await render.promise
          return 0
        },
        { stat }
      )
    )
    const legacy = new base.LocalPosterCache('/fixture/user', 2)
    const jobs = [0, 1, 2].map((index) =>
      (ported
        ? observePoster(service.pathFor({ filePath: '/same.png' }))
        : legacy.getPosterUrl({ filePath: '/same.png' })
      ).then(() => {
        trace.push(['result', index])
      })
    )
    try {
      for (const index of [1, 2, 0]) {
        stats[index].resolve()
        await posterTick()
      }
      assert.equal(trace.filter((row) => row[0] === 'exec').length, 1)
    } finally {
      for (const gate of stats) {
        gate.resolve()
      }
      render.resolve()
      await Promise.all(jobs)
    }
    assert.deepEqual(
      trace.filter((row) => row[0] === 'result'),
      [
        ['result', 1],
        ['result', 2],
        ['result', 0]
      ]
    )
    return trace
  }
  assert.deepEqual(await side(true), await side(false))
})

test('local poster reviewer shapes match base over 2400 additional schedules', async () => {
  const suite = posterScheduleSuite()
  for (let seed = 1; seed <= 2400; seed += 1) {
    await suite.run(seed, false, true)
  }
})

test('poster late adoption between completion and cleanup keeps both exits', async () => {
  for (const failed of [false, true]) {
    let cleaned = false
    const task = makePosterTask(() => {
      cleaned = true
    })
    const expected = failed
      ? Exit.fail(
          MainFailure.make({
            operation: 'poster',
            legacyMessage: 'shared rejected',
            original: new Error('shared rejected')
          })
        )
      : Exit.succeed('vidbee://poster.jpg')
    task.complete(expected)
    assert.equal(cleaned, false, 'completion precedes native finally cleanup')
    const late = observePoster(Effect.exit(task.adopt))
    assert.deepEqual(await late, expected)
    assert.equal(cleaned, true, 'adoption observes the finalized completion')
  }
})

for (const seed of [13, 7]) {
  test(`poster discovery scheduler protection retains seed ${seed}`, async () => {
    await posterScheduleSuite().run(seed)
  })
}

test('poster scheduler protection restores caller and independent fiber references', async () => {
  const before = await Effect.runPromise(Scheduler.PreventSchedulerYield)
  const service = await livePoster(posterDisk(new Map(), [], async () => 0))
  const after = await Effect.runPromise(
    Effect.gen(function* () {
      yield* service.pathFor({ filePath: '/missing.png' })
      return yield* Scheduler.PreventSchedulerYield
    })
  )
  assert.equal(before, false)
  assert.equal(after, false)
  assert.equal(await Effect.runPromise(Scheduler.PreventSchedulerYield), false)
})

for (const rejected of [false, true]) {
  test(`poster abandoned subscribers preserve shared completion and retry (rejected=${rejected})`, async () => {
    const gate = Promise.withResolvers<void>()
    let productions = 0
    let renders = 0
    const service = await livePoster(
      posterDisk(
        new Map(),
        [],
        async () => {
          renders += 1
          return 0
        },
        {
          stat: async (p) => {
            if (p.includes('poster-') && !p.endsWith('.tmp')) {
              productions += 1
              await gate.promise
              if (rejected) {
                return {
                  isFile: () => {
                    throw new Error('shared rejected')
                  },
                  size: 4,
                  mtimeMs: 1
                }
              }
              throw new Error('missing')
            }
            return { isFile: () => true, size: 4, mtimeMs: 1 }
          }
        }
      )
    )
    const first = Effect.runFork(service.pathFor({ filePath: '/same.png' }))
    await posterTick()
    const second = Effect.runFork(service.pathFor({ filePath: '/same.png' }))
    await posterTick()
    try {
      assert.equal(productions, 1)
      await Effect.runPromise(Fiber.interrupt(first))
      await Effect.runPromise(Fiber.interrupt(second))
    } finally {
      gate.resolve()
    }
    await posterTick()
    const retry = await observePoster(Effect.exit(service.pathFor({ filePath: '/same.png' })))
    assert.equal(productions, 2, 'abandoned task removes pending before retry')
    assert.equal(Exit.isFailure(retry), rejected)
    assert.equal(renders, rejected ? 0 : 2)
  })
}
