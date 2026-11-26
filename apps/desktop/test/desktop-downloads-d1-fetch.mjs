import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { mapPlaylistInfo } from '@vidbee/downloader-core'
import { DownloadTiming } from '@vidbee/downloader-core/DownloadTiming.service'
import { formatYtDlpCommand } from '@vidbee/downloader-core/yt-dlp-args'
import { retryTransientYtDlpNetworkError } from '@vidbee/downloader-core-legacy'
import { $DesktopId } from '@vidbee/identity/packages'
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as F from 'effect/Function'
import * as O from 'effect/Option'
import * as Order from 'effect/Order'
import * as P from 'effect/Predicate'
import * as S from 'effect/Schema'
import * as Str from 'effect/String'
import { transform } from 'esbuild'
import { layer } from '../src/main/lib/DesktopMetadata.layer.ts'
import { DesktopMetadata } from '../src/main/lib/DesktopMetadata.service.ts'
import { DesktopMetadataHost } from '../src/main/lib/DesktopMetadataHost.service.ts'
import { layer as downloadsLayer } from '../src/main/lib/Downloads.layer.ts'
import { Downloads } from '../src/main/lib/Downloads.service.ts'
import { DownloadsFacadeHost } from '../src/main/lib/DownloadsFacadeHost.service.ts'
import { makeJsonSyntax } from '../src/main/lib/JsonSyntax.driver.ts'
import { JsonSyntax } from '../src/main/lib/JsonSyntax.service.ts'
import { tryHost } from '../src/main/lib/MediaFiles.driver.ts'
import { layer as processLayer } from '../src/main/lib/MetadataProcess.driver.ts'
import { MetadataProcess } from '../src/main/lib/MetadataProcess.service.ts'
import { MetadataProcessHost } from '../src/main/lib/MetadataProcessHost.service.ts'

const baseSource = execFileSync(
  'git',
  ['show', 'f28d553c:apps/desktop/src/main/lib/yt-dlp-info.ts'],
  { encoding: 'utf8' }
)
const baseCode = (await transform(baseSource, { loader: 'ts', format: 'cjs' })).code
const hydrateCode = (
  await transform(
    execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/download-metadata.ts'], {
      encoding: 'utf8'
    }),
    { loader: 'ts', format: 'cjs' }
  )
).code
const load = (code, imports) => {
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
    if (Object.hasOwn(imports, id)) {
      return imports[id]
    }
    throw new Error(`Unexpected base import: ${id}`)
  })
  return module.exports
}
const metadata = load(
  (
    await transform(
      execFileSync(
        'git',
        ['show', 'f28d553c:apps/desktop/src/shared/utils/video-info-metadata.ts'],
        { encoding: 'utf8' }
      ),
      { loader: 'ts', format: 'cjs' }
    )
  ).code,
  {
    'effect/Array': A,
    'effect/Function': F,
    'effect/Option': O,
    'effect/Order': Order,
    'effect/Predicate': P
  }
)
const baseCompile = async (path) =>
  (
    await transform(execFileSync('git', ['show', `f28d553c:${path}`], { encoding: 'utf8' }), {
      loader: 'ts',
      format: 'cjs'
    })
  ).code
const record = load(await baseCompile('apps/desktop/src/shared/RecordFunction.ts'), {})
const pending = load(await baseCompile('apps/desktop/src/shared/utils/pending-download.ts'), {
  '@vidbee/identity/packages': { $DesktopId },
  'effect/Schema': S,
  'effect/String': Str,
  '../RecordFunction.js': record,
  '../types/Desktop.model.js': { DownloadOptions: S.Unknown }
})
const fixture = (scenario) => {
  const trace = []
  const controller = new AbortController()
  const original = Object.assign(new Error('original metadata failure'), { code: 'EFIXTURE' })
  const settings = {
    browserForCookies: scenario.startsWith('browser-') ? 'chrome' : 'none',
    cookiesPath: '/old',
    proxy: 'proxy',
    language: 'de'
  }
  let reads = 0
  let attempts = 0
  const settingsManager = {
    getAll: () => {
      trace.push(['settings', ++reads])
      if (scenario === 'settings-throw') {
        throw original
      }
      return reads === 1 ? settings : { ...settings, browserForCookies: 'firefox' }
    }
  }
  const overlay = (url, input) => {
    trace.push(['overlay', url, input])
    if (scenario === 'overlay-throw') {
      throw original
    }
    if (scenario === 'overlay-reject') {
      return Promise.reject(original)
    }
    if (scenario === 'overlay-null') {
      return Promise.resolve(null)
    }
    if (scenario === 'overlay-false') {
      return Promise.resolve(false)
    }
    if (scenario === 'overlay-zero') {
      return Promise.resolve(0)
    }
    return Promise.resolve(
      scenario === 'overlay'
        ? { browserForCookies: 'chrome', cookiesPath: '/extension' }
        : undefined
    )
  }
  const probe = (browser) => {
    trace.push(['probe', browser])
    if (scenario === 'browser-probe-throw') {
      throw original
    }
    return scenario === 'browser-blocked' ? 'Browser access blocked' : null
  }
  const args = (kind) => (url, input) => {
    trace.push(['args', kind, url, input, input === settings])
    if (scenario === 'args-throw') {
      throw original
    }
    return [kind, '--cookies', input.cookiesPath, url]
  }
  const executable = () => {
    trace.push(['executable'])
    if (scenario === 'path-throw') {
      throw original
    }
    return '/fixture/yt-dlp'
  }
  const stdout = () => {
    if (scenario === 'warning') {
      return 'warning\n {"title":"parsed","duration":3,"formats":[{"tbr":1}]}\n'
    }
    if (scenario === 'bad-first-line') {
      return 'warning\n{bad\n{"title":"later"}'
    }
    if (scenario === 'no-json') {
      return 'warning\njust text'
    }
    if (scenario === 'bad-json') {
      return '{bad'
    }
    if (scenario === 'array') {
      return '[{"id":"array"}]'
    }
    if (scenario === 'null') {
      return 'null'
    }
    if (scenario === 'false') {
      return 'false'
    }
    if (scenario === 'scalar') {
      return '42'
    }
    if (scenario === 'string') {
      return '"scalar"'
    }
    if (scenario === 'null-format') {
      return '{"duration":2,"formats":[null]}'
    }
    if (scenario === 'non-array-formats') {
      return '{"duration":2,"formats":{}}'
    }
    if (scenario === 'no-duration') {
      return '{"duration":0,"formats":[{"tbr":4}]}'
    }
    if (scenario === 'negative-duration') {
      return '{"duration":-2,"formats":[{"tbr":4}]}'
    }
    if (scenario === 'string-duration') {
      return '{"duration":"2","formats":[{"tbr":4}]}'
    }
    if (scenario === 'playlist') {
      return '{"id":"list","title":"Title","entries":[{"id":"a","url":"https://example.test/a"},{"id":"b","url":"https://example.test/b"}]}'
    }
    return '{"title":"Title","thumbnail":"thumb","duration":2,"formats":[{"tbr":4},{"tbr":8,"filesize":1},{"tbr":9,"filesize_approx":2},{"tbr":0},{"tbr":-1},{"tbr":"4"}]}'
  }
  const run = (path, argv, signal) => {
    trace.push(['run', ++attempts, path, argv, signal === controller.signal])
    if (scenario === 'process-throw') {
      throw original
    }
    if (scenario === 'process-reject' || scenario === 'error-logger-throw') {
      return Promise.reject(original)
    }
    if (scenario === 'retry-abort') {
      if (attempts === 1) {
        return Promise.reject(new Error('connection reset'))
      }
      if (signal?.aborted) {
        return Promise.reject(original)
      }
    }
    if (scenario === 'opaque-reject') {
      return Promise.reject('opaque')
    }
    if (scenario === 'pre-abort' && signal?.aborted) {
      return Promise.reject(signal.reason)
    }
    if (scenario === 'retry-success' && attempts < 3) {
      return Promise.reject(new Error('IncompleteRead temporary'))
    }
    if (scenario === 'retry-exhausted') {
      return Promise.reject(new Error('read timed out'))
    }
    if (scenario === 'retry-opaque' && attempts < 2) {
      return Promise.reject('ECONNRESET')
    }
    if (scenario === 'retry-parse') {
      return Promise.resolve('IncompleteRead')
    }
    return Promise.resolve(stdout())
  }
  const loggerOriginal = new Error('logger failure')
  const error = (message, url, failure) => {
    trace.push(['error', message, url, failure === original, String(failure)])
    if (scenario === 'error-logger-throw') {
      throw loggerOriginal
    }
  }
  const warn = (message, failure) =>
    trace.push(['warn', message, failure === original, String(failure)])
  const sleepSync = (ms) => {
    trace.push(['sleep', ms])
    if (scenario === 'retry-abort') {
      controller.abort(original)
    }
  }
  const sleep = (ms) => {
    sleepSync(ms)
    return Promise.resolve()
  }
  if (scenario === 'pre-abort') {
    controller.abort(original)
  }
  return {
    trace,
    original,
    controller,
    settingsManager,
    overlay,
    probe,
    args,
    executable,
    run,
    error,
    warn,
    sleep,
    sleepSync,
    loggerOriginal
  }
}
const run = async (strict, scenario, method, throughDownloads = false) => {
  const f = fixture(scenario)
  const url = 'https://example.test/video'
  const signal = throughDownloads ? undefined : f.controller.signal
  const options = { url, type: 'video', format: 'best' }
  let promise
  if (strict) {
    const host = {
      readSettings: f.settingsManager.getAll,
      applyCookieSettings: f.overlay,
      probeCookieAccess: f.probe,
      buildVideoArgs: f.args('video'),
      buildPlaylistArgs: f.args('playlist'),
      executable: f.executable,
      error: f.error,
      warn: f.warn
    }
    const direct = Effect.flatMap(DesktopMetadata, (service) =>
      method === 'hydrateDownloadMetadata'
        ? service[method](options, signal)
        : service[method](url, method === 'fetchVideoInfoWithCommand' ? undefined : signal)
    )
    const methodMap = {
      fetchVideoInfo: 'getVideoInfo',
      fetchVideoInfoWithCommand: 'getVideoInfoWithCommand',
      fetchPlaylistInfo: 'getPlaylistInfo',
      hydrateDownloadMetadata: 'prepare'
    }
    const program = throughDownloads
      ? Effect.flatMap(Downloads, (service) =>
          method === 'hydrateDownloadMetadata'
            ? service.prepare(options)
            : service[methodMap[method]](url)
        ).pipe(
          Effect.provide(downloadsLayer),
          Effect.provideService(
            DownloadsFacadeHost,
            new Proxy(
              {},
              {
                get: (_target, property) => {
                  throw new Error(`Unexpected facade provider: ${String(property)}`)
                }
              }
            )
          )
        )
      : direct
    promise = Effect.runPromise(
      program.pipe(
        Effect.provide(layer),
        Effect.provideService(DesktopMetadataHost, host),
        Effect.provideService(MetadataProcess, {
          run: (...args) => tryHost('process', () => f.run(...args))
        }),
        Effect.provideService(JsonSyntax, makeJsonSyntax(JSON.parse)),
        Effect.provideService(DownloadTiming, {
          turn: () => tryHost('turn', () => Promise.resolve()),
          sleep: (ms) => Effect.sync(() => f.sleepSync(ms))
        }),
        Effect.mapError((failure) => failure.original)
      )
    )
  } else {
    const api = load(baseCode, {
      '@vidbee/downloader-core': { mapPlaylistInfo },
      '@vidbee/downloader-core-legacy': {
        retryTransientYtDlpNetworkError: (run) => retryTransientYtDlpNetworkError(run, f.sleep)
      },
      '../settings.compatibility': { settingsManager: f.settingsManager },
      '../utils/logger': { scopedLoggers: { download: { error: f.error } } },
      './browser-cookie-access': { probeConfiguredBrowserCookieAccess: f.probe },
      './command-utils': {
        buildVideoInfoArgs: f.args('video'),
        buildPlaylistInfoArgs: f.args('playlist'),
        formatYtDlpCommand
      },
      './extension-cookies': { applyExtensionCookieSettings: f.overlay },
      './yt-dlp-metadata-command': { runYtDlpMetadataCommand: f.run },
      './ytdlp-manager': { ytdlpManager: { getPath: f.executable } }
    })
    if (method === 'hydrateDownloadMetadata') {
      const hydration = load(hydrateCode, {
        '../../compatibility/shared/utils/pending-download': pending,
        '../../shared/utils/video-info-metadata': metadata,
        '../utils/logger': { scopedLoggers: { download: { warn: f.warn } } },
        './yt-dlp-info': api
      })
      promise = hydration.hydrateDownloadMetadata(options, signal)
    } else {
      promise = api[method](url, method === 'fetchVideoInfoWithCommand' ? undefined : signal)
    }
  }
  const prefix = structuredClone(f.trace)
  const outcome = await promise.then(
    (value) => ({ value }),
    (failure) => ({
      error: {
        name: failure?.name,
        message: failure?.message,
        code: failure?.code,
        same: failure === f.original,
        sameLogger: failure === f.loggerOriginal,
        text: String(failure)
      }
    })
  )
  return { prefix, trace: f.trace, outcome }
}
const scenarios = [
  'success',
  'overlay',
  'overlay-null',
  'overlay-false',
  'overlay-zero',
  'error-logger-throw',
  'retry-abort',
  'browser-allowed',
  'browser-blocked',
  'browser-probe-throw',
  'settings-throw',
  'overlay-throw',
  'overlay-reject',
  'args-throw',
  'path-throw',
  'process-throw',
  'process-reject',
  'opaque-reject',
  'pre-abort',
  'retry-success',
  'retry-exhausted',
  'retry-opaque',
  'retry-parse',
  'warning',
  'bad-first-line',
  'no-json',
  'bad-json',
  'array',
  'null',
  'false',
  'scalar',
  'string',
  'null-format',
  'non-array-formats',
  'no-duration',
  'negative-duration',
  'string-duration',
  'playlist'
]
for (const method of [
  'fetchVideoInfo',
  'fetchVideoInfoWithCommand',
  'fetchPlaylistInfo',
  'hydrateDownloadMetadata'
]) {
  for (const scenario of scenarios) {
    test(`DesktopMetadata real fetch matches live base: ${method}/${scenario}`, async () => {
      assert.deepEqual(await run(true, scenario, method), await run(false, scenario, method))
    })
    test(`Downloads uses the native metadata owner against live base: ${method}/${scenario}`, async () => {
      assert.deepEqual(
        await run(true, scenario, method, true),
        await run(false, scenario, method, true)
      )
    })
  }
}

test('DesktopMetadata native fetch interruption releases the child owned by the real process driver', {
  timeout: 10_000
}, async () => {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.pid = 123
  child.exitCode = null
  child.signalCode = null
  let acquired
  const spawned = new Promise((resolve) => {
    acquired = resolve
  })
  const trace = []
  const f = fixture('success')
  const signal = f.controller.signal
  const originalRemove = signal.removeEventListener.bind(signal)
  signal.removeEventListener = (...args) => {
    trace.push(['unlisten', args[0]])
    originalRemove(...args)
  }
  const fiber = Effect.runFork(
    Effect.flatMap(DesktopMetadata, (service) => service.fetchVideoInfo('url', signal)).pipe(
      Effect.provide(layer),
      Effect.provideService(DesktopMetadataHost, {
        readSettings: f.settingsManager.getAll,
        applyCookieSettings: f.overlay,
        probeCookieAccess: f.probe,
        buildVideoArgs: f.args('video'),
        buildPlaylistArgs: f.args('playlist'),
        executable: f.executable,
        error: f.error,
        warn: f.warn
      }),
      Effect.provide(processLayer),
      Effect.provideService(MetadataProcessHost, {
        spawn: () => {
          trace.push(['spawn'])
          acquired()
          return child
        },
        lowerPriority: (pid) => trace.push(['priority', pid]),
        kill: (pid) => trace.push(['kill', pid])
      }),
      Effect.provideService(JsonSyntax, makeJsonSyntax(JSON.parse)),
      Effect.provideService(DownloadTiming, { turn: () => Effect.void, sleep: () => Effect.void })
    )
  )
  await spawned
  assert.equal(child.listenerCount('close'), 1)
  await Effect.runPromise(Fiber.interrupt(fiber))
  assert.deepEqual(trace, [['spawn'], ['priority', 123], ['unlisten', 'abort'], ['kill', 123]])
  assert.deepEqual(
    f.trace.filter((row) => row[0] === 'error'),
    []
  )
  child.emit('close', null)
  f.controller.abort()
  assert.equal(trace.filter((row) => row[0] === 'kill').length, 1)
})

test('DesktopMetadata native interruption during retry sleep cancels the retry continuation', {
  timeout: 10_000
}, async () => {
  const f = fixture('retry-exhausted')
  let entered
  const sleeping = new Promise((resolve) => {
    entered = resolve
  })
  let sleeps = 0
  let released = 0
  const fiber = Effect.runFork(
    Effect.flatMap(DesktopMetadata, (service) => service.fetchVideoInfo('url')).pipe(
      Effect.provide(layer),
      Effect.provideService(DesktopMetadataHost, {
        readSettings: f.settingsManager.getAll,
        applyCookieSettings: f.overlay,
        probeCookieAccess: f.probe,
        buildVideoArgs: f.args('video'),
        buildPlaylistArgs: f.args('playlist'),
        executable: f.executable,
        error: f.error,
        warn: f.warn
      }),
      Effect.provideService(MetadataProcess, {
        run: (...args) => tryHost('process', () => f.run(...args))
      }),
      Effect.provideService(JsonSyntax, makeJsonSyntax(JSON.parse)),
      Effect.provideService(DownloadTiming, {
        turn: () => Effect.void,
        sleep: () =>
          Effect.callback(() => {
            sleeps++
            entered()
            return Effect.sync(() => {
              released++
            })
          })
      })
    )
  )
  await sleeping
  await Effect.runPromise(Fiber.interrupt(fiber))
  assert.equal(sleeps, 1)
  assert.equal(released, 1)
  assert.equal(f.trace.filter((row) => row[0] === 'run').length, 1)
})
