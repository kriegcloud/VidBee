import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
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
import {
  captureMetadata,
  fetchMetadata,
  fetchMetadataWithCommand,
  inflateMetadataSizes,
  interpretCapturedMetadata,
  interpretPlaylistMetadata,
  interpretVideoMetadata,
  metadataSettingsForUrl,
  parseMetadataPayload
} from '../src/main/lib/DesktopMetadata.layer.ts'
import { DesktopMetadata } from '../src/main/lib/DesktopMetadata.service.ts'
import { DesktopMetadataHost } from '../src/main/lib/DesktopMetadataHost.service.ts'
import { layer } from '../src/main/lib/DesktopMetadataWire.layer.ts'
import { layer as downloadsLayer } from '../src/main/lib/Downloads.layer.ts'
import { Downloads } from '../src/main/lib/Downloads.service.ts'
import { DownloadsFacadeHost } from '../src/main/lib/DownloadsFacadeHost.service.ts'
import { makeJsonSyntax } from '../src/main/lib/JsonSyntax.driver.ts'
import { JsonSyntax } from '../src/main/lib/JsonSyntax.service.ts'
import { tryLegacyHost } from '../src/main/lib/LegacyRejection.driver.ts'
import { runHydration, runMetadataParse } from '../src/main/lib/legacy/DownloadsCleanup.entry.ts'
import { carry, tryHost } from '../src/main/lib/MediaFiles.driver.ts'
import { layer as processLayer } from '../src/main/lib/MetadataProcess.driver.ts'
import { MetadataProcess } from '../src/main/lib/MetadataProcess.service.ts'
import { MetadataProcessHost } from '../src/main/lib/MetadataProcessHost.service.ts'

const baseSource = execFileSync(
  'git',
  ['show', 'f28d553c:apps/desktop/src/main/lib/yt-dlp-info.ts'],
  { encoding: 'utf8' }
)
const baseCode = (await transform(baseSource, { loader: 'ts', format: 'cjs' })).code
const currentCode = (
  await transform(readFileSync('apps/desktop/src/main/lib/yt-dlp-info.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs'
  })
).code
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
  let release
  const held = new Promise((resolve, reject) => {
    release = { resolve, reject }
  })
  const original = Object.assign(new Error('original metadata failure'), { code: 'EFIXTURE' })
  const settings = {
    browserForCookies: scenario.startsWith('browser-') ? 'chrome' : 'none',
    cookiesPath: '/old',
    proxy: 'proxy',
    language: 'de'
  }
  if (scenario === 'settings-browser-getter') {
    Object.defineProperty(settings, 'browserForCookies', {
      get() {
        trace.push(['browser-getter'])
        return 'chrome'
      }
    })
  }
  if (scenario === 'browser-switch-off' || scenario === 'browser-second-getter-throw') {
    let browserReads = 0
    Object.defineProperty(settings, 'browserForCookies', {
      get() {
        trace.push(['changing-browser', ++browserReads])
        if (browserReads === 3 && scenario === 'browser-second-getter-throw') {
          throw original
        }
        return browserReads === 3 ? 'none' : 'chrome'
      }
    })
  }
  if (scenario === 'settings-cookies-getter') {
    Object.defineProperty(settings, 'cookiesPath', {
      get() {
        trace.push(['cookies-getter'])
        return '/getter'
      }
    })
  }
  if (scenario === 'settings-browser-throw' || scenario === 'settings-cookies-throw') {
    Object.defineProperty(
      settings,
      scenario === 'settings-browser-throw' ? 'browserForCookies' : 'cookiesPath',
      {
        get() {
          trace.push(['settings-getter-throw'])
          throw original
        }
      }
    )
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
    if (scenario.startsWith('held-overlay-')) {
      return held
    }
    if (scenario === 'overlay-direct') {
      return { cookiesPath: '/direct' }
    }
    if (scenario === 'overlay-getter-throw') {
      return Promise.resolve(
        Object.defineProperty({}, 'cookiesPath', {
          enumerable: true,
          get() {
            throw original
          }
        })
      )
    }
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
    if (scenario.startsWith('held-process-')) {
      return held
    }
    if (scenario === 'process-direct') {
      return stdout()
    }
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
    held,
    release,
    stdout,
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
const run = async (strict, scenario, method, throughDownloads = false, compatibility = false) => {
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
          run: (...args) => tryHost('process', () => f.run(...args)),
          runRaw: (...args) => tryLegacyHost({ operation: 'process', body: () => f.run(...args) })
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
    const imported = (name, value) => {
      const source = {}
      Object.defineProperty(source, name, {
        get() {
          if (scenario.includes('acquire') || scenario === 'retry-call-throw') {
            f.trace.push(['acquire', name])
          }
          if (scenario === `${name}-acquire-throw`) {
            throw f.original
          }
          return value
        }
      })
      return source
    }
    const api = load(compatibility ? currentCode : baseCode, {
      'effect/Effect': Effect,
      './DesktopMetadata.layer': {
        captureMetadata,
        fetchMetadata,
        fetchMetadataWithCommand,
        interpretVideoMetadata,
        inflateMetadataSizes,
        interpretCapturedMetadata,
        interpretPlaylistMetadata,
        metadataSettingsForUrl,
        parseMetadataPayload
      },
      './legacy/DownloadsCleanup.entry': { runHydration, runMetadataParse },
      './MediaFiles.driver': { carry, tryHost },
      '@vidbee/downloader-core': {
        mapPlaylistInfo: scenario.startsWith('map-')
          ? (value, sourceUrl) => {
              f.trace.push(['map', value, sourceUrl])
              if (scenario === 'map-throw') {
                throw f.original
              }
              return mapPlaylistInfo(value, sourceUrl)
            }
          : mapPlaylistInfo
      },
      '@vidbee/downloader-core-legacy': imported('retryTransientYtDlpNetworkError', (run) => {
        if (scenario === 'retry-call-throw') {
          throw f.original
        }
        if (scenario === 'held-retry-success' || scenario === 'held-retry-reject') {
          return f.held
        }
        return retryTransientYtDlpNetworkError(run, f.sleep)
      }),
      '../settings.compatibility': { settingsManager: f.settingsManager },
      '../utils/logger': { scopedLoggers: { download: { error: f.error } } },
      './browser-cookie-access': { probeConfiguredBrowserCookieAccess: f.probe },
      './command-utils': Object.defineProperties(
        {},
        {
          buildVideoInfoArgs: {
            get: () => imported('buildVideoInfoArgs', f.args('video')).buildVideoInfoArgs
          },
          buildPlaylistInfoArgs: {
            get: () => imported('buildPlaylistInfoArgs', f.args('playlist')).buildPlaylistInfoArgs
          },
          formatYtDlpCommand: {
            get: () =>
              imported('formatYtDlpCommand', (args) => {
                if (scenario === 'format-throw') {
                  f.trace.push(['format', args])
                }
                if (scenario === 'format-throw') {
                  throw f.original
                }
                return formatYtDlpCommand(args)
              }).formatYtDlpCommand
          }
        }
      ),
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
  const turns = []
  let settled = false
  const observed = promise.then(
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
  observed.then(() => {
    settled = true
  })
  for (let turn = 0; turn < 50; turn += 1) {
    if (turn === 7 && scenario.startsWith('held-')) {
      f.trace.push(['release-held'])
      if (scenario.endsWith('-reject')) {
        f.release.reject(f.original)
      } else {
        f.release.resolve(
          scenario.startsWith('held-overlay-') ? { cookiesPath: '/held' } : f.stdout()
        )
      }
    }
    await Promise.resolve()
    turns.push({ settled, trace: structuredClone(f.trace) })
  }
  const outcome = await observed
  return { prefix, trace: f.trace, outcome, ...(strict ? {} : { turns }) }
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
    if (method !== 'hydrateDownloadMetadata') {
      test(`Compatibility metadata Promise turns match live base: ${method}/${scenario}`, async () => {
        assert.deepEqual(
          await run(false, scenario, method, false, true),
          await run(false, scenario, method)
        )
      })
    }
    test(`DesktopMetadata real fetch matches live base: ${method}/${scenario}`, async () => {
      assert.deepEqual(
        await run(true, scenario, method),
        await run(false, scenario, method).then(({ turns, ...result }) => result)
      )
    })
    test(`Downloads uses the native metadata owner against live base: ${method}/${scenario}`, async () => {
      assert.deepEqual(
        await run(true, scenario, method, true),
        await run(false, scenario, method, true).then(({ turns, ...result }) => result)
      )
    })
  }
}

for (const method of ['fetchVideoInfo', 'fetchVideoInfoWithCommand', 'fetchPlaylistInfo']) {
  for (const scenario of [
    'held-overlay-success',
    'held-overlay-reject',
    'held-process-success',
    'held-process-reject',
    'overlay-direct',
    'overlay-getter-throw',
    'process-direct',
    'settings-browser-getter',
    'settings-cookies-getter',
    'settings-browser-throw',
    'settings-cookies-throw',
    'map-observation',
    'map-throw',
    'browser-switch-off',
    'browser-second-getter-throw',
    'buildVideoInfoArgs-acquire-throw',
    'buildPlaylistInfoArgs-acquire-throw',
    'formatYtDlpCommand-acquire-throw',
    'retryTransientYtDlpNetworkError-acquire-throw',
    'retry-call-throw',
    'format-throw',
    'held-retry-success',
    'held-retry-reject'
  ]) {
    test(`Compatibility metadata held/acquisition Promise turns match live base: ${method}/${scenario}`, async () => {
      assert.deepEqual(
        await run(false, scenario, method, false, true),
        await run(false, scenario, method)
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
        run: (...args) => tryHost('process', () => f.run(...args)),
        runRaw: (...args) => tryLegacyHost({ operation: 'process', body: () => f.run(...args) })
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

const baseInflationCode = (
  await transform(
    baseSource.slice(
      baseSource.indexOf('const inflateEstimatedSizes'),
      baseSource.indexOf('const parseVideoInfoPayload')
    ),
    { loader: 'ts' }
  )
).code
const baseInflation = new Function(
  `"use strict"; ${baseInflationCode}; return inflateEstimatedSizes`
)()

for (const scenario of [
  'plain',
  'zero',
  'negative',
  'missing',
  'string',
  'infinite',
  'null-root',
  'null-format',
  'missing-formats',
  'object-formats',
  'sized',
  'approximate',
  'zero-rate',
  'negative-rate',
  'string-rate',
  'throw-set',
  'readonly-estimate',
  'getter-only-estimate',
  'nonextensible-format',
  'rejecting-proxy',
  'undefined-root',
  'undefined-format',
  'primitive-root',
  'array-format',
  'throw-formats',
  'throw-duration',
  'throw-filesize',
  'throw-filesize_approx',
  'throw-tbr'
]) {
  test(`shared inflation observes live base property order and identity: ${scenario}`, () => {
    const run = (inflate) => {
      const trace = []
      const original = new Error('inflation setter failed')
      let estimate
      let format = scenario === 'array-format' ? [] : {}
      for (const [key, value] of [
        ['filesize', scenario === 'sized' ? 3 : undefined],
        ['filesize_approx', scenario === 'approximate' ? 4 : undefined],
        [
          'tbr',
          scenario === 'zero-rate'
            ? 0
            : scenario === 'negative-rate'
              ? -1
              : scenario === 'string-rate'
                ? '8'
                : 8
        ]
      ]) {
        Object.defineProperty(format, key, {
          enumerable: true,
          configurable: true,
          get() {
            trace.push(['read', key])
            if (scenario === `throw-${key}`) {
              throw original
            }
            if (key === 'filesize_approx' && estimate !== undefined) {
              return estimate
            }
            return value
          },
          set(next) {
            trace.push(['write', key, next])
            if (scenario === 'throw-set') {
              throw original
            }
            estimate = next
          }
        })
      }
      if (scenario === 'readonly-estimate') {
        Object.defineProperty(format, 'filesize_approx', { value: undefined, writable: false })
      }
      if (scenario === 'getter-only-estimate') {
        Object.defineProperty(format, 'filesize_approx', { set: undefined })
      }
      if (scenario === 'nonextensible-format') {
        Reflect.deleteProperty(format, 'filesize_approx')
        Object.preventExtensions(format)
      }
      if (scenario === 'rejecting-proxy') {
        format = new Proxy(format, {
          set(_target, key, value) {
            trace.push(['proxy-set', key, value])
            return false
          }
        })
      }
      const duration =
        scenario === 'zero'
          ? 0
          : scenario === 'negative'
            ? -1
            : scenario === 'missing'
              ? undefined
              : scenario === 'string'
                ? '2'
                : scenario === 'infinite'
                  ? Number.POSITIVE_INFINITY
                  : 2
      const formats =
        scenario === 'null-format'
          ? [null]
          : scenario === 'undefined-format'
            ? [undefined]
            : scenario === 'missing-formats'
              ? undefined
              : scenario === 'object-formats'
                ? {}
                : [format]
      const info =
        scenario === 'null-root'
          ? null
          : scenario === 'undefined-root'
            ? undefined
            : scenario === 'primitive-root'
              ? 3
              : Object.defineProperties(
                  {},
                  {
                    duration: {
                      get() {
                        trace.push(['read', 'duration'])
                        if (scenario === 'throw-duration') {
                          throw original
                        }
                        return duration
                      }
                    },
                    formats: {
                      get() {
                        trace.push(['read', 'formats'])
                        if (scenario === 'throw-formats') {
                          throw original
                        }
                        return formats
                      }
                    }
                  }
                )
      try {
        const result = inflate(info)
        return { trace, estimate, retained: result === info }
      } catch (error) {
        if (error !== original && !(error instanceof TypeError)) {
          throw error
        }
        return {
          trace,
          estimate,
          original: error === original,
          error: {
            name: error.name,
            message: error.message
          }
        }
      }
    }
    assert.deepEqual(run(inflateMetadataSizes), run(baseInflation))
  })
}

for (const scenario of [
  'bigint-duration',
  'boxed-bigint-duration',
  'late-bigint-rate',
  'late-boxed-rate',
  'throw-duration-coercion',
  'throw-rate-coercion'
]) {
  test(`shared inflation retains native arithmetic against live base: ${scenario}`, () => {
    const run = (inflate) => {
      const trace = []
      const original = new Error('original arithmetic conversion failure')
      const observed = (label, value, throws) => ({
        [Symbol.toPrimitive](hint) {
          trace.push(['coerce', label, hint])
          if (throws) {
            throw original
          }
          return value
        }
      })
      let reads = 0
      const format = {
        get tbr() {
          reads += 1
          trace.push(['rate', reads])
          if (reads < 3) {
            return 8
          }
          if (scenario === 'late-bigint-rate') {
            return 8n
          }
          if (scenario === 'late-boxed-rate') {
            return observed('rate', 8n, false)
          }
          if (scenario === 'throw-rate-coercion') {
            return observed('rate', 8, true)
          }
          return 8
        }
      }
      const duration =
        scenario === 'bigint-duration'
          ? 2n
          : scenario === 'boxed-bigint-duration'
            ? observed('duration', 2n, false)
            : scenario === 'throw-duration-coercion'
              ? observed('duration', 2, true)
              : 2
      const info = { formats: [format], duration }
      try {
        const result = inflate(info)
        return { trace, retained: result === info, estimate: format.filesize_approx }
      } catch (error) {
        if (error !== original && !(error instanceof TypeError)) {
          throw error
        }
        return {
          trace,
          estimate: format.filesize_approx,
          original: error === original,
          error: { name: error.name, message: error.message }
        }
      }
    }
    assert.deepEqual(run(inflateMetadataSizes), run(baseInflation))
  })
}
