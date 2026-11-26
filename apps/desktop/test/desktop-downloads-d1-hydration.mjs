import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
import { layer } from '../src/main/lib/DesktopMetadata.layer.ts'
import { DesktopMetadata } from '../src/main/lib/DesktopMetadata.service.ts'
import { DesktopMetadataHost } from '../src/main/lib/DesktopMetadataHost.service.ts'
import { makeJsonSyntax } from '../src/main/lib/JsonSyntax.driver.ts'
import { JsonSyntax } from '../src/main/lib/JsonSyntax.service.ts'
import { tryHost } from '../src/main/lib/MediaFiles.driver.ts'
import { MetadataProcess } from '../src/main/lib/MetadataProcess.service.ts'

const baseSource = (name) => execFileSync('git', ['show', `f28d553c:${name}`], { encoding: 'utf8' })
const compile = async (source) => (await transform(source, { loader: 'ts', format: 'cjs' })).code
const hydrateCode = await compile(baseSource('apps/desktop/src/main/lib/download-metadata.ts'))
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
const fixture = (scenario) => {
  const controller = new AbortController()
  const original = new Error('fixture metadata failure')
  const trace = []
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
  const fetchVideoInfo = (url, signal) => {
    trace.push(['fetch', url, signal === controller.signal])
    if (scenario === 'sync-throw') {
      throw original
    }
    if (scenario === 'failure') {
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
  const warn = (message, error) => trace.push(['warn', message, error === original])
  return { options, info, original, trace, controller, fetchVideoInfo, warn }
}
const outcome = (promise, fixture) =>
  promise.then(
    (value) => ({ value, retainedInput: value === fixture.options }),
    (error) => ({
      error: { name: error.name, message: error.message, original: error === fixture.original }
    })
  )
const run = async (strict, scenario) => {
  const f = fixture(scenario)
  let promise
  if (strict) {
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
    const api = load(hydrateCode, {
      '../../compatibility/shared/utils/pending-download': pending,
      '../../shared/utils/video-info-metadata': metadata,
      '../utils/logger': { scopedLoggers: { download: { warn: f.warn } } },
      './yt-dlp-info': { fetchVideoInfo: f.fetchVideoInfo }
    })
    promise = api.hydrateDownloadMetadata(f.options, f.controller.signal)
  }
  return { outcome: await outcome(promise, f), trace: f.trace }
}
for (const scenario of [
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
