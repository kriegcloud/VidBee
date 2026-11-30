import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import * as paths from 'node:path'
import { it } from '@effect/vitest'
import * as CookiePaths from '@vidbee/downloader-core/cookie-browser-paths'
import * as CookieSetup from '@vidbee/downloader-core/cookie-setup'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import { transformSync } from 'esbuild'
import { makePlayerEntry } from '../src/main/ipc/legacy/PlayerActivation.entry.ts'
import { makeThumbnailEntry } from '../src/main/ipc/legacy/ThumbnailActivation.entry.ts'
import {
  browserProfilePath,
  listInstalledBrowsers,
  validateBrowserProfile
} from '../src/main/lib/BrowserCookieFiles.driver.ts'
import { LegacyOwnerRejection } from '../src/main/lib/LegacyOwnerRejection.model.ts'
import * as LegacyRejection from '../src/main/lib/LegacyRejection.driver.ts'
import { LocalPoster } from '../src/main/lib/LocalPoster.service.ts'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver.ts'
import { layer as playerLayer } from '../src/main/lib/Player.layer.ts'
import { Player } from '../src/main/lib/Player.service.ts'
import { layer as thumbnailLayer } from '../src/main/lib/Thumbnail.layer.ts'
import { Thumbnail } from '../src/main/lib/Thumbnail.service.ts'
import { ThumbnailCache } from '../src/main/lib/ThumbnailCache.service.ts'

const nativeRequire = createRequire(import.meta.url)
const root = 'apps/desktop/src/main/'
const source = (file, base) =>
  base
    ? execFileSync('git', ['show', `f28d553c:${root}${file}`], { encoding: 'utf8' })
    : readFileSync(`${root}${file}`, 'utf8')
const load = (code, resolve, output = console) => {
  const module = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    'console',
    transformSync(code, {
      loader: 'ts',
      format: 'cjs',
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }).code
  )(module, module.exports, resolve, output)
  return module.exports
}
const unavailable = () => {
  assert.fail('Unrelated media family acquired')
}
const complete = (entries = {}) => ({
  files: new Proxy({}, { get: () => unavailable }),
  cookies: new Proxy({}, { get: () => unavailable }),
  player: { attach: unavailable, detach: unavailable, syncIconMenu: unavailable },
  thumbnail: { getThumbnailPath: unavailable, getLocalPoster: unavailable },
  ...entries
})
const registry = () =>
  load(source('lib/legacy/MediaActivationRegistry.ts'), () => {
    throw new Error('Media registry acquired an application dependency')
  })

it('media installation publishes only complete records, retries after failure and keeps first entries', () => {
  for (const family of ['files', 'cookies', 'player', 'thumbnail']) {
    const owner = registry()
    for (const partial of [undefined, null, {}]) {
      assert.throws(
        () => owner.installMediaBindings(() => complete({ [family]: partial }), unavailable),
        /Incomplete/
      )
      assert.equal(owner.mediaActivation, undefined)
    }
    const proposal = complete()
    const names =
      family === 'files'
        ? [
            'frameHosts',
            'sanitizePath',
            'escapeForPlist',
            'copyFileToClipboard',
            'deleteFile',
            'fileExists',
            'getDefaultDownloadPath',
            'openExternal',
            'openFile',
            'openFileLocation',
            'openMacFilesAndFoldersSettings',
            'readClipboardFilePaths',
            'saveBinaryFile',
            'saveMarkdownPdf',
            'saveSplitShareImage',
            'saveTextFile',
            'selectDirectory',
            'selectFile',
            'selectMediaFiles',
            'shareFile',
            'showDownloadCompletedNotification',
            'validateCookiesFile'
          ]
        : family === 'cookies'
          ? [
              'extensionHealth',
              'browserHealth',
              'fileHealth',
              'listInstalledBrowsers',
              'getExtensionConnection',
              'setExtensionSourceOrder',
              'removeExtensionSource',
              'inspectCookieHealth',
              'getBrowserProfilePath',
              'validateBrowserProfilePath'
            ]
          : Object.keys(proposal[family])
    for (const name of names) {
      const partial = new Proxy(proposal[family], {
        get: (target, key, receiver) =>
          key === name ? undefined : Reflect.get(target, key, receiver)
      })
      assert.throws(
        () => owner.installMediaBindings(() => complete({ [family]: partial }), unavailable),
        /Incomplete/
      )
      assert.equal(owner.mediaActivation, undefined)
    }
    assert.throws(
      () =>
        owner.installMediaBindings(() => {
          owner.installMediaBindings(() => complete(), unavailable)
          return complete()
        }, unavailable),
      /already being prepared/
    )
    assert.equal(owner.mediaActivation, undefined)
    assert.equal(
      owner.installMediaBindings(() => proposal, unavailable),
      proposal
    )
    const warnings = []
    for (let i = 0; i < 2; i++) {
      assert.equal(
        owner.installMediaBindings(unavailable, (name) => {
          warnings.push(name)
          throw new Error('diagnostic failure')
        }),
        proposal
      )
    }
    assert.deepEqual(warnings, ['files', 'thumbnail', 'player', 'cookies'])
    assert.equal(owner.mediaActivation, proposal)
  }
})

it('media registry eviction creates a distinct identity and cannot represent retained installed bindings', () => {
  const retained = registry()
  const duplicate = registry()
  const first = complete()
  const installedIdentity = retained.mediaRegistryIdentity
  const install = () =>
    retained.installMediaBindings(
      () => first,
      () => {}
    )
  assert.equal(install(), first)
  assert.equal(retained.mediaRegistryIdentity, installedIdentity)
  assert.notEqual(duplicate.mediaRegistryIdentity, installedIdentity)
  assert.equal(duplicate.mediaActivation, undefined)
  assert.equal(retained.mediaActivation, first)
  // Evicting the registry while keeping its installer is outside the reload
  // contract. An identity witness must reject that graph before treating a new
  // empty slot as evidence that the installed graph can be replaced.
  const retainedGraph = (candidate) => {
    assert.equal(candidate.mediaRegistryIdentity, installedIdentity)
    return candidate.mediaActivation
  }
  assert.equal(retainedGraph(retained), first)
  assert.throws(() => retainedGraph(duplicate), { code: 'ERR_ASSERTION' })
})

const environment = (family, base, hosts, trace) => {
  const handlers = new Map()
  const output = { error: (...args) => trace.push(['console.error', ...args]) }
  const electron = { ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) } }
  const decorator = load(
    readFileSync('node_modules/electron-ipc-decorator/dist/index.js', 'utf8'),
    (id) => {
      assert.equal(id, 'electron')
      return electron
    },
    output
  )
  const registration = load(
    source('legacy/registrar.ts', base),
    (id) => {
      assert.equal(id, 'electron')
      return electron
    },
    output
  )
  const owner = registry()
  const entry = family === 'Player' ? makePlayerEntry(hosts) : makeThumbnailEntry(hosts)
  let witnesses = 0
  if (!base) {
    owner.installMediaBindings(
      () =>
        complete({
          [family.toLowerCase()]: new Proxy(entry, {
            get: (target, key, receiver) => {
              witnesses++
              return Reflect.get(target, key, receiver)
            }
          })
        }),
      unavailable
    )
  }
  witnesses = 0
  const binder = load(
    source(`ipc/legacy/${family}.entry.ts`, base),
    (id) => {
      if (id.endsWith('registrar.js')) {
        return registration
      }
      if (id.endsWith('MediaActivationRegistry')) {
        return owner
      }
      if (id.endsWith('local-poster-args')) {
        return { posterSourceKey: unavailable }
      }
      throw new Error(`Unexpected binder dependency ${id}`)
    },
    output
  )
  const serviceModule = load(
    source(`ipc/services/${family.toLowerCase()}-service.ts`, base),
    (id) => {
      if (id === 'electron-ipc-decorator') {
        return decorator
      }
      if (id.endsWith(`${family}.entry`)) {
        return binder
      }
      if (id.endsWith('player-host')) {
        return { getPlayerHost: hosts.player }
      }
      if (id.endsWith('app-icon-menu')) {
        return { setAppIconMenuState: hosts.menu }
      }
      if (id.endsWith('local-poster')) {
        return { localPosterCache: hosts.poster }
      }
      if (id.endsWith('thumbnail-cache')) {
        return { thumbnailCache: hosts.thumbnail }
      }
      throw new Error(`Unexpected service dependency ${id}`)
    },
    output
  )
  const service = new serviceModule[`${family}Service`]()
  assert.equal(handlers.size, family === 'Player' ? 3 : 2)
  if (!base) {
    assert.equal(witnesses, 0, 'binder lookup stays deferred until invocation')
  }
  return { handlers, service, entry, witnesses: () => witnesses }
}

const observe = async (action, trace) => {
  let done = false
  let result
  let returned
  let synchronousThrow = false
  try {
    returned = action()
    trace.push(['return', returned instanceof Promise])
  } catch (error) {
    synchronousThrow = true
    result = { thrown: error }
    trace.push(['throw', error])
  }
  trace.push(['sync-end'])
  if (synchronousThrow) {
    return { result, returned }
  }
  Promise.resolve(returned).then(
    (value) => {
      result = { value }
      done = true
      trace.push(['fulfilled', value])
    },
    (error) => {
      result = { thrown: error }
      done = true
      trace.push(['rejected', error])
    }
  )
  let turn = 0
  while (!done) {
    trace.push(['turn', ++turn])
    await Promise.resolve()
  }
  trace.push(['settled'])
  return { result, returned }
}

for (const family of ['Player', 'Thumbnail']) {
  const methods =
    family === 'Player'
      ? ['attach', 'detach', 'syncIconMenu']
      : ['getThumbnailPath', 'getLocalPoster']
  for (const method of methods) {
    for (const mode of [
      'success',
      'throw',
      'reject',
      'thenable',
      'thenable-reject',
      'thenable-resolve-throw',
      'thenable-double-settle',
      'then-getter-throw',
      'deferred',
      'reentry'
    ]) {
      for (const registered of [false, true]) {
        it(`${family}.${method} preserves raw ${mode} ${registered ? 'registered' : 'entry'} observations through settlement`, async () => {
          const original = Object.create(null)
          const value =
            method === 'attach'
              ? { playablePath: '/media/clip' }
              : method === 'detach' || method === 'syncIconMenu'
                ? undefined
                : '/cache/image'
          const context = { event: { sender: {} }, sender: {} }
          const input =
            method === 'getThumbnailPath'
              ? 'https://example.test/thumbnail'
              : method === 'getLocalPoster'
                ? { filePath: '/media/clip' }
                : { filePath: '/media/clip', playing: true }
          let trace
          let env
          let raw
          let reentered = false
          const thenable = Object.defineProperty({}, 'then', {
            value(resolve) {
              trace.push(['then', this])
              resolve(value)
            }
          })
          const invokeHost = function (...args) {
            trace.push(['host', this, args])
            assert.equal(
              this,
              family === 'Player' ? player : method === 'getLocalPoster' ? poster : thumbnail
            )
            assert.equal(args.length, method === 'detach' ? 0 : 1)
            if (method !== 'detach') {
              assert.equal(args[0], input, 'raw input reference')
            }
            if (mode === 'throw') {
              throw original
            }
            if (mode === 'reentry' && !reentered) {
              reentered = true
              // Re-enter the retained service method without creating another owner.
              trace.push(['reentry', env.service.constructor.groupName])
              env.service[method](context, input)
            }
            if (mode === 'reject') {
              raw = Promise.reject(original)
            } else if (mode === 'thenable') {
              raw = thenable
            } else if (mode === 'then-getter-throw') {
              raw = Object.defineProperty({}, 'then', {
                get() {
                  trace.push(['then-getter'])
                  throw original
                }
              })
            } else if (mode === 'deferred') {
              raw = new Promise((resolve) => {
                queueMicrotask(() => {
                  trace.push(['deferred-release'])
                  resolve(value)
                })
              })
            } else {
              raw = Promise.resolve(value)
            }
            // Menu is synchronous, and ignores its host return just as base does.
            return raw
          }
          const player = { attach: invokeHost, detach: invokeHost }
          const thumbnail = { getThumbnailUrl: invokeHost }
          const poster = { getPosterUrl: invokeHost }
          const hosts = {
            player() {
              assert.equal(this, undefined)
              trace.push(['getPlayerHost'])
              return player
            },
            menu(state) {
              assert.equal(this, undefined)
              assert.equal(state, input)
              trace.push(['menu', state])
              if (mode === 'throw') {
                throw original
              }
            },
            thumbnail,
            poster
          }
          const run = async (base) => {
            trace = []
            reentered = false
            env = environment(family, base, hosts, trace)
            const baseMethod = Object.getOwnPropertyDescriptor(
              Object.getPrototypeOf(env.service),
              method
            )
            const candidateMethod = Object.getOwnPropertyDescriptor(
              Object.getPrototypeOf(env.entry),
              method
            )
            assert.equal(candidateMethod.value.name, baseMethod.value.name)
            assert.equal(candidateMethod.value.length, baseMethod.value.length)
            for (const key of ['enumerable', 'configurable', 'writable']) {
              assert.equal(candidateMethod[key], baseMethod[key])
            }
            const action = registered
              ? () => env.handlers.get(`${family.toLowerCase()}.${method}`)(context.event, input)
              : () =>
                  (base ? env.service : env.entry)[method].call({ foreign: true }, context, input)
            const observed = await observe(action, trace)
            if (
              !registered &&
              family === 'Player' &&
              method !== 'syncIconMenu' &&
              mode !== 'throw'
            ) {
              assert.equal(
                observed.returned,
                raw,
                'direct player entry returns the raw host Promise or thenable'
              )
            }
            if (!base && registered) {
              assert.equal(env.witnesses(), 1, 'actual binder selected the entry')
            }
            return { trace, result: observed.result }
          }
          const expected = await run(true)
          const actual = await run(false)
          assert.deepEqual(actual.result, expected.result)
          assert.equal(Object.getPrototypeOf(actual.result), Object.getPrototypeOf(expected.result))
          assert.deepEqual(actual.trace, expected.trace)
        })
      }
    }
  }
}

for (const value of [undefined, null, false, 0, Number.NaN, '']) {
  it(`thumbnail weak URL ${String(value)} does not acquire a cache`, async () => {
    const entry = makeThumbnailEntry({
      thumbnail: { getThumbnailUrl: unavailable },
      poster: { getPosterUrl: unavailable }
    })
    assert.equal(await entry.getThumbnailPath({}, value), null)
    assert.equal(await entry.getLocalPoster({}, value), null)
  })
}

// A provider read is observable even when it returns the same platform/home.
// Drive the real strict discovery policies against the retained class loaded
// from git, with a shared set of Node-like host observations.

for (const platform of ['linux', 'darwin', 'win32']) {
  for (const method of [
    'listInstalledBrowsers',
    'getBrowserProfilePath',
    'validateBrowserProfilePath'
  ]) {
    for (const browser of ['chrome', 'firefox', 'none', '', null]) {
      for (const profile of method === 'validateBrowserProfilePath'
        ? ['/fixture/profile', 'Profile 1', '', '~', 'missing\\profile']
        : ['']) {
        it(`Cookies.${method} preserves ${platform} ${String(browser)} ${profile} provider reads`, () => {
          let trace
          const os = {
            platform: () => {
              trace.push(['platform'])
              return platform
            },
            homedir: () => {
              trace.push(['home'])
              return '/fixture/home'
            }
          }
          const fs = {
            statSync(target) {
              trace.push(['stat', target])
              return {
                isDirectory: () => {
                  trace.push(['isDirectory', target])
                  return !(
                    target.includes('Network') ||
                    target.includes('missing') ||
                    target.includes('Profile 1')
                  )
                }
              }
            },
            existsSync(target) {
              trace.push(['exists', target])
              return false
            },
            readdirSync(target, options) {
              trace.push(['readdir', target, options])
              return ['z.default', 'a.default-release', 'other'].map((name) => ({
                name,
                isDirectory: () => {
                  trace.push(['entry-directory', name])
                  return true
                }
              }))
            }
          }
          const join = (...parts) => {
            trace.push(['join', ...parts])
            return paths.join(...parts)
          }
          const isAbsolute = (target) => {
            trace.push(['absolute', target])
            return paths.isAbsolute(target)
          }
          const pathHost = { ...paths, join, isAbsolute }
          const decorator = load(
            readFileSync('node_modules/electron-ipc-decorator/dist/index.js', 'utf8'),
            (id) => {
              assert.equal(id, 'electron')
              return { ipcMain: { handle() {} } }
            }
          )
          const legacy = load(source('ipc/services/browser-cookies-service.ts', true), (id) => {
            if (id === 'node:fs') {
              return fs
            }
            if (id === 'node:os') {
              return os
            }
            if (id === 'node:path') {
              return pathHost
            }
            if (id === '@vidbee/downloader-core/cookie-browser-paths') {
              return CookiePaths
            }
            if (id === '@vidbee/downloader-core/cookie-setup') {
              return CookieSetup
            }
            if (id === '@vidbee/downloader-core-legacy/cookie-setup') {
              return { inspectNetscapeCookies: unavailable }
            }
            if (id === 'electron-ipc-decorator') {
              return decorator
            }
            if (id.endsWith('browser-cookie-access')) {
              return { inspectBrowserCookieAccess: unavailable }
            }
            if (id.endsWith('extension-cookies')) {
              return {}
            }
            if (id.endsWith('path-helpers')) {
              return load(source('utils/path-helpers.ts', true), (dependency) => {
                if (dependency === 'node:os') {
                  return os
                }
                if (dependency === 'node:path') {
                  return pathHost
                }
                if (dependency.endsWith('HomePath.service')) {
                  return load(source('utils/HomePath.service.ts', true), nativeRequire)
                }
                return nativeRequire(dependency)
              })
            }
            throw new Error(`Unexpected cookie dependency ${id}`)
          })
          const service = new legacy.BrowserCookiesService()
          const files = {
            get platform() {
              return os.platform()
            },
            get home() {
              return os.homedir()
            },
            exists: fs.existsSync,
            isAbsolute,
            includesSeparator: (target) => target.includes('/') || target.includes('\\'),
            isDirectory: (target) => {
              try {
                return fs.statSync(target).isDirectory()
              } catch {
                return false
              }
            },
            join,
            listDirectories: (target) =>
              fs
                .readdirSync(target, { withFileTypes: true })
                .filter((entry) => entry.isDirectory())
                .map((entry) => entry.name),
            now: unavailable,
            openRead: unavailable,
            readSample: unavailable,
            readText: unavailable
          }
          trace = []
          const expected = service[method]({}, browser, profile)
          const expectedTrace = trace
          trace = []
          const actual =
            method === 'listInstalledBrowsers'
              ? listInstalledBrowsers(files)
              : method === 'getBrowserProfilePath'
                ? browserProfilePath(files, browser)
                : validateBrowserProfile(files, browser, profile)
          assert.deepEqual(actual, expected)
          if (typeof actual === 'object' && actual !== null) {
            assert.deepEqual(Reflect.ownKeys(actual), Reflect.ownKeys(expected))
          }
          assert.equal(Object.getPrototypeOf(actual), Object.getPrototypeOf(expected))
          assert.deepEqual(trace, expectedTrace)
        })
      }
    }
  }
}

for (const mode of ['file', 'directory', 'empty', 'file-throw', 'directory-throw']) {
  it(`poster ${mode} accessors preserve short-circuit reads and original throws`, async () => {
    const original = Object.create(null)
    let trace
    const request = {
      get filePath() {
        trace.push(['filePath'])
        if (mode === 'file-throw') {
          throw original
        }
        return mode === 'file' ? '/media/clip' : ''
      },
      get directory() {
        trace.push(['directory'])
        if (mode === 'directory-throw') {
          throw original
        }
        return mode === 'directory' ? '/media' : ''
      }
    }
    const poster = {
      getPosterUrl(input) {
        assert.equal(this, poster)
        assert.equal(input, request)
        trace.push(['poster', input])
        return Promise.resolve('/poster')
      }
    }
    const hosts = { thumbnail: { getThumbnailUrl: unavailable }, poster }
    const event = { sender: {} }
    const run = async (base) => {
      trace = []
      const env = environment('Thumbnail', base, hosts, trace)
      const observed = await observe(
        () => env.handlers.get('thumbnail.getLocalPoster')(event, request),
        trace
      )
      if (!base) {
        assert.equal(env.witnesses(), 1)
      }
      return { trace, result: observed.result }
    }
    const expected = await run(true)
    assert.deepEqual(await run(false), expected)
    if (mode.endsWith('throw')) {
      assert.equal(expected.result.thrown, original)
    }
  })
}

const thumbnailThrown = (cause) => {
  assert.equal(cause.reasons.length, 1)
  const reason = cause.reasons[0]
  if (Cause.isDieReason(reason)) {
    return reason.defect
  }
  assert.ok(Cause.isFailReason(reason))
  assert.ok(
    S.is(LegacyOwnerRejection)(reason.error),
    'selected Thumbnail failures use the raw carrier'
  )
  return reason.error.original
}

const thumbnailSupplier = (thumbnail, poster) =>
  load(source('ipc/legacy/ThumbnailSupplier.entry.ts'), (id) => {
    if (id === 'effect/Layer') {
      return Layer
    }
    if (id.endsWith('LocalPoster.service')) {
      return { LocalPoster }
    }
    if (id.endsWith('ThumbnailCache.service')) {
      return { ThumbnailCache }
    }
    if (id.endsWith('Thumbnail.layer')) {
      return { layer: thumbnailLayer }
    }
    if (id.endsWith('MediaFiles.driver')) {
      return MediaFiles
    }
    if (id.endsWith('local-poster')) {
      return { localPosterCache: poster }
    }
    if (id.endsWith('thumbnail-cache')) {
      return { thumbnailCache: thumbnail }
    }
    if (id.endsWith('LegacyRejection.driver')) {
      return LegacyRejection
    }
    throw new Error(`Unexpected thumbnail supplier dependency ${id}`)
  }).thumbnailSupplierLayer

for (const method of ['getThumbnailPath', 'getLocalPoster']) {
  it(`Thumbnail native supplier ${method} borrows the raw owners and preserves weak guards and aliases`, async () => {
    const error = Object.create(null)
    const result = '/fixture/cache-path'
    for (const mode of ['success', 'throw', 'reject', 'thenable']) {
      for (const input of method === 'getThumbnailPath'
        ? [undefined, null, false, 0, Number.NaN, '', 'https://fixture.test/thumbnail']
        : [
            undefined,
            null,
            false,
            0,
            Number.NaN,
            '',
            {},
            { filePath: '' },
            { directory: '/fixture/media' },
            { filePath: '/fixture/clip', directory: '/ignored' }
          ]) {
        const traces = [[], []]
        const values = []
        for (let side = 0; side < 2; side++) {
          const trace = traces[side]
          const provide = function (...args) {
            assert.equal(this, method === 'getThumbnailPath' ? thumbnail : poster)
            assert.equal(args.length, 1)
            assert.equal(args[0], input)
            trace.push(['cache', ...args])
            if (mode === 'throw') {
              throw error
            }
            if (mode === 'reject') {
              return Promise.reject(error)
            }
            if (mode === 'thenable') {
              return Object.defineProperty({}, 'then', {
                value(resolve) {
                  resolve(result)
                }
              })
            }
            return Promise.resolve(result)
          }
          const thumbnail = { getThumbnailUrl: provide }
          const poster = { getPosterUrl: provide }
          const hosts = { thumbnail, poster }
          if (side === 0) {
            const base = environment('Thumbnail', true, hosts, trace)
            try {
              values.push({ value: await base.service[method]({}, input) })
            } catch (thrown) {
              values.push({ thrown })
            }
          } else {
            const supplier = thumbnailSupplier(thumbnail, poster)
            const exit = await Effect.runPromiseExit(
              Effect.flatMap(Thumbnail, (service) => service[method](input)).pipe(
                Effect.provide(supplier)
              )
            )
            values.push(
              Exit.isSuccess(exit) ? { value: exit.value } : { thrown: thumbnailThrown(exit.cause) }
            )
          }
        }
        assert.deepEqual(values[1], values[0], `${mode}/${String(input)}`)
        if ('thrown' in values[0]) {
          assert.equal(values[1].thrown, error)
        }
        assert.deepEqual(traces[1], traces[0], `${mode}/${String(input)}`)
      }
    }
  })
}

it('Player native supplier retains raw host observations, failures and detach reentry', async () => {
  const scenarios = [
    ...[undefined, null, false, 0, Number.NaN, '', true, 1, 'yes'].map((value) => ({
      stage: 'exists',
      value
    })),
    ...[undefined, null, false, 0, Number.NaN, '', true, 1, 'yes'].map((value) => ({
      stage: 'nativeAudio',
      value
    })),
    ...[
      'exists',
      'nativeAudio',
      'initialize',
      'getPath',
      'cacheDir',
      'prepare',
      'info',
      'warn'
    ].map((stage) => ({ stage, mode: 'throw' })),
    ...['initialize', 'prepare'].map((stage) => ({ stage, mode: 'reject' })),
    { stage: 'prepare', mode: 'thenable' },
    ...[undefined, null, false, 0, Number.NaN, '', 1].map((value) => ({
      stage: 'initialize',
      value
    })),
    { stage: 'prepare', mode: 'detach' },
    { stage: 'prepare', mode: 'dispose' },
    ...['prepared-mode', 'prepared-path'].map((stage) => ({ stage, mode: 'throw' })),
    { stage: 'prepared-path', mode: 'second-throw' },
    { stage: 'prepared-path', mode: 'changing' },
    ...[undefined, null, false, 0, Number.NaN, '', 1, 'raw'].map((value) => ({
      stage: 'prepared-path',
      value
    })),
    ...[undefined, null, false, 0, Number.NaN, '', 1].map((value) => ({
      stage: 'prepared-mode',
      value
    })),
    { stage: 'prepared-mode', mode: 'detach' },
    { stage: 'prepared-path', mode: 'detach-throw' },
    ...[1, 2, 3, 4].map((read) => ({ stage: 'input-path', mode: 'throw', read })),
    { stage: 'input-path', mode: 'missing-throw', read: 2 },
    { stage: 'input-path', mode: 'changing' },
    ...[undefined, null, false, 0, Number.NaN, '', 1].flatMap((value) => [
      { stage: 'input-path', value },
      { stage: 'getPath', value }
    ])
  ]
  for (const scenario of scenarios) {
    const traces = [[], []]
    const results = []
    const sentinel = Object.create(null)
    for (const side of [0, 1]) {
      const trace = traces[side]
      let detach
      let inputReads = 0
      const input = Object.create(null, {
        filePath: {
          get() {
            trace.push(['input-path', ++inputReads])
            if (scenario.stage === 'input-path' && inputReads === scenario.read) {
              throw sentinel
            }
            if (scenario.stage === 'input-path' && !scenario.mode) {
              return scenario.value
            }
            return scenario.stage === 'input-path' && scenario.mode === 'changing'
              ? `/fixture/media-${inputReads}`
              : '/fixture/media'
          }
        }
      })
      const observeHost = (stage, value, ...args) => {
        trace.push([stage, ...args])
        if (scenario.stage === stage && scenario.mode === 'throw') {
          throw sentinel
        }
        if (scenario.stage === stage && scenario.mode === 'reject') {
          return Promise.reject(sentinel)
        }
        return scenario.stage === stage && !scenario.mode ? scenario.value : value
      }
      const ffmpegManager = {
        ensureInitialized() {
          assert.equal(this, ffmpegManager)
          return observeHost('initialize', Promise.resolve())
        },
        getPath() {
          assert.equal(this, ffmpegManager)
          return observeHost('getPath', 'ffmpeg')
        }
      }
      const app = {
        getPath(name) {
          assert.equal(this, app)
          return observeHost('cacheDir', '/fixture/user', name)
        }
      }
      const logger = {
        info(...args) {
          assert.equal(this, logger)
          observeHost('info', undefined, ...args)
        },
        warn(...args) {
          assert.equal(this, logger)
          observeHost('warn', undefined, ...args)
        }
      }
      let pathReads = 0
      const prepared = Object.create(null, {
        mode: {
          get() {
            trace.push(['prepared-mode'])
            if (scenario.stage === 'prepared-mode' && scenario.mode === 'throw') {
              throw sentinel
            }
            if (scenario.stage === 'prepared-mode' && scenario.mode === 'detach') {
              detach('detach')
            }
            return scenario.stage === 'prepared-mode' && !scenario.mode ? scenario.value : 'remux'
          }
        },
        playablePath: {
          get() {
            trace.push(['prepared-path', ++pathReads])
            if (
              scenario.stage === 'prepared-path' &&
              (scenario.mode === 'throw' ||
                scenario.mode === 'detach-throw' ||
                (scenario.mode === 'second-throw' && pathReads === 2))
            ) {
              throw sentinel
            }
            if (scenario.stage === 'prepared-path' && !scenario.mode) {
              return scenario.value
            }
            return scenario.stage === 'prepared-path' && scenario.mode === 'changing'
              ? `/fixture/preview-${pathReads}`
              : '/fixture/preview'
          }
        }
      })
      const preparePlayableMedia = (...args) => {
        const value = observeHost('prepare', prepared, ...args)
        if (scenario.stage === 'warn') {
          throw sentinel
        }
        if (scenario.mode === 'thenable') {
          return Object.defineProperty({}, 'then', {
            value(resolve) {
              trace.push(['then'])
              resolve(value)
            }
          })
        }
        if (
          scenario.stage === 'prepare' &&
          (scenario.mode === 'detach' || scenario.mode === 'dispose')
        ) {
          detach(scenario.mode)
        }
        if (scenario.mode === 'detach-throw') {
          detach('detach')
        }
        return Promise.resolve(value)
      }
      const dependencies = (id) => {
        if (id === 'node:fs') {
          return {
            existsSync: (target) => observeHost('exists', scenario.mode !== 'missing-throw', target)
          }
        }
        if (id === 'node:path') {
          return paths
        }
        if (id === 'electron') {
          return { app }
        }
        if (id.endsWith('native-playable')) {
          return {
            isNativelyPlayableAudio: (target) =>
              observeHost('nativeAudio', scenario.stage === 'input-path', target)
          }
        }
        if (id.endsWith('utils/logger')) {
          return { scopedLoggers: { player: logger } }
        }
        if (id.endsWith('ffmpeg-manager')) {
          return { ffmpegManager }
        }
        if (id.endsWith('playable-media')) {
          return { preparePlayableMedia }
        }
        if (id.endsWith('app-icon-menu')) {
          return { setAppIconMenuState: unavailable }
        }
        if (id.endsWith('Player.layer')) {
          return { layer: playerLayer }
        }
        if (id.endsWith('player-host')) {
          return hostModule
        }
        throw new Error(`Unexpected native player dependency ${id}`)
      }
      const hostModule = load(source('lib/player-host.ts', side === 0), dependencies)
      const host = hostModule.getPlayerHost()
      let invoke
      if (side === 0) {
        detach = (method) => {
          void host[method]()
        }
        invoke = () => host.attach(input)
      } else {
        const supplier = load(
          source('ipc/legacy/PlayerSupplier.entry.ts'),
          dependencies
        ).playerSupplierLayer
        const native = await Effect.runPromise(Effect.provide(Player, supplier))
        detach = (method) => {
          Effect.runSync(native[method])
        }
        invoke = () =>
          Effect.runPromise(
            native
              .attach(input)
              .pipe(
                Effect.mapError((error) =>
                  S.is(LegacyOwnerRejection)(error)
                    ? error.original
                    : MediaFiles.unwrapLegacy(error)
                )
              )
          )
      }
      try {
        results.push({ value: await invoke() })
      } catch (thrown) {
        results.push({ thrown })
      }
    }
    assert.deepEqual(
      traces[1],
      traces[0],
      `${scenario.stage}/${scenario.mode}/${String(scenario.value)}`
    )
    assert.deepEqual(results[1], results[0])
    if (results[0].thrown === sentinel) {
      assert.equal(results[1].thrown, sentinel)
    }
  }
})

for (const method of ['getThumbnailPath', 'getLocalPoster']) {
  it(`Thumbnail native ${method} retains getter order, thenable access and raw result topology`, async () => {
    const original = Object.create(null)
    const raw = Object.assign(Object.create(null), { path: '/fixture/raw' })
    for (const mode of [
      'raw',
      'raw-return',
      'undefined',
      'raw-undefined',
      'raw-null',
      'raw-false',
      'raw-zero',
      'raw-nan',
      'raw-empty',
      'raw-number',
      'raw-noncallable-then',
      'promised-noncallable-then',
      'promised-second-then-throw',
      'promised-second-then-callable',
      'thenable',
      'thenable-reject',
      'thenable-resolve-throw',
      'thenable-double-settle',
      'then-getter-throw',
      'file-getter-throw',
      'directory-getter-throw',
      'changing-input'
    ]) {
      const traces = [[], []]
      const results = []
      let activeTrace
      let reads
      let resultReads
      const observed = Object.defineProperty(Object.create(null), 'then', {
        get() {
          activeTrace.push(['result-then-get', ++resultReads])
          if (resultReads === 2 && mode === 'promised-second-then-throw') {
            throw original
          }
          if (resultReads === 2 && mode === 'promised-second-then-callable') {
            return function (resolve) {
              assert.equal(this, observed)
              activeTrace.push(['result-then-call'])
              resolve(raw)
            }
          }
          return 0
        }
      })
      const input =
        method === 'getThumbnailPath'
          ? 'https://fixture.test/raw'
          : Object.create(null, {
              filePath: {
                get() {
                  activeTrace.push(['filePath', ++reads])
                  if (mode === 'file-getter-throw') {
                    throw original
                  }
                  return mode === 'changing-input' && reads > 1 ? '/changed' : ''
                }
              },
              directory: {
                get() {
                  activeTrace.push(['directory'])
                  if (mode === 'directory-getter-throw') {
                    throw original
                  }
                  return '/fixture/directory'
                }
              }
            })
      for (const side of [0, 1]) {
        activeTrace = traces[side]
        reads = 0
        resultReads = 0
        const provide = function (value) {
          assert.equal(value, input)
          assert.equal(this, method === 'getThumbnailPath' ? thumbnail : poster)
          activeTrace.push(['cache', value])
          // The owner reads the same object after the service guard, rather
          // than receiving a projection or a cloned request.
          if (method === 'getLocalPoster') {
            activeTrace.push(['owner-filePath', value.filePath])
          }
          if (mode === 'undefined') {
            return Promise.resolve(undefined)
          }
          if (mode === 'raw-noncallable-then' || mode.startsWith('promised-')) {
            return mode === 'raw-noncallable-then' ? observed : Promise.resolve(observed)
          }
          const rawResults = {
            'raw-return': raw,
            'raw-undefined': undefined,
            'raw-null': null,
            'raw-false': false,
            'raw-zero': 0,
            'raw-nan': Number.NaN,
            'raw-empty': '',
            'raw-number': 1
          }
          if (Object.hasOwn(rawResults, mode)) {
            return rawResults[mode]
          }
          if (mode.startsWith('thenable') || mode === 'then-getter-throw') {
            return Object.defineProperty(Object.create(null), 'then', {
              get() {
                activeTrace.push(['then-get'])
                if (mode === 'then-getter-throw') {
                  throw original
                }
                return function (resolve, reject) {
                  assert.equal(Object.getPrototypeOf(this), null)
                  activeTrace.push(['then-call'])
                  if (mode === 'thenable-reject') {
                    reject(original)
                    return
                  }
                  resolve(raw)
                  if (mode === 'thenable-resolve-throw') {
                    throw original
                  }
                  if (mode === 'thenable-double-settle') {
                    reject(original)
                  }
                }
              }
            })
          }
          return Promise.resolve(raw)
        }
        const thumbnail = { getThumbnailUrl: provide }
        const poster = { getPosterUrl: provide }
        if (side === 0) {
          const env = environment('Thumbnail', true, { thumbnail, poster }, activeTrace)
          try {
            results.push({ value: await env.service[method]({}, input) })
          } catch (thrown) {
            results.push({ thrown })
          }
        } else {
          const exit = await Effect.runPromiseExit(
            Effect.flatMap(Thumbnail, (service) => service[method](input)).pipe(
              Effect.provide(thumbnailSupplier(thumbnail, poster))
            )
          )
          results.push(
            Exit.isSuccess(exit) ? { value: exit.value } : { thrown: thumbnailThrown(exit.cause) }
          )
        }
      }
      assert.deepEqual(traces[1], traces[0], mode)
      assert.deepEqual(results[1], results[0], mode)
      if ('thrown' in results[0]) {
        assert.equal(results[1].thrown, original)
      } else {
        assert.equal(results[1].value, results[0].value)
        if (
          mode === 'raw' ||
          mode === 'raw-return' ||
          mode === 'thenable' ||
          mode === 'changing-input'
        ) {
          assert.equal(results[1].value, raw)
        }
      }
    }
  })
}

for (const replacement of ['native', 'legacy']) {
  it(`Player native pending attach retains its acquired generation owner across stop and ${replacement} replacement`, async () => {
    const results = []
    const traces = [[], []]
    for (const side of [0, 1]) {
      const trace = traces[side]
      const prepared = [Promise.withResolvers(), Promise.withResolvers()]
      const entered = [Promise.withResolvers(), Promise.withResolvers()]
      let attempt = 0
      const ffmpegManager = {
        ensureInitialized: () => Promise.resolve(),
        getPath: () => 'ffmpeg'
      }
      const logger = {
        info: (...args) => trace.push(['info', ...args]),
        warn: (...args) => trace.push(['warn', ...args])
      }
      const preparePlayableMedia = (...args) => {
        trace.push(['prepare', ...args])
        const index = attempt++
        entered[index].resolve()
        return prepared[index].promise
      }
      const dependencies = (id) => {
        if (id === 'node:fs') {
          return { existsSync: () => true }
        }
        if (id === 'node:path') {
          return paths
        }
        if (id === 'electron') {
          return { app: { getPath: () => '/fixture/user' } }
        }
        if (id.endsWith('native-playable')) {
          return { isNativelyPlayableAudio: () => false }
        }
        if (id.endsWith('utils/logger')) {
          return { scopedLoggers: { player: logger } }
        }
        if (id.endsWith('ffmpeg-manager')) {
          return { ffmpegManager }
        }
        if (id.endsWith('playable-media')) {
          return { preparePlayableMedia }
        }
        if (id.endsWith('Player.layer')) {
          return { layer: playerLayer }
        }
        if (id.endsWith('player-host')) {
          return host
        }
        if (id.endsWith('app-icon-menu')) {
          return { setAppIconMenuState: unavailable }
        }
        throw new Error(`Unexpected replacement dependency ${id}`)
      }
      const host = load(source('lib/player-host.ts', side === 0), dependencies)
      const native =
        side === 1
          ? await Effect.runPromise(
              Effect.provide(
                Player,
                load(source('ipc/legacy/PlayerSupplier.entry.ts'), dependencies).playerSupplierLayer
              )
            )
          : undefined
      const attach = (filePath) =>
        native
          ? Effect.runPromise(
              native
                .attach({ filePath })
                .pipe(
                  Effect.mapError((error) =>
                    S.is(LegacyOwnerRejection)(error)
                      ? error.original
                      : MediaFiles.unwrapLegacy(error)
                  )
                )
            )
          : host.getPlayerHost().attach({ filePath })
      const first = attach('/first')
      await entered[0].promise
      await host.stopPlayerHost()
      const second =
        replacement === 'legacy'
          ? host.getPlayerHost().attach({ filePath: '/second' })
          : attach('/second')
      await entered[1].promise
      prepared[0].resolve({ mode: 'remux', playablePath: '/first-preview' })
      const firstResult = await first
      prepared[1].resolve({ mode: 'remux', playablePath: '/second-preview' })
      results.push([firstResult, await second])
      await host.stopPlayerHost()
    }
    assert.deepEqual(traces[1], traces[0])
    assert.deepEqual(results[1], results[0])
  })
}
