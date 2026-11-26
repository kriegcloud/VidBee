import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DownloadTiming } from '@vidbee/downloader-core/DownloadTiming.service'
import { $DesktopId } from '@vidbee/identity/packages'
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as F from 'effect/Function'
import * as O from 'effect/Option'
import * as Order from 'effect/Order'
import * as P from 'effect/Predicate'
import * as S from 'effect/Schema'
import * as Str from 'effect/String'
import { transform } from 'esbuild'
import { hydrateMetadata } from '../src/main/lib/DesktopMetadata.layer.ts'
import { DesktopMetadata } from '../src/main/lib/DesktopMetadata.service.ts'
import { DesktopMetadataHost } from '../src/main/lib/DesktopMetadataHost.service.ts'
import { layer } from '../src/main/lib/DesktopMetadataWire.layer.ts'
import { makeJsonSyntax } from '../src/main/lib/JsonSyntax.driver.ts'
import { JsonSyntax } from '../src/main/lib/JsonSyntax.service.ts'
import { runHydration } from '../src/main/lib/legacy/DownloadsCleanup.entry.ts'
import { tryHost } from '../src/main/lib/MediaFiles.driver.ts'
import { MetadataProcess } from '../src/main/lib/MetadataProcess.service.ts'

const baseSource = (name) => execFileSync('git', ['show', `f28d553c:${name}`], { encoding: 'utf8' })
const compile = async (source) => (await transform(source, { loader: 'ts', format: 'cjs' })).code
const hydrateCode = await compile(baseSource('apps/desktop/src/main/lib/download-metadata.ts'))
const currentCode = await compile(
  readFileSync('apps/desktop/src/main/lib/download-metadata.ts', 'utf8')
)
const pendingCode = await compile(baseSource('apps/desktop/src/shared/utils/pending-download.ts'))
const metadataCode = await compile(
  baseSource('apps/desktop/src/shared/utils/video-info-metadata.ts')
)
const load = (code, imports = {}) => {
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
    if (Object.hasOwn(imports, id)) {
      return imports[id]
    }
    throw new Error(`Unexpected base import ${id}`)
  })
  return module.exports
}
const record = load(await compile(baseSource('apps/desktop/src/shared/RecordFunction.ts')))
const pending = load(pendingCode, {
  '@vidbee/identity/packages': { $DesktopId },
  'effect/Schema': S,
  'effect/String': Str,
  '../RecordFunction.js': record,
  // The pending-row constructor's schema is not used by hydration's text predicate.
  '../types/Desktop.model.js': { DownloadOptions: S.Unknown }
})
const metadata = load(metadataCode, {
  'effect/Array': A,
  'effect/Function': F,
  'effect/Option': O,
  'effect/Order': Order,
  'effect/Predicate': P
})
const observedTrim = function () {
  this.trace.push(['trim-call', this.field, this === this.owner])
  if (this.failure) {
    throw this.failure
  }
  return this.trimResult
}
const fixture = (scenario) => {
  const controller = new AbortController()
  const original = new Error('fixture metadata failure')
  const trace = []
  let release
  const held = new Promise((resolve, reject) => {
    release = { resolve, reject }
  })
  let options = { url: 'https://example.test', type: 'video', format: 'best' }
  let info = {
    title: 'fetched',
    thumbnail: '/fetched.jpg',
    description: 'description',
    extractor_key: 'fixture',
    uploader: 'author',
    view_count: 123,
    duration: 90,
    arbitrary: { retain: true }
  }
  if (scenario === 'complete') {
    options = { ...options, title: ' title ', thumbnail: ' thumb ' }
  }
  if (scenario === 'partial') {
    options = { ...options, title: ' retained ', thumbnail: '   ' }
  }
  if (scenario === 'preserve-values') {
    options = {
      ...options,
      title: '',
      thumbnail: null,
      description: '',
      channel: false,
      uploader: 0,
      viewCount: 0,
      duration: null
    }
  }
  if (scenario.startsWith('trim-')) {
    const field = scenario.includes('thumbnail') ? 'thumbnail' : 'title'
    const observed = { trimResult: scenario.endsWith('truthy') ? 7 : '' }
    Object.defineProperties(observed, {
      trace: { value: trace },
      field: { value: field },
      owner: { value: observed },
      failure: { value: scenario.endsWith('throws') ? original : undefined },
      trim: {
        get() {
          trace.push(['trim-get', field])
          return scenario.endsWith('noncallable') ? null : observedTrim
        }
      }
    })
    options = { ...options, [field]: observed }
  }
  if (scenario === 'uploader-fallback') {
    info = { ...info, uploader: null }
  }
  if (scenario === 'null-info') {
    info = null
  }
  if (scenario === 'false-info') {
    info = false
  }
  if (scenario === 'scalar-info') {
    info = 'text'
  }
  if (scenario === 'missing-info') {
    info = undefined
  }
  if (scenario === 'pre-aborted') {
    controller.abort(original)
  }
  if (scenario === 'bad-title') {
    options.title = 3
  }
  if (scenario === 'bad-thumbnail') {
    options = { ...options, title: 'title', thumbnail: 3 }
  }
  if (scenario === 'title-getter') {
    Object.defineProperty(options, 'title', {
      get() {
        trace.push(['title'])
        throw original
      },
      enumerable: true
    })
  }
  if (scenario === 'info-getter') {
    Object.defineProperty(info, 'title', {
      get() {
        trace.push(['info-title'])
        throw original
      },
      enumerable: true
    })
  }
  if (scenario === 'url-getter') {
    Object.defineProperty(options, 'url', {
      get() {
        trace.push(['url'])
        throw original
      },
      enumerable: true
    })
  }
  if (scenario === 'info-observe') {
    Object.defineProperty(info, 'title', {
      get() {
        trace.push(['info-title'])
        return 'observed title'
      },
      enumerable: true
    })
  }
  const fetchVideoInfo = (url, signal) => {
    trace.push(['fetch', url, signal === controller.signal])
    if (scenario === 'held-success' || scenario === 'held-failure') {
      return held
    }
    if (scenario === 'direct-result') {
      return info
    }
    if (scenario === 'sync-throw') {
      throw original
    }
    if (scenario === 'failure' || scenario === 'warning-throw') {
      return Promise.reject(original)
    }
    if (scenario === 'abort-success') {
      controller.abort(original)
      return Promise.resolve(info)
    }
    if (scenario === 'abort-failure') {
      controller.abort(original)
      return Promise.reject(original)
    }
    return Promise.resolve(info)
  }
  const warn = (message, error) => {
    trace.push(['warn', message, error.name, error.message, error === original])
    if (scenario === 'warning-throw') {
      throw original
    }
  }
  return {
    options,
    info,
    original,
    trace,
    controller,
    fetchVideoInfo,
    warn,
    release,
    trimScenario: scenario.startsWith('trim-')
  }
}
const outcome = (promise, fixture) =>
  promise.then(
    (value) => ({
      value: fixture.trimScenario
        ? {
            ...value,
            title:
              value.title === fixture.options.title && typeof value.title === 'object'
                ? { retainedTrimValue: true }
                : value.title,
            thumbnail:
              value.thumbnail === fixture.options.thumbnail && typeof value.thumbnail === 'object'
                ? { retainedTrimValue: true }
                : value.thumbnail
          }
        : Object.getOwnPropertyDescriptor(value, 'url')?.get
          ? { keys: Object.keys(value), urlGetter: true }
          : value,
      retainedInput: value === fixture.options
    }),
    (error) => ({
      error: { name: error.name, message: error.message, original: error === fixture.original }
    })
  )
const run = async (strict, scenario, compatibility = false) => {
  const f = fixture(scenario)
  let promise
  if (strict && !compatibility) {
    const host = {
      readSettings: () => ({}),
      applyCookieSettings: () => Promise.resolve(undefined),
      probeCookieAccess: () => null,
      buildVideoArgs: () => [],
      buildPlaylistArgs: () => {
        throw new Error('Unexpected playlist builder')
      },
      executable: () => 'fixture',
      error: () => {},
      warn: f.warn
    }
    promise = Effect.runPromise(
      Effect.flatMap(DesktopMetadata, (service) =>
        service.hydrateDownloadMetadata(f.options, f.controller.signal)
      ).pipe(
        Effect.provide(layer),
        Effect.provideService(DesktopMetadataHost, host),
        Effect.provideService(MetadataProcess, {
          run: () =>
            tryHost('fixture', () => f.fetchVideoInfo(f.options.url, f.controller.signal)).pipe(
              Effect.as('fixture')
            )
        }),
        Effect.provideService(
          JsonSyntax,
          makeJsonSyntax(() => f.info)
        ),
        Effect.provideService(DownloadTiming, {
          turn: () => Effect.void,
          sleep: () => Effect.void
        }),
        Effect.mapError((failure) => failure.original)
      )
    )
  } else {
    const api = load(strict ? currentCode : hydrateCode, {
      '../../compatibility/shared/utils/pending-download': pending,
      '../../shared/utils/video-info-metadata': metadata,
      '../utils/logger': { scopedLoggers: { download: { warn: f.warn } } },
      './yt-dlp-info': { fetchVideoInfo: f.fetchVideoInfo },
      './DesktopMetadata.layer': { hydrateMetadata },
      './MediaFiles.driver': { tryHost },
      './legacy/DownloadsCleanup.entry': { runHydration },
      'effect/Effect': Effect
    })
    promise = api.hydrateDownloadMetadata(f.options, f.controller.signal)
  }
  const prefix = structuredClone(f.trace)
  let settled = false
  const observed = outcome(promise, f)
  observed.then(() => {
    settled = true
  })
  const turns = []
  for (let turn = 0; turn < 24; turn++) {
    await Promise.resolve()
    turns.push({ settled, trace: structuredClone(f.trace) })
    if (turn === 7) {
      if (scenario === 'held-success') {
        f.release.resolve(f.info)
      }
      if (scenario === 'held-failure') {
        f.release.reject(f.original)
      }
    }
  }
  return { ...(compatibility ? { prefix, turns } : {}), outcome: await observed, trace: f.trace }
}
for (const scenario of [
  'trim-title-empty',
  'trim-title-truthy',
  'trim-title-throws',
  'trim-title-noncallable',
  'trim-thumbnail-empty',
  'trim-thumbnail-truthy',
  'trim-thumbnail-throws',
  'trim-thumbnail-noncallable',
  'complete',
  'partial',
  'empty',
  'preserve-values',
  'uploader-fallback',
  'false-info',
  'scalar-info',
  'missing-info',
  'pre-aborted',
  'sync-throw',
  'failure',
  'abort-success',
  'abort-failure'
]) {
  test(`DesktopMetadata strict hydration matches live base: ${scenario}`, async () => {
    assert.deepEqual(await run(true, scenario), await run(false, scenario))
  })
}

for (const scenario of [
  'trim-title-empty',
  'trim-title-truthy',
  'trim-title-throws',
  'trim-title-noncallable',
  'trim-thumbnail-empty',
  'trim-thumbnail-truthy',
  'trim-thumbnail-throws',
  'trim-thumbnail-noncallable',
  'complete',
  'partial',
  'empty',
  'preserve-values',
  'uploader-fallback',
  'null-info',
  'false-info',
  'scalar-info',
  'missing-info',
  'pre-aborted',
  'sync-throw',
  'failure',
  'abort-success',
  'abort-failure',
  'bad-title',
  'bad-thumbnail',
  'title-getter',
  'info-getter',
  'url-getter',
  'warning-throw',
  'held-success',
  'held-failure',
  'direct-result',
  'info-observe'
]) {
  test(`DesktopMetadata actual compatibility shares hydration owner and all Promise turns with live base: ${scenario}`, async () => {
    assert.deepEqual(await run(true, scenario, true), await run(false, scenario, true))
  })
}
