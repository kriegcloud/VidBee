import { execFileSync, spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { root, sourceLoader } from '../../../../scripts/desktop-foundation/source-harness.mjs'

const sourceDir = 'apps/desktop/src/main/lib'
const baseline = 'd3d103c775c0ff03211b7de1e97dabc3304f5a96'
const remoteEntry = `${sourceDir}/remote-captions.ts`
const exportEntry = `${sourceDir}/export-video-subtitles.ts`
const exportOwner = `${sourceDir}/legacy/VideoSubtitleExport.entry.ts`

const loadBaseline = (file, overrides) => {
  const historical = execFileSync('git', ['show', `${baseline}:${file}`], {
    cwd: root,
    encoding: 'utf8'
  })
  return sourceLoader({
    ...overrides,
    $transform: (source, name) => (name === file ? historical : source)
  })
}

const turnTrace = () => {
  let turn = 0
  let complete = false
  const entries = []
  const record = (...event) => entries.push([turn, ...event])
  const mark = () => {
    if (!complete && turn < 40) {
      turn++
      queueMicrotask(mark)
    }
  }
  const observe = async (promise) => {
    record('returned')
    queueMicrotask(mark)
    try {
      const result = await promise.then((value) => {
        record('fulfilled', value.status)
        return value
      })
      return { entries, result }
    } finally {
      complete = true
    }
  }
  return { record, observe }
}

const remoteTrace = (historical) => {
  const { record, observe } = turnTrace()
  const done = (event, expression) => () => {
    record(event)
    return load.inRealm(`Promise.resolve(${expression})`)
  }
  const overrides = {
    $setTimeout: () => undefined,
    'node:fs/promises': {
      mkdtemp: done('directory', '"/fixture/captions"'),
      readdir: done('read directory', '[]'),
      rm: done('cleanup', 'undefined')
    },
    '../settings.compatibility': { settingsManager: { getAll: () => ({}) } },
    './extension-cookies': { applyExtensionCookieSettings: done('capture cookies', 'null') },
    './command-utils': { buildCaptionExtractArgs: () => [] },
    '@vidbee/task-queue-legacy/process': { lowerChildPriority() {} },
    './ytdlp-manager': {
      ytdlpManager: {
        getInstance: () => ({
          exec() {
            record('spawn')
            const child = new EventEmitter()
            queueMicrotask(() => {
              record('close')
              child.emit('close', 0)
            })
            return child
          }
        })
      }
    }
  }
  const load = historical ? loadBaseline(remoteEntry, overrides) : sourceLoader(overrides)
  return observe(load(remoteEntry).extractRemoteCaptions('https://fixture.invalid/captions'))
}

it('remote caption extraction preserves its host and settlement turns over the public facade', async () => {
  const expected = await remoteTrace(true)
  const actual = await remoteTrace(false)
  expect(expected.entries.map(([, event]) => event)).toEqual([
    'directory',
    'returned',
    'capture cookies',
    'spawn',
    'close',
    'read directory',
    'read directory',
    'cleanup',
    'fulfilled'
  ])
  expect(actual.entries).toEqual(expected.entries)
  expect(actual.result).toMatchObject({ status: 'error', errorCode: 'noCaptions' })
})

const missingSource = {
  sourcePath: '/fixture/missing',
  mode: 'soft',
  subtitleText: 'Cue',
  defaultFileName: 'Captioned'
}

const exportTrace = (load) => {
  const { observe } = turnTrace()
  return observe(load(exportEntry).exportVideoWithSubtitles(missingSource))
}

it.effect('selected video export preserves the missing-source Promise settlement turn', () =>
  Effect.gen(function* () {
    const overrides = {
      'node:fs': { existsSync: () => false },
      electron: {},
      './ffmpeg-manager': {},
      '../ffmpeg-manager': {},
      './playable-media': {},
      '../playable-media': {},
      '@vidbee/task-queue-legacy/process': {},
      '../settings.compatibility': {},
      '../utils/logger': { scopedLoggers: { engine: {} } }
    }
    const historical = yield* Effect.promise(() =>
      exportTrace(loadBaseline(exportEntry, overrides))
    )
    const candidate = sourceLoader(overrides)
    const { videoSubtitleExportLive } = candidate(exportOwner)
    yield* Layer.build(videoSubtitleExportLive)
    const selected = yield* Effect.promise(() => exportTrace(candidate))
    expect(historical.result).toEqual({ reason: 'missing-source', status: 'unavailable' })
    expect(selected).toEqual(historical)
  })
)

for (const [name, scenario] of [
  ['cleanup-and-ownership', false],
  ['process-and-file-failures', 'failures'],
  ['dialog-overloads-and-audio', 'dialog-and-audio']
]) {
  it(`selected video export reproduces the frozen ${name} trace`, async () => {
    const { exportLifecycle } = await import('../../scripts/port/transcription/source-oracle.mjs')
    const { readExpected } = await import('../../scripts/port/transcription/compare-candidate.mjs')
    expect(await exportLifecycle(undefined, scenario, true)).toEqual(
      readExpected()[`export/${name}`]
    )
  })
}

it('drains a still-running caption process after its callback has already rejected', async () => {
  let child
  let closed
  const load = sourceLoader({
    '../settings.compatibility': { settingsManager: { getAll: () => ({}) } },
    './extension-cookies': { applyExtensionCookieSettings: async () => null },
    './command-utils': { buildCaptionExtractArgs: () => [] },
    '@vidbee/task-queue-legacy/process': { lowerChildPriority() {} },
    './ytdlp-manager': {
      ytdlpManager: {
        getInstance: () => ({
          exec() {
            child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], {
              stdio: 'ignore'
            })
            closed = once(child, 'close')
            return Object.assign(child, { ytDlpProcess: child })
          }
        })
      }
    }
  })
  try {
    const result = await load(remoteEntry).extractRemoteCaptions(
      'https://fixture.invalid/captions',
      {
        onProcess() {
          throw new Error('callback rejected')
        }
      }
    )
    expect(result).toMatchObject({ status: 'error', error: 'callback rejected' })
    expect(child.exitCode).toBeNull()
    expect(child.signalCode).toBeNull()
    const lifetime = load(`${sourceDir}/legacy/RemoteCaptionLifetime.entry.ts`)
    const draining = lifetime.stopRemoteCaptionLifetime()
    expect(draining).toBe(lifetime.stopRemoteCaptionLifetime())
    await draining
    expect(await closed).toEqual([null, 'SIGTERM'])
    expect(child.signalCode).toBe('SIGTERM')
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
    await closed
  }
})

it('returns a rejected path Promise when reading the default directory throws', async () => {
  const file = `${sourceDir}/library-export.ts`
  const original = new Error('download path unavailable')
  const inputs = {
    '../settings.compatibility': {
      settingsManager: {
        get() {
          throw original
        }
      }
    }
  }
  for (const load of [loadBaseline(file, inputs), sourceLoader(inputs)]) {
    const pending = load(file).libraryExportPath('subtitle', 'srt')
    await expect(pending).rejects.toBe(original)
  }
})

it('drains an accepted positional export through process completion and file cleanup', async () => {
  const { exportLifecycle } = await import('../../scripts/port/transcription/source-oracle.mjs')
  expect(await exportLifecycle(undefined, 'application-shutdown', true)).toMatchObject({
    status: 'saved'
  })
})

it('preserves omitted positional arguments while the native timeline helpers support pipelines', () => {
  const lib = 'apps/desktop/src/renderer/src/lib'
  const load = sourceLoader()
  const viewport = {
    scrollLeft: 5,
    getBoundingClientRect: () => ({ left: 0, right: 100, width: 100, top: 0, bottom: 100 })
  }
  const child = { getBoundingClientRect: () => ({ left: 2, right: 16, top: 14, bottom: 80 }) }
  const comparisons = [
    ['follow', 'TranscriptFollow', 'needsFollowScroll', [viewport, child], [0, 16, 35]],
    ['follow', 'TranscriptFollow', 'isSeekJump', [750, 1500], [0, 750, 800]],
    [
      'tab-scroll',
      'TranscriptTabScroll',
      'transcriptTabScrollDeltaX',
      [viewport, child],
      [0, 8, 20]
    ],
    ['virtual', 'TranscriptVirtual', 'estimateCaptionRowHeight', [150], [0, 120, 520]],
    [
      'virtual',
      'TranscriptVirtual',
      'estimateCaptionListOffset',
      [[2, 170, 54], 1, 80],
      [0, 120, 520]
    ],
    [
      'virtual',
      'TranscriptVirtual',
      'resolveCaptionListRect',
      [{ height: 0, width: 0 }],
      [{ height: 40, width: 160 }]
    ]
  ]
  for (const [short, name, method, args, overrides] of comparisons) {
    const file = `${lib}/transcript-${short}.ts`
    const original = loadBaseline(file, {})(file)[method]
    const facade = load(file)[method]
    const native = load(`${lib}/${name}.model.ts`)[method]
    expect(facade(...args)).toEqual(original(...args))
    for (const option of [undefined, ...overrides]) {
      const expected = original(...args, option)
      expect(facade(...args, option)).toEqual(expected)
      expect(native(...args, option)).toEqual(expected)
      expect(native(...args.slice(1), option)(args[0])).toEqual(expected)
    }
  }
})

it('seals caption admission when quit precedes the first extraction', async () => {
  let opened = false
  const load = sourceLoader({
    '../../settings.compatibility': { settingsManager: { get: () => 'en' } },
    '../queue-ref': { getDesktopTaskQueueRef: () => ({ get: () => undefined }) },
    'node:fs/promises': {
      mkdtemp() {
        opened = true
      }
    },
    '../settings.compatibility': { settingsManager: { getAll: () => ({}) } },
    './ytdlp-manager': { ytdlpManager: {} },
    './extension-cookies': { applyExtensionCookieSettings() {} },
    './command-utils': { buildCaptionExtractArgs: () => [] }
  })
  const lifetime = load(`${sourceDir}/legacy/RemoteCaptionLifetime.entry.ts`)
  expect(lifetime.stopRemoteCaptionLifetime()).toBeUndefined()
  await expect(
    load(remoteEntry).extractRemoteCaptions('https://fixture.invalid/closed')
  ).rejects.toThrow('Desktop caption extraction is shutting down')
  const aborted = new Error('aborted before admission')
  await expect(
    load(remoteEntry).extractRemoteCaptions('https://fixture.invalid/closed', {
      signal: AbortSignal.abort(aborted)
    })
  ).rejects.toBe(aborted)
  const { SubtitleDownloadExecutor } = load(`${sourceDir}/subtitle-download-executor.ts`)
  const results = []
  const finished = Promise.withResolvers()
  const attempt = new SubtitleDownloadExecutor().run(
    {
      taskId: 'late',
      attemptId: 'caption',
      input: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', options: { languages: ['en'] } }
    },
    {
      onFinish: (event) => {
        results.push(event)
        finished.resolve()
      }
    }
  )
  await finished.promise
  await attempt.cancel()
  expect(results).toHaveLength(1)
  expect(results[0].stderrTail).toEqual('Desktop caption extraction is shutting down')
  expect(opened).toBe(false)
})

it('keeps startup from installing transcription listeners after quit during library recovery', async () => {
  const { bootObservations } = await import(
    '../../../../scripts/desktop-foundation/boot-observe.mjs'
  )
  await bootObservations('quit-during-library')
})
