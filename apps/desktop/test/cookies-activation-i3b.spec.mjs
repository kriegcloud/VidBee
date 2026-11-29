import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import * as paths from 'node:path'
import { it } from '@effect/vitest'
import * as CookieSetting from '@vidbee/downloader-core/browser-cookies-setting'
import * as CookiePaths from '@vidbee/downloader-core/cookie-browser-paths'
import * as CookieSetup from '@vidbee/downloader-core/cookie-setup'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as S from 'effect/Schema'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import { makeBrowserCookiesEntry } from '../src/main/ipc/legacy/BrowserCookiesActivation.entry.ts'
import * as Policy from '../src/main/lib/BrowserCookieFiles.driver.ts'
import { browserCookiesOwnersLayer } from '../src/main/lib/BrowserCookies.layer.ts'
import { BrowserCookies } from '../src/main/lib/BrowserCookies.service.ts'
import { layer as filesLayer } from '../src/main/lib/Files.layer.ts'
import { Files } from '../src/main/lib/Files.service.ts'
import { LegacyOwnerRejection } from '../src/main/lib/LegacyOwnerRejection.model.ts'
import * as LegacyRejection from '../src/main/lib/LegacyRejection.driver.ts'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver.ts'
import { resolvePathWithHome } from '../src/main/utils/HomePath.service.ts'
import { ExtensionConnection } from '../src/shared/Downloads.model.ts'

const nativeRequire = createRequire(import.meta.url)
const root = 'apps/desktop/src/main/'
const frozenSources = new Map()
const source = (file, base) => {
  if (!base) {
    return readFileSync(`${root}${file}`, 'utf8')
  }
  const revision = typeof base === 'string' ? base : 'f28d553c'
  const ref = `${revision}:${root}${file}`
  let contents = frozenSources.get(ref)
  if (contents === undefined) {
    contents = execFileSync('git', ['show', ref], { encoding: 'utf8' })
    frozenSources.set(ref, contents)
  }
  return contents
}
const transformedSources = new Map()
const load = (code, resolve) => {
  let transformed = transformedSources.get(code)
  if (transformed === undefined) {
    transformed = transformSync(code, {
      loader: 'ts',
      format: 'cjs',
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }).code
    transformedSources.set(code, transformed)
  }
  const module = { exports: {} }
  new Function('module', 'exports', 'require', transformed)(module, module.exports, resolve)
  return module.exports
}
const unavailable = () => assert.fail('Unexpected dependency acquisition')
const context = { sender: {} }
const cases = [
  'empty',
  'extension',
  'browser',
  'browser-throw',
  'unsupported',
  'missing-profile',
  'firefox-enumeration-throw',
  'denied',
  'file',
  'oversize',
  'sqlite',
  'sqlite-highbit',
  'sqlite-short',
  'binary',
  'invalid-text',
  'open-throw',
  'open-reject',
  'stat-throw',
  'stat-reject',
  'read-throw',
  'read-reject',
  'close-throw',
  'close-reject',
  'text-throw',
  'text-reject',
  'thenable',
  'deferred',
  'reentry'
]
const observe = async (invoke, trace) => {
  let result
  let settled = false
  let returned
  try {
    returned = invoke()
    trace.push(['returned'])
    Promise.resolve(returned).then(
      (value) => {
        result = { value }
        trace.push(['settled', value])
        settled = true
      },
      (thrown) => {
        result = { thrown }
        trace.push(['rejected', thrown])
        settled = true
      }
    )
  } catch (thrown) {
    trace.push(['threw', thrown])
    return { thrown }
  }
  for (let turn = 0; !settled && turn < 100; turn++) {
    trace.push(['turn', turn])
    await Promise.resolve()
  }
  assert.equal(settled, true)
  return result
}
const setup = (
  base,
  mode,
  platform,
  trace,
  original,
  extensionResult,
  extensionValue = null,
  configure = () => {}
) => {
  let current
  const outcome = (stage, value) => {
    if (mode === `${stage}-throw`) {
      throw original
    }
    if (mode === `${stage}-reject`) {
      return Promise.reject(original)
    }
    if (mode === 'thenable') {
      return Object.defineProperty({}, 'then', {
        value(resolve) {
          trace.push(['then', stage])
          resolve(value)
        }
      })
    }
    if (mode === 'deferred') {
      return new Promise((resolve) =>
        queueMicrotask(() => {
          trace.push(['deferred', stage])
          resolve(value)
        })
      )
    }
    return Promise.resolve(value)
  }
  const sample = mode.startsWith('sqlite')
    ? Buffer.from(mode === 'sqlite-short' ? 'SQLite format 3' : 'SQLite format 3\0')
    : mode === 'binary'
      ? Buffer.from([65, 0, 66])
      : Buffer.from('# Netscape HTTP')
  if (mode === 'sqlite-highbit') {
    sample[0] = 0xd3
    sample[15] = 65
  }
  const handle = {
    stat() {
      assert.equal(this, handle)
      trace.push(['stat'])
      return outcome('stat', {
        size: mode === 'oversize' ? CookieSetup.getMaxCookiesFileBytes() + 1 : sample.length
      })
    },
    read(buffer, offset, length, position) {
      assert.equal(this, handle)
      trace.push(['read', buffer, offset, length, position])
      sample.copy(buffer, offset, 0, length)
      return outcome('read', { bytesRead: Math.min(length, sample.length) })
    },
    close() {
      assert.equal(this, handle)
      trace.push(['close'])
      return outcome('close')
    }
  }
  const fs = {
    statSync(target) {
      trace.push(['statSync', target])
      if (mode === 'missing-profile') {
        throw original
      }
      return {
        isDirectory() {
          trace.push(['isDirectory', target])
          return !target.includes('missing')
        }
      }
    },
    readdirSync(target, options) {
      trace.push(['readdirSync', target, options])
      if (mode === 'firefox-enumeration-throw') {
        throw original
      }
      return ['b.default', 'a.default-release'].map((name) => ({
        name,
        isDirectory() {
          trace.push(['directory', name])
          return true
        }
      }))
    },
    existsSync(target) {
      trace.push(['exists', target])
      return true
    },
    openSync(target, flag) {
      trace.push(['openSync', target, flag])
      if (mode === 'denied') {
        throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
      }
      return 41
    },
    closeSync(fd) {
      trace.push(['closeSync', fd])
    },
    promises: {
      open(target, flag) {
        trace.push(['open', target, flag])
        return outcome('open', handle)
      },
      readFile(target, encoding) {
        trace.push(['text', target, encoding])
        return outcome(
          'text',
          mode === 'invalid-text' ? 'invalid' : '# Netscape HTTP Cookie File\n'
        )
      }
    }
  }
  const os = {
    platform() {
      trace.push(['platform'])
      if (mode === 'browser-throw') {
        throw original
      }
      return platform
    },
    homedir() {
      trace.push(['home'])
      return '/fixture/home'
    }
  }
  const path = {
    ...paths,
    join(...parts) {
      trace.push(['join', ...parts])
      return paths.join(...parts)
    },
    isAbsolute(target) {
      trace.push(['absolute', target])
      return paths.isAbsolute(target)
    }
  }
  const extensionReply = () => {
    if (mode === 'extension-throw') {
      throw original
    }
    if (mode === 'extension-reentry') {
      trace.push(['reenter', current.getBrowserProfilePath({}, 'none')])
    }
    return extensionResult
  }
  const extension = {
    getExtensionCookieConnection() {
      assert.equal(this, undefined)
      trace.push(['connection'])
      return extensionReply()
    },
    setExtensionCookieSourceOrder(ids) {
      assert.equal(this, undefined)
      trace.push(['order', ids])
      if (mode === 'browser-throw') {
        throw original
      }
      return extensionReply()
    },
    removeExtensionCookieSource(id) {
      assert.equal(this, undefined)
      trace.push(['remove', id])
      return extensionReply()
    },
    extensionCookieHealth() {
      assert.equal(this, undefined)
      trace.push(['extension'])
      if (mode === 'reentry') {
        trace.push(['reenter', current.getBrowserProfilePath({}, 'none')])
      }
      return mode === 'extension' ? extensionResult : extensionValue
    }
  }
  const handlers = new Map()
  const decorator = load(
    readFileSync('node_modules/electron-ipc-decorator/dist/index.js', 'utf8'),
    (id) => {
      assert.equal(id, 'electron')
      return {
        ipcMain: {
          handle(channel, handler) {
            handlers.set(channel, handler)
          }
        }
      }
    }
  )
  const inspection = {
    inspectNetscapeCookies: (text, target) => {
      trace.push(['inspectText', text, target])
      return extensionResult
    }
  }
  configure({ fs, os, path, extension, inspection })
  let supplierFiles
  let supplierOptions
  const resolveDependency = (id) => {
    if (id === 'node:fs') {
      return fs
    }
    if (id === 'node:os') {
      return os
    }
    if (id === 'node:path') {
      return path
    }
    if (id === '@vidbee/downloader-core/browser-cookies-setting') {
      return CookieSetting
    }
    if (id === '@vidbee/downloader-core/cookie-browser-paths') {
      return CookiePaths
    }
    if (id === '@vidbee/downloader-core/cookie-setup') {
      return CookieSetup
    }
    if (id === '@vidbee/downloader-core-legacy/cookie-setup') {
      return {
        inspectNetscapeCookies: inspection.inspectNetscapeCookies
      }
    }
    if (id === 'electron-ipc-decorator') {
      return decorator
    }
    if (id.endsWith('path-helpers')) {
      return load(source('utils/path-helpers.ts', true), (dependency) => {
        if (dependency === 'node:os') {
          return os
        }
        if (dependency === 'node:path') {
          return path
        }
        if (dependency.endsWith('HomePath.service')) {
          return load(source('utils/HomePath.service.ts', true), nativeRequire)
        }
        return nativeRequire(dependency)
      })
    }
    if (id.endsWith('extension-cookies')) {
      return extension
    }
    if (id.endsWith('browser-cookie-access')) {
      return load(source('lib/browser-cookie-access.ts', true), resolveDependency)
    }
    if (id.endsWith('BrowserCookieFiles.driver')) {
      return Policy
    }
    if (id.endsWith('BrowserCookies.layer')) {
      return {
        browserCookiesOwnersLayer: (options) => {
          supplierOptions = options
          supplierFiles = options.files
          return options
        }
      }
    }
    if (id.endsWith('LegacyRejection.driver')) {
      return LegacyRejection
    }
    if (id.endsWith('MediaFiles.driver')) {
      return MediaFiles
    }
    if (id.endsWith('Downloads.model')) {
      return { ExtensionConnection }
    }
    if (id === 'effect/Effect') {
      return Effect
    }
    if (id === 'effect/Schema') {
      return S
    }
    if (id.endsWith('MediaActivationRegistry')) {
      return installation
    }
    throw new Error(`Unexpected dependency ${id}`)
  }
  const installation = load(source('lib/legacy/MediaActivationRegistry.ts'), unavailable)
  let witnesses = 0
  const entryModule = load(source('ipc/legacy/BrowserCookiesActivation.entry.ts'), (id) => {
    if (id.endsWith('HomePath.service')) {
      return { resolvePathWithHome }
    }
    return resolveDependency(id)
  })
  load(source('ipc/legacy/BrowserCookiesSupplier.entry.ts'), resolveDependency)
  const entry = entryModule.makeBrowserCookiesEntry({
    files: supplierFiles,
    extension: {
      connection: extension.getExtensionCookieConnection,
      order: extension.setExtensionCookieSourceOrder,
      remove: extension.removeExtensionCookieSource,
      health: extension.extensionCookieHealth
    },
    asyncFiles: fs.promises
  })
  if (!base) {
    installation.installMediaBindings(
      () => ({
        files: new Proxy({}, { get: () => unavailable }),
        player: new Proxy({}, { get: () => unavailable }),
        thumbnail: new Proxy({}, { get: () => unavailable }),
        cookies: new Proxy(entry, {
          get(target, name) {
            const value = Reflect.get(target, name)
            return typeof value === 'function'
              ? (...args) => {
                  witnesses++
                  return value.apply(target, args)
                }
              : value
          }
        })
      }),
      unavailable
    )
  }
  const { BrowserCookiesService } = load(
    source('ipc/services/browser-cookies-service.ts', base),
    resolveDependency
  )
  current = new BrowserCookiesService()
  // Export is exercised independently as well as via actual decorated public methods.
  assert.equal(typeof makeBrowserCookiesEntry, 'function')
  return {
    service: current,
    handlers,
    entry,
    files: supplierFiles,
    supplierOptions,
    witnesses: () => witnesses
  }
}
for (const surface of ['decorated', 'direct', 'entry']) {
  for (const platform of ['linux', 'darwin', 'win32']) {
    for (const mode of cases) {
      it(`Cookies activated health ${surface} ${platform} ${mode} keeps raw values, file frames and provider trace`, async () => {
        const original = Object.create(null)
        const extensionResult = Object.create(null)
        extensionResult.status = 'ok'
        const input = {
          browser: [
            'browser',
            'browser-throw',
            'unsupported',
            'missing-profile',
            'firefox-enumeration-throw',
            'denied',
            'reentry'
          ].includes(mode)
            ? mode === 'unsupported'
              ? 'safari'
              : mode === 'firefox-enumeration-throw'
                ? 'firefox'
                : 'chrome'
            : 'none',
          profile: mode === 'firefox-enumeration-throw' ? '' : '/fixture/profile',
          cookiesPath: [
            'empty',
            'extension',
            'browser',
            'browser-throw',
            'unsupported',
            'missing-profile',
            'firefox-enumeration-throw',
            'denied',
            'reentry'
          ].includes(mode)
            ? ''
            : ' ~/cookies.txt '
        }
        const run = async (base) => {
          const trace = []
          const env = setup(base, mode, platform, trace, original, extensionResult)
          trace.length = 0
          const result = await observe(
            () =>
              surface === 'decorated'
                ? env.handlers.get('browserCookies.inspectCookieHealth')(context, input)
                : (!base && surface === 'entry' ? env.entry : env.service).inspectCookieHealth(
                    context,
                    input
                  ),
            trace
          )
          if (!base && surface !== 'entry') {
            assert.ok(env.witnesses() >= 1, 'real decorator guard selects Cookies entry')
          }
          if (mode === 'extension' || mode === 'file' || mode === 'deferred') {
            assert.equal(result.value, extensionResult)
          }
          return { result, trace }
        }
        const expected = await run(true)
        const actual = await run(false)
        assert.deepEqual(actual, expected)
        if ('thrown' in expected.result) {
          assert.equal(actual.result.thrown, original)
        } else {
          assert.deepEqual(
            Reflect.ownKeys(actual.result.value),
            Reflect.ownKeys(expected.result.value)
          )
          assert.equal(
            Object.getPrototypeOf(actual.result.value),
            Object.getPrototypeOf(expected.result.value)
          )
          assert.equal(actual.trace.at(-1)[1], actual.result.value)
        }
      })
    }
  }
}
for (const method of [
  'listInstalledBrowsers',
  'getBrowserProfilePath',
  'validateBrowserProfilePath',
  'getExtensionConnection',
  'setExtensionSourceOrder',
  'removeExtensionSource'
]) {
  it(`Cookies decorated ${method} preserves metadata, aliases, arguments and supplier reads`, async () => {
    const original = Object.create(null)
    const extensionResult = Object.create(null)
    const args =
      method === 'validateBrowserProfilePath'
        ? ['chrome', 'missing\\profile']
        : method === 'setExtensionSourceOrder'
          ? [['a', 'b']]
          : ['firefox']
    const run = async (base) => {
      const trace = []
      const env = setup(base, 'empty', 'linux', trace, original, extensionResult)
      const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(env.service), method)
      trace.length = 0
      const result = await observe(
        () => env.handlers.get(`browserCookies.${method}`)(context, ...args),
        trace
      )
      if (!base) {
        assert.equal(env.witnesses(), 1)
      }
      if (method.includes('Extension')) {
        assert.equal(result.value, extensionResult)
      }
      return {
        result,
        trace,
        metadata: [
          descriptor.value.name,
          descriptor.value.length,
          descriptor.enumerable,
          descriptor.configurable,
          descriptor.writable
        ]
      }
    }
    assert.deepEqual(await run(false), await run(true))
  })
}

for (const extensionValue of [undefined, null, false, 0, '', Number.NaN]) {
  it(`Cookies native and retained health preserve false extension observation ${String(extensionValue)}`, async () => {
    const input = { browser: 'none', profile: '', cookiesPath: '' }
    const trace = []
    const env = setup(true, 'empty', 'linux', trace, Object.create(null), {}, extensionValue)
    const expected = await env.service.inspectCookieHealth({}, input)
    const actual = await Effect.runPromise(
      Effect.flatMap(BrowserCookies, (service) => service.inspectCookieHealth(input)).pipe(
        Effect.provide(
          browserCookiesOwnersLayer({
            files: env.files,
            connection: {
              connection: Effect.die('connection is not needed'),
              setOrder: unavailable,
              remove: unavailable,
              health: Effect.succeed(extensionValue)
            }
          })
        )
      )
    )
    assert.deepEqual(actual, expected)
    assert.deepEqual(Reflect.ownKeys(actual), Reflect.ownKeys(expected))
    assert.equal(Object.getPrototypeOf(actual), Object.getPrototypeOf(expected))
  })
}

// The public Files and Cookies validators share the same ASCII SQLite test,
// although their result codecs and asynchronous resource ledgers differ.
for (const kind of ['sqlite', 'sqlite-highbit', 'sqlite-short', 'binary', 'text']) {
  it(`shared cookie sample preserves git-base Files validation for ${kind}`, async () => {
    const sample = kind.startsWith('sqlite')
      ? Buffer.from(kind === 'sqlite-short' ? 'SQLite format 3' : 'SQLite format 3!')
      : kind === 'binary'
        ? Buffer.from([65, 0])
        : Buffer.from('# HTTP Cookie File')
    if (kind === 'sqlite-highbit') {
      sample[0] = 0xd3
    }
    const electron = { ipcMain: { handle() {} } }
    const decorator = load(
      readFileSync('node_modules/electron-ipc-decorator/dist/index.js', 'utf8'),
      () => electron
    )
    const resolveDependency = (id) => {
      if (id === 'node:child_process') {
        return { execFile: unavailable, execSync: unavailable }
      }
      if (id === 'node:fs/promises') {
        return {
          open: () =>
            Promise.resolve({
              read(buffer) {
                sample.copy(buffer)
                return Promise.resolve({ bytesRead: sample.length })
              },
              close: () => Promise.resolve()
            })
        }
      }
      if (id === 'node:os') {
        return {}
      }
      if (id === 'node:path') {
        return paths
      }
      if (id === 'node:url') {
        return {}
      }
      if (id === 'node:util') {
        return { promisify: () => unavailable }
      }
      if (id === '@vidbee/ui/lib/url-kind') {
        return {}
      }
      if (id === 'electron') {
        return electron
      }
      if (id === 'electron-ipc-decorator') {
        return decorator
      }
      if (id.endsWith('Files.entry')) {
        return load(source('ipc/legacy/Files.entry.ts', true), resolveDependency)
      }
      if (id.endsWith('registrar.js')) {
        return load(source('legacy/registrar.ts', true), resolveDependency)
      }
      if (
        [
          'LocalMediaDialog.model',
          'markdown-export',
          'markdown-pdf',
          'share-capture-window',
          'share-image-split',
          'portable',
          'logger'
        ].some((name) => id.endsWith(name))
      ) {
        return {}
      }
      throw new Error(`Unexpected Files dependency ${id}`)
    }
    const { FileSystemService } = load(
      source('ipc/services/file-system-service.ts', true),
      resolveDependency
    )
    const expected = await new FileSystemService().validateCookiesFile({}, '/fixture/cookies.txt')
    const hosts = new Proxy(
      {
        openCookieFile: undefined,
        readSample: () => Promise.resolve(sample),
        logError: unavailable
      },
      {
        get(target, name) {
          return Reflect.has(target, name) ? Reflect.get(target, name) : unavailable
        }
      }
    )
    const native = await Effect.runPromise(
      Effect.flatMap(Files, (service) => service.validateCookiesFile('/fixture/cookies.txt')).pipe(
        Effect.provide(filesLayer(hosts))
      )
    )
    assert.equal(native.valid, expected.valid)
    assert.deepEqual(native, expected)
    assert.deepEqual(Reflect.ownKeys(native), Reflect.ownKeys(expected))
    assert.equal(Object.getPrototypeOf(native), Object.getPrototypeOf(expected))
    assert.equal(
      Policy.invalidCookieSample(sample),
      expected.reason === 'sqlite' || expected.reason === 'binary'
    )
  })
}

it('executed decorated Cookies paths add no spans relative to git integration base, with a positive control', async () => {
  const originalSpan = Tracer.nativeTracer.span
  const collect = async (base) => {
    const spans = []
    Tracer.nativeTracer.span = function (options) {
      spans.push(options.name)
      return originalSpan.call(this, options)
    }
    for (const mode of [
      'empty',
      'extension',
      'browser',
      'file',
      'open-reject',
      'close-throw',
      'reentry'
    ]) {
      const env = setup(base, mode, 'linux', [], Object.create(null), { status: 'ok' })
      for (const [method, args] of [
        ['listInstalledBrowsers', []],
        ['getBrowserProfilePath', ['firefox']],
        ['validateBrowserProfilePath', ['chrome', 'missing/profile']],
        ['getExtensionConnection', []],
        ['setExtensionSourceOrder', [['one', 'two']]],
        ['removeExtensionSource', ['one']],
        [
          'inspectCookieHealth',
          [
            {
              browser: 'chrome',
              profile: '',
              cookiesPath: mode === 'file' || mode.includes('-') ? '/fixture/cookies.txt' : ''
            }
          ]
        ]
      ]) {
        await env.handlers.get(`browserCookies.${method}`)(context, ...args)
      }
      if (!base) {
        assert.ok(env.witnesses() >= 7)
      }
    }
    return spans
  }
  try {
    const before = await collect('69cee14b')
    const after = await collect(false)
    for (const name of after) {
      assert.ok(before.includes(name), name)
    }
    const control = []
    Tracer.nativeTracer.span = function (options) {
      control.push(options.name)
      return originalSpan.call(this, options)
    }
    await Effect.runPromise(Effect.void.pipe(Effect.withSpan('I3b.cookies.control')))
    assert.deepEqual(control, ['I3b.cookies.control'])
  } finally {
    Tracer.nativeTracer.span = originalSpan
  }
})

for (const method of [
  'getExtensionConnection',
  'setExtensionSourceOrder',
  'removeExtensionSource'
]) {
  for (const surface of ['decorated', 'direct', 'entry']) {
    for (const mode of ['extension-throw', 'extension-reentry', 'thenable', 'deferred']) {
      it(`Cookies ${method} ${surface} preserves ${mode} raw forwarding and settlement`, async () => {
        const original = Object.create(null)
        const value = Object.create(null)
        const ids = ['one', 'two']
        const args = method === 'setExtensionSourceOrder' ? [ids] : ['one']
        const run = async (base) => {
          const trace = []
          const response =
            mode === 'thenable'
              ? Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['then'])
                    resolve(value)
                  }
                })
              : mode === 'deferred'
                ? new Promise((resolve) =>
                    queueMicrotask(() => {
                      trace.push(['deferred'])
                      resolve(value)
                    })
                  )
                : value
          const env = setup(base, mode, 'linux', trace, original, response)
          trace.length = 0
          const result = await observe(() => {
            const returned =
              surface === 'decorated'
                ? env.handlers.get(`browserCookies.${method}`)(context, ...args)
                : (!base && surface === 'entry' ? env.entry : env.service)[method]({}, ...args)
            if (surface !== 'decorated') {
              assert.equal(returned, response)
            }
            return returned
          }, trace)
          if ('thrown' in result) {
            assert.equal(result.thrown, original)
          } else {
            assert.equal(result.value, value)
          }
          if (method === 'setExtensionSourceOrder') {
            assert.equal(trace.find((row) => row[0] === 'order')[1], ids)
          }
          return { result, trace }
        }
        assert.deepEqual(await run(false), await run(true))
      })
    }
  }
}

const nativeCookieResult = async (env, method, args) => {
  const exit = await Effect.runPromiseExit(
    Effect.flatMap(BrowserCookies, (service) =>
      Effect.isEffect(service[method]) ? service[method] : service[method](...args)
    ).pipe(Effect.provide(browserCookiesOwnersLayer(env.supplierOptions)))
  )
  return Exit.isSuccess(exit)
    ? { value: exit.value }
    : {
        thrown: S.is(LegacyOwnerRejection)(Cause.squash(exit.cause))
          ? Cause.squash(exit.cause).original
          : MediaFiles.unwrapLegacy(Cause.squash(exit.cause))
      }
}

for (const platform of ['linux', 'darwin', 'win32']) {
  for (const method of [
    'listInstalledBrowsers',
    'getBrowserProfilePath',
    'validateBrowserProfilePath'
  ]) {
    it(`Cookies native supplier retains raw discovery failures and weak directory observations ${platform}/${method}`, async () => {
      const originals = [undefined, null, false, 0, '', new Error('host'), Object.create(null)]
      const args =
        method === 'validateBrowserProfilePath' ? ['firefox', '/fixture/profile'] : ['firefox']
      for (const stage of [
        'platform',
        'homedir',
        'join',
        'readdirSync',
        'statSync',
        'isDirectory',
        'existsSync'
      ]) {
        for (const original of originals) {
          const run = async (native) => {
            const trace = []
            const configure = ({ fs, os, path }) => {
              const target = stage in os ? os : stage in path ? path : fs
              if (stage === 'isDirectory') {
                fs.statSync = (name) => {
                  trace.push(['statSync', name])
                  return {
                    isDirectory() {
                      trace.push(['isDirectory'])
                      throw original
                    }
                  }
                }
              } else {
                target[stage] = (...values) => {
                  trace.push(['failure', stage, ...values])
                  throw original
                }
              }
            }
            const env = setup(true, 'empty', platform, trace, original, {}, null, configure)
            trace.length = 0
            let result
            if (native) {
              result = await nativeCookieResult(env, method, args)
            } else {
              try {
                result = { value: await env.service[method]({}, ...args) }
              } catch (thrown) {
                result = { thrown }
              }
            }
            if ('thrown' in result) {
              assert.equal(result.thrown, original)
            }
            return { trace, result }
          }
          assert.deepEqual(
            await run(true),
            await run(false),
            `${method}/${stage}/${typeof original}`
          )
        }
      }
      for (const directory of [undefined, null, false, 0, '', Number.NaN, true, 'directory', 1]) {
        const run = async (native) => {
          const trace = []
          const env = setup(true, 'empty', platform, trace, {}, {}, null, ({ fs }) => {
            fs.statSync = (name) => {
              trace.push(['statSync', name])
              return {
                isDirectory() {
                  trace.push(['isDirectory'])
                  return directory
                }
              }
            }
            fs.existsSync = (name) => {
              trace.push(['existsSync', name])
              return directory
            }
          })
          trace.length = 0
          const result = native
            ? await nativeCookieResult(env, method, args)
            : { value: env.service[method]({}, ...args) }
          return { trace, result }
        }
        assert.deepEqual(await run(true), await run(false))
      }
    })
  }
}

it('Cookies native supplier preserves health input getters, short circuits and original throws', async () => {
  const original = Object.create(null)
  for (const stage of [
    'none',
    'cookiesPath',
    'browser',
    'profile',
    'platform',
    'homedir',
    'join',
    'extension'
  ]) {
    for (const extensionHealth of [
      null,
      false,
      0,
      '',
      { source: 'extension', status: 'ok', sites: [] }
    ]) {
      const run = async (native) => {
        const trace = []
        const env = setup(
          true,
          'empty',
          'linux',
          trace,
          original,
          {},
          null,
          ({ os, path, extension }) => {
            for (const [owner, key] of [
              [os, 'platform'],
              [os, 'homedir'],
              [path, 'join']
            ]) {
              if (stage === key) {
                owner[key] = (...args) => {
                  trace.push(['failure', key, ...args])
                  throw original
                }
              }
            }
            extension.extensionCookieHealth = () => {
              trace.push(['extension'])
              if (stage === 'extension') {
                throw original
              }
              return extensionHealth
            }
          }
        )
        const input = Object.create(null)
        for (const key of ['cookiesPath', 'browser', 'profile']) {
          Object.defineProperty(input, key, {
            get() {
              trace.push(['input', key])
              if (stage === key) {
                throw original
              }
              return key === 'cookiesPath' ? '' : key === 'browser' ? 'chrome' : '/fixture/profile'
            }
          })
        }
        trace.length = 0
        let result
        if (native) {
          result = await nativeCookieResult(env, 'inspectCookieHealth', [input])
        } else {
          try {
            result = { value: await env.service.inspectCookieHealth({}, input) }
          } catch (thrown) {
            result = { thrown }
          }
        }
        if ('thrown' in result) {
          assert.equal(result.thrown, original)
        }
        if (extensionHealth && 'value' in result) {
          assert.equal(result.value, extensionHealth)
        }
        return { trace, result }
      }
      assert.deepEqual(await run(true), await run(false), `${stage}/${String(extensionHealth)}`)
    }
  }
})

it('Cookies native supplier borrows extension results and input arrays without cloning or rebinding', async () => {
  const connection = Object.assign(Object.create({ inherited: 'extension-owner' }), {
    connected: true,
    sites: [],
    sources: [],
    activeSourceId: 'source'
  })
  const original = Object.create(null)
  for (const method of [
    'getExtensionConnection',
    'setExtensionSourceOrder',
    'removeExtensionSource'
  ]) {
    for (const fail of [false, true]) {
      const ids = ['source', 'second']
      const args =
        method === 'setExtensionSourceOrder'
          ? [ids]
          : method === 'removeExtensionSource'
            ? ['source']
            : []
      const run = async (native) => {
        const trace = []
        const env = setup(
          true,
          'empty',
          'linux',
          trace,
          original,
          connection,
          null,
          ({ extension }) => {
            const key =
              method === 'getExtensionConnection'
                ? 'getExtensionCookieConnection'
                : method === 'setExtensionSourceOrder'
                  ? 'setExtensionCookieSourceOrder'
                  : 'removeExtensionCookieSource'
            extension[key] = function (...values) {
              assert.equal(this, undefined)
              trace.push([key, ...values])
              if (method === 'setExtensionSourceOrder') {
                assert.equal(values[0], ids)
              }
              if (fail) {
                throw original
              }
              return connection
            }
          }
        )
        trace.length = 0
        let result
        if (native) {
          result = await nativeCookieResult(env, method, args)
        } else {
          try {
            result = { value: env.service[method]({}, ...args) }
          } catch (thrown) {
            result = { thrown }
          }
        }
        if (fail) {
          assert.equal(result.thrown, original)
        } else {
          assert.equal(result.value, connection)
          assert.equal(result.value.sources, connection.sources)
          assert.equal(result.value.sites, connection.sites)
          assert.equal(Object.getPrototypeOf(result.value), Object.getPrototypeOf(connection))
        }
        return { trace, result }
      }
      assert.deepEqual(await run(true), await run(false))
    }
  }
})

for (const mode of [
  'text',
  'sqlite',
  'nul',
  'oversize',
  'changing-size',
  'size-throw',
  'open-throw',
  'stat-throw',
  'read-throw',
  'close-throw',
  'text-throw',
  'short-read',
  'invalid-text'
]) {
  it(`Cookies native file resource observations match git base ${mode}`, async () => {
    const original = Object.create(null)
    const now = 1_700_000_000_000
    const text =
      '# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tFALSE\t2000000000\tsession\tvalue\n'
    const sample = Buffer.from(
      mode === 'sqlite'
        ? 'SQLite format 3\0'
        : mode === 'nul'
          ? 'a\0b'
          : '# Netscape HTTP Cookie File'
    )
    const run = async (native) => {
      const trace = []
      let sizeReads = 0
      const env = setup(true, 'empty', 'linux', trace, original, {}, null, ({ fs, inspection }) => {
        const invoke = (stage, args, body) => {
          trace.push([stage, ...args])
          if (mode === `${stage}-throw`) {
            throw original
          }
          return body()
        }
        const stat = Object.defineProperty({}, 'size', {
          get() {
            trace.push(['size', ++sizeReads])
            if (mode === 'size-throw') {
              throw original
            }
            if (mode === 'oversize') {
              return CookieSetup.getMaxCookiesFileBytes() + 1
            }
            return mode === 'changing-size' && sizeReads === 2 ? 1 : sample.length
          }
        })
        const open = (...args) => invoke('open', args, () => 41)
        const getStat = (...args) => invoke('stat', args, () => stat)
        const read = (fd, buffer, offset, length, position) =>
          invoke('read', [fd, buffer, offset, length, position], () => {
            const count = mode === 'short-read' ? 1 : Math.min(sample.length, length)
            sample.copy(buffer, offset, 0, count)
            return count
          })
        const close = (...args) => invoke('close', args, () => undefined)
        const readText = (...args) =>
          invoke('text', args, () => (mode === 'invalid-text' ? 'invalid' : text))
        fs.openSync = open
        fs.fstatSync = getStat
        fs.readSync = read
        fs.closeSync = close
        fs.readFileSync = readText
        fs.promises.open = async (...args) => {
          const fd = open(...args)
          return {
            async stat() {
              return getStat(fd)
            },
            async read(...parts) {
              return { bytesRead: read(fd, ...parts) }
            },
            async close() {
              return close(fd)
            }
          }
        }
        fs.promises.readFile = async (...args) => readText(...args)
        inspection.inspectNetscapeCookies = (value, target) =>
          CookieSetup.inspectNetscapeCookies(value, now, target)
      })
      env.files.now = () => now
      trace.length = 0
      let result
      if (native) {
        result = await nativeCookieResult(env, 'inspectCookieHealth', [
          { cookiesPath: '/fixture/cookies.txt' }
        ])
      } else {
        try {
          result = {
            value: await env.service.inspectCookieHealth(
              {},
              { cookiesPath: '/fixture/cookies.txt' }
            )
          }
        } catch (thrown) {
          result = { thrown }
        }
      }
      return { trace, result }
    }
    assert.deepEqual(await run(true), await run(false))
  })
}

for (const platform of ['linux', 'darwin', 'win32']) {
  it(`Cookies native browser probes preserve close failures and permission-code getters ${platform}`, async () => {
    const original = Object.create(null)
    for (const stage of ['open', 'close']) {
      for (const kind of [
        'missing',
        'denied',
        'permission',
        'coercion',
        'getter-throw',
        'coercion-throw',
        'has-throw'
      ]) {
        const run = async (native) => {
          const trace = []
          let calls = 0
          const failure =
            kind === 'missing'
              ? undefined
              : new Proxy(Object.create(null), {
                  has(_target, key) {
                    trace.push(['has', key])
                    if (kind === 'has-throw') {
                      throw original
                    }
                    return key === 'code'
                  },
                  get(_target, key) {
                    trace.push(['get', key])
                    if (kind === 'getter-throw') {
                      throw original
                    }
                    if (kind === 'denied') {
                      return 'EACCES'
                    }
                    if (kind === 'permission') {
                      return 'EPERM'
                    }
                    return {
                      [Symbol.toPrimitive](hint) {
                        trace.push(['primitive', hint])
                        if (kind === 'coercion-throw') {
                          throw original
                        }
                        return 'EACCES'
                      }
                    }
                  }
                })
          const env = setup(true, 'empty', platform, trace, original, {}, null, ({ fs }) => {
            fs.openSync = (...args) => {
              trace.push(['open', ...args])
              if (stage === 'open' && ++calls === 1) {
                throw failure
              }
              return 41
            }
            fs.closeSync = (...args) => {
              trace.push(['close', ...args])
              if (stage === 'close' && ++calls === 1) {
                throw failure
              }
            }
          })
          trace.length = 0
          const input = { browser: 'chrome', profile: '/fixture/profile' }
          let result
          if (native) {
            result = await nativeCookieResult(env, 'inspectCookieHealth', [input])
          } else {
            try {
              result = { value: await env.service.inspectCookieHealth({}, input) }
            } catch (thrown) {
              result = { thrown }
            }
          }
          if ('thrown' in result) {
            assert.equal(result.thrown, original)
          }
          return { trace, result }
        }
        assert.deepEqual(await run(true), await run(false), `${stage}/${kind}`)
      }
    }
  })
}

it('Cookies native supplier preserves extension observation getters and untouched source-order arrays', async () => {
  const original = Object.create(null)
  for (const method of [
    'getExtensionConnection',
    'setExtensionSourceOrder',
    'removeExtensionSource'
  ]) {
    for (const observedKey of ['connected', 'sites', 'sources', 'activeSourceId', 'sourceIds']) {
      let activeTrace
      const fields = { connected: true, sites: [], sources: [], activeSourceId: 'source' }
      const connection = Object.create(null)
      for (const key of Object.keys(fields)) {
        Object.defineProperty(connection, key, {
          enumerable: true,
          get() {
            activeTrace.push(['result-get', key])
            if (observedKey === key) {
              throw original
            }
            return fields[key]
          }
        })
      }
      const ids = ['source']
      if (observedKey === 'sourceIds') {
        Object.defineProperty(ids, '0', {
          get() {
            activeTrace.push(['sourceIds-get'])
            return 'source'
          }
        })
      }
      const args =
        method === 'setExtensionSourceOrder'
          ? [ids]
          : method === 'removeExtensionSource'
            ? ['source']
            : []
      const results = []
      const traces = [[], []]
      for (const side of [0, 1]) {
        activeTrace = traces[side]
        const env = setup(
          true,
          'empty',
          'linux',
          activeTrace,
          original,
          connection,
          null,
          ({ extension }) => {
            const name =
              method === 'getExtensionConnection'
                ? 'getExtensionCookieConnection'
                : method === 'setExtensionSourceOrder'
                  ? 'setExtensionCookieSourceOrder'
                  : 'removeExtensionCookieSource'
            extension[name] = function (...values) {
              assert.equal(this, undefined)
              activeTrace.push([name, ...values])
              if (method === 'setExtensionSourceOrder') {
                assert.equal(values[0], ids)
              }
              return connection
            }
          }
        )
        activeTrace.length = 0
        const result =
          side === 0
            ? { value: env.service[method]({}, ...args) }
            : await nativeCookieResult(env, method, args)
        results.push(result)
      }
      assert.deepEqual(traces[1], traces[0], `${method}/${observedKey}`)
      assert.equal(results[0].value, connection)
      assert.equal(results[1].value, connection)
      assert.deepEqual(results[1], results[0])
    }
  }
})
