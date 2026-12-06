import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import * as paths from 'node:path'
import * as urls from 'node:url'
import { it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as S from 'effect/Schema'
import { transformSync } from 'esbuild'
import { makeFilesEntry } from '../src/main/ipc/legacy/FilesActivation.entry.ts'
import { layer as filesLayer } from '../src/main/lib/Files.layer.ts'
import { Files } from '../src/main/lib/Files.service.ts'
import * as FilesPolicy from '../src/main/lib/FilesPolicy.model.ts'
import { LegacyOwnerRejection } from '../src/main/lib/LegacyOwnerRejection.model.ts'
import { mediaFileDialogFilters } from '../src/main/lib/LocalMediaDialog.model.ts'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver.ts'
import * as ShareCardTypes from '../src/shared/types/share-card.ts'

const original = execFileSync(
  'git',
  ['show', 'f28d553c:apps/desktop/src/main/ipc/services/file-system-service.ts'],
  { encoding: 'utf8' }
)
const gitSource = (file) =>
  execFileSync('git', ['show', `f28d553c:apps/desktop/src/main/${file}`], { encoding: 'utf8' })
const baseBinder = gitSource('ipc/legacy/Files.entry.ts')
const baseRegistrar = gitSource('legacy/registrar.ts')
const decoratorSource = readFileSync('node_modules/electron-ipc-decorator/dist/index.js', 'utf8')
const load = (code, resolve, process, clock, output = console) => {
  const module = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    'process',
    'Date',
    'console',
    transformSync(code, {
      loader: 'ts',
      format: 'cjs',
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }).code
  )(module, module.exports, resolve, process, clock, output)
  return module.exports
}
const unwrapFileFailure = (error) =>
  S.is(LegacyOwnerRejection)(error) ? error.original : MediaFiles.unwrapLegacy(error)
const unavailable = () => assert.fail('Unexpected application dependency')
const observe = async (invoke, trace) => {
  let result
  let settled = false
  try {
    const returned = invoke()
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
  for (let turn = 0; !settled && turn < 200; turn++) {
    trace.push(['turn', turn])
    await Promise.resolve()
  }
  assert.equal(settled, true)
  return result
}
const context = { sender: {} }
const options = {
  content: 'markdown',
  markdown: 'markdown',
  defaultFileName: 'export.md',
  threadId: 'thread',
  thinkingLabel: 'thinking',
  source: { url: 'https://source.test' },
  data: new Uint8Array([1, 2, 3]).buffer,
  fileName: 'quote\'" & 名.png',
  payload: { title: 'share' },
  imageCount: 2
}
const shape = (value, seen = new WeakSet()) => {
  if (value === null || typeof value !== 'object' || seen.has(value)) {
    return
  }
  seen.add(value)
  assert.equal(
    Object.getPrototypeOf(value),
    Array.isArray(value) ? Array.prototype : Object.prototype
  )
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    assert.equal('value' in descriptor, true)
    if (Array.isArray(value) && key === 'length') {
      continue
    }
    assert.equal(descriptor.enumerable, true)
    assert.equal(descriptor.configurable, true)
    assert.equal(descriptor.writable, true)
    shape(descriptor.value, seen)
  }
}
const setup = (
  base,
  _method,
  mode,
  platform,
  trace,
  sentinel,
  shared,
  suppliedOptions = options
) => {
  let service
  let reentered = false
  let click
  let witnesses = 0
  const registered = new Map()
  const outcome = (stage, value) => {
    if (mode === `${stage}-throw`) {
      throw sentinel
    }
    if (mode === `${stage}-reject`) {
      return Promise.reject(sentinel)
    }
    if (mode === 'reentry' && !reentered) {
      reentered = true
      trace.push(['reentry'])
      service.readClipboardFilePaths(context)
    }
    if (mode === 'thenable') {
      return Object.defineProperty(
        {
          catch() {
            trace.push(['catch', stage])
            return this
          }
        },
        'then',
        {
          value(resolve) {
            trace.push(['then', stage])
            resolve(value)
          }
        }
      )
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
  const sync = (stage, value, ...args) => {
    trace.push([stage, ...args])
    if (mode === `${stage}-throw`) {
      throw sentinel
    }
    return value
  }
  const sample =
    mode === 'sqlite'
      ? Buffer.from('SQLite format 3\0')
      : mode === 'sqlite-highbit'
        ? Buffer.from([0xd3, ...Buffer.from('QLite format 3!')])
        : mode === 'sqlite-short'
          ? Buffer.from('SQLite format 3')
          : mode === 'binary'
            ? Buffer.from([65, 0, 66])
            : mode === 'invalid-text'
              ? Buffer.from('no cookies')
              : mode === 'bom-text'
                ? Buffer.from('\ufeffno cookies')
                : Buffer.from('# Netscape HTTP Cookie File')
  const stats = {
    isFile() {
      return sync('isFile', mode !== 'directory' && mode !== 'absent')
    },
    isDirectory() {
      return sync('isDirectory', mode === 'directory' || mode === 'absent')
    }
  }
  const handle = {
    read(buffer, offset, length, position) {
      assert.equal(this, handle)
      trace.push(['read', buffer, offset, length, position])
      sample.copy(buffer, offset, 0, length)
      return outcome('read', { bytesRead: sample.length })
    },
    close() {
      assert.equal(this, handle)
      trace.push(['close'])
      return outcome('close')
    }
  }
  const fs = {}
  for (const stage of ['stat', 'open', 'writeFile', 'unlink', 'readdir', 'rmdir']) {
    fs[stage] = function (...args) {
      assert.equal(this, fs)
      trace.push([stage, ...args])
      return outcome(
        stage,
        stage === 'stat'
          ? stats
          : stage === 'open'
            ? handle
            : stage === 'readdir'
              ? mode === 'nonempty'
                ? ['entry']
                : []
              : undefined
      )
    }
  }
  const dialog = {}
  for (const stage of ['showOpenDialog', 'showSaveDialog']) {
    dialog[stage] = function (...args) {
      assert.equal(this, dialog)
      trace.push([stage, ...args])
      return outcome(stage, stage === 'showOpenDialog' ? shared.open : shared.save)
    }
  }
  const shell = {}
  for (const stage of ['openPath', 'openExternal', 'showItemInFolder']) {
    shell[stage] = function (...args) {
      assert.equal(this, shell)
      trace.push([stage, ...args])
      if (stage === 'showItemInFolder') {
        return sync('revealed', undefined)
      }
      return outcome(
        stage,
        stage === 'openPath' ? (mode === 'open-error' ? 'host error' : '') : undefined
      )
    }
  }
  const clipboard = {
    read(format) {
      assert.equal(this, clipboard)
      return sync('clipboard.read', 'file:///tmp/a\nplain\nfile:///tmp/b', format)
    },
    writeBuffer(...args) {
      assert.equal(this, clipboard)
      sync('clipboard.writeBuffer', undefined, ...args)
    }
  }
  const os = {
    homedir() {
      assert.equal(this, os)
      return sync('home', '/fixture/home')
    },
    tmpdir() {
      assert.equal(this, os)
      return sync('tmp', '/fixture/tmp')
    }
  }
  const BrowserWindow = {
    getFocusedWindow() {
      assert.equal(this, BrowserWindow)
      return sync('focus', mode === 'no-focus' ? null : shared.window)
    }
  }
  class Notification {
    static isSupported() {
      assert.equal(Notification, Notification)
      return sync('supported', mode !== 'unsupported')
    }
    constructor(input) {
      sync('notification', undefined, input)
    }
    on(event, listener) {
      sync('notification.on', undefined, event)
      click = listener
    }
    show() {
      sync('notification.show')
    }
  }
  class ShareMenu {
    constructor(input) {
      sync('shareMenu', undefined, input)
    }
    popup(input) {
      sync('popup', undefined, input.window)
      input.callback()
    }
  }
  const hosts = {
    fs,
    os,
    path: paths,
    process: { platform, pid: 17 },
    clock: { now: () => sync('now', 23) },
    fileURLToPath: (...args) => sync('fileURLToPath', urls.fileURLToPath(...args), ...args),
    pathToFileURL: (...args) => {
      trace.push(['pathToFileURL', ...args])
      return urls.pathToFileURL(...args)
    },
    execSync: (...args) => sync('execSync', mode === 'empty-xdg' ? '' : '/fixture/xdg\n', ...args),
    execFileAsync: (...args) => {
      trace.push(['execFileAsync', ...args])
      return outcome('execFileAsync')
    },
    BrowserWindow,
    clipboard,
    dialog,
    Notification,
    ShareMenu,
    shell,
    isBrowserOpenableUrl: (url) => sync('isWeb', mode !== 'bad-url', url),
    getPortableDownloadsPath: () => sync('portablePath', '/portable'),
    get isPortableMode() {
      return sync('portableMode', mode === 'portable')
    },
    scopedLoggers: {
      system: {
        error: (...args) => sync('error', undefined, ...args),
        warn: (...args) => sync('warn', undefined, ...args)
      }
    },
    markdownWithEmbeddedImages: (...args) => {
      trace.push(['embed', ...args])
      return outcome('embed', 'embedded')
    },
    writeMarkdownPdf(...args) {
      trace.push(['pdf-receiver-undefined', this === undefined])
      trace.push(['pdf', ...args])
      assert.equal(args[1], suppliedOptions)
      return outcome('pdf')
    },
    withVidBeeExportAttribution: (...args) => sync('attribute', 'attributed', ...args),
    withVideoSourceLink: (...args) => sync('source', 'sourced', ...args),
    captureShareCardPages: (...args) => {
      trace.push(['capture', ...args])
      assert.equal(args[0], shared.payload ?? options.payload)
      return outcome('capture', shared.images)
    },
    saveSplitShareImageFiles: (...args) => {
      trace.push(['saveParts', ...args])
      assert.equal(args[1].images, shared.images)
      return outcome('saveParts', shared.parts)
    }
  }
  for (const name of _method === ''
    ? []
    : [
        'fileURLToPath',
        'pathToFileURL',
        'execSync',
        'execFileAsync',
        'isBrowserOpenableUrl',
        'getPortableDownloadsPath',
        'markdownWithEmbeddedImages',
        'withVidBeeExportAttribution',
        'withVideoSourceLink',
        'captureShareCardPages',
        'saveSplitShareImageFiles'
      ]) {
    const provider = hosts[name]
    hosts[name] = function (...args) {
      trace.push(['bare-provider', name, this === undefined])
      return provider(...args)
    }
  }
  const current =
    base === 'guarded' ||
    base === 'registered-current' ||
    (base === false && _method === 'saveMarkdownPdf')
  const throughRegistration = typeof base === 'string' && base.startsWith('registered-')
  const retainedSource = current
    ? readFileSync('apps/desktop/src/main/ipc/services/file-system-service.ts', 'utf8')
    : original
  const electron = Object.create(hosts)
  electron.ipcMain = { handle: (channel, handler) => registered.set(channel, handler) }
  const output = { error: (...args) => trace.push(['console.error', ...args]) }
  const owner = load(
    readFileSync('apps/desktop/src/main/lib/legacy/MediaActivationRegistry.ts', 'utf8'),
    unavailable
  )
  if (current) {
    owner.installMediaBindings(
      () => ({
        files: new Proxy(makeFilesEntry(hosts), {
          get(target, key, receiver) {
            witnesses++
            return Reflect.get(target, key, receiver)
          }
        }),
        thumbnail: new Proxy({}, { get: () => unavailable }),
        player: new Proxy({}, { get: () => unavailable }),
        cookies: new Proxy({}, { get: () => unavailable })
      }),
      unavailable
    )
    witnesses = 0
  }
  const registration = throughRegistration
    ? load(
        base === 'registered-base'
          ? baseRegistrar
          : readFileSync('apps/desktop/src/main/legacy/registrar.ts', 'utf8'),
        (id) => {
          assert.equal(id, 'electron')
          return electron
        },
        hosts.process,
        hosts.clock,
        output
      )
    : undefined
  const binder = throughRegistration
    ? load(
        base === 'registered-base'
          ? baseBinder
          : readFileSync('apps/desktop/src/main/ipc/legacy/Files.entry.ts', 'utf8'),
        (id) => {
          assert.ok(id.endsWith('registrar.js'))
          return registration
        },
        hosts.process,
        hosts.clock,
        output
      )
    : { bindFiles() {}, IpcMethod: () => (_target, _key, descriptor) => descriptor }
  const decorator = load(
    decoratorSource,
    (id) => {
      assert.equal(id, 'electron')
      return electron
    },
    hosts.process,
    hosts.clock,
    output
  )
  if (base || current) {
    const { FileSystemService } = load(
      retainedSource,
      (id) => {
        if (id === 'node:fs/promises') {
          return fs
        }
        if (id === 'node:os') {
          return os
        }
        if (id === 'node:path') {
          return paths
        }
        if (id === 'node:url') {
          return hosts
        }
        if (id === 'node:child_process') {
          return { execFile: unavailable, execSync: hosts.execSync }
        }
        if (id === 'node:util') {
          return { promisify: () => hosts.execFileAsync }
        }
        if (id === '@vidbee/ui/lib/url-kind') {
          return hosts
        }
        if (id === 'electron') {
          return electron
        }
        if (id === 'electron-ipc-decorator') {
          return decorator
        }
        if (id.endsWith('MediaActivationRegistry')) {
          return owner
        }
        if (id.endsWith('FilesPolicy.model')) {
          return FilesPolicy
        }
        if (id.endsWith('LocalMediaDialog.model')) {
          return { mediaFileDialogFilters }
        }
        if (
          id.endsWith('markdown-export') ||
          id.endsWith('markdown-pdf') ||
          id.endsWith('share-capture-window') ||
          id.endsWith('share-image-split') ||
          id.endsWith('portable') ||
          id.endsWith('utils/logger')
        ) {
          return hosts
        }
        if (id.endsWith('Files.entry')) {
          return binder
        }
        throw new Error(`Unexpected base dependency ${id}`)
      },
      hosts.process,
      hosts.clock,
      output
    )
    service = new FileSystemService()
  } else {
    service = makeFilesEntry(hosts)
  }
  return { service, click: () => click, hosts, witnesses: () => witnesses, registered }
}
const methods = [
  'readClipboardFilePaths',
  'selectDirectory',
  'selectFile',
  'selectMediaFiles',
  'saveTextFile',
  'saveMarkdownPdf',
  'saveBinaryFile',
  'saveSplitShareImage',
  'shareFile',
  'validateCookiesFile',
  'getDefaultDownloadPath',
  'openFileLocation',
  'openFile',
  'copyFileToClipboard',
  'openExternal',
  'openMacFilesAndFoldersSettings',
  'showDownloadCompletedNotification',
  'fileExists',
  'deleteFile',
  'copyFileToClipboardByPlatform',
  'copyFileToClipboardWindows',
  'copyFileToClipboardMac',
  'copyFileToClipboardLinux',
  'openNotificationTarget'
]
const argsFor = (method) => {
  if (method === 'openNotificationTarget') {
    return [['/fixture/a', '/fixture/b'], '/fixture/downloads']
  }
  if (method.startsWith('copyFileToClipboard') && method !== 'copyFileToClipboard') {
    return ['/fixture/quote\'" & 名.mp4']
  }
  if (method === 'showDownloadCompletedNotification') {
    return [context, 'title', 'body', ['/fixture/a'], '/fixture/downloads']
  }
  if (method.startsWith('save') || method === 'shareFile') {
    return [context, options]
  }
  if (method === 'deleteFile') {
    return [context, '/fixture/file', true]
  }
  return [context, method === 'openExternal' ? 'https://fixture.test' : '/fixture/file']
}
const modes = [
  'success',
  'directory',
  'absent',
  'nonempty',
  'canceled',
  'empty-open',
  'empty-save',
  'portable',
  'empty-xdg',
  'no-focus',
  'unsupported',
  'bad-url',
  'open-error',
  'sqlite',
  'sqlite-highbit',
  'sqlite-short',
  'binary',
  'invalid-text',
  'bom-text',
  'thenable',
  'deferred',
  'reentry',
  ...[
    'stat',
    'open',
    'read',
    'close',
    'writeFile',
    'unlink',
    'readdir',
    'rmdir',
    'showOpenDialog',
    'showSaveDialog',
    'openPath',
    'openExternal',
    'execFileAsync',
    'embed',
    'pdf',
    'capture',
    'saveParts'
  ].flatMap((stage) => [`${stage}-throw`, `${stage}-reject`]),
  ...[
    'focus',
    'home',
    'execSync',
    'portableMode',
    'portablePath',
    'supported',
    'notification',
    'notification.on',
    'notification.show',
    'shareMenu',
    'popup',
    'attribute',
    'source',
    'clipboard.read',
    'clipboard.writeBuffer',
    'isWeb',
    'isFile',
    'isDirectory'
  ].map((stage) => `${stage}-throw`)
]
for (const method of methods) {
  for (const platform of ['linux', 'darwin', 'win32']) {
    it(`Files retained ${method} ${platform}: raw frames, failures, identities and descriptors`, async () => {
      for (const mode of modes) {
        const sentinel = Object.assign(new Error(`original:${mode}`), {
          code:
            mode.startsWith('stat-') ||
            mode.startsWith('unlink-') ||
            mode.startsWith('rmdir-') ||
            mode.startsWith('open-')
              ? 'ENOENT'
              : 'EIO'
        })
        const shared = {
          open: {
            canceled: mode === 'canceled',
            filePaths: mode === 'empty-open' ? [] : ['/fixture/export', '/fixture/second']
          },
          save: {
            canceled: mode === 'canceled',
            filePath: mode === 'empty-save' ? '' : ' "/fixture/export" '
          },
          window: {},
          images: [Buffer.from([1])],
          parts: { path: '/fixture/parts', count: 1 }
        }
        const traces = [[], [], []]
        const pair = [true, false, 'guarded'].map((base, index) =>
          setup(base, method, mode, platform, traces[index], sentinel, shared)
        )
        const descriptors = pair.map(({ service }) =>
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(service), method)
        )
        assert.equal(descriptors[1].value.name, descriptors[0].value.name)
        assert.equal(descriptors[1].value.length, descriptors[0].value.length)
        for (const field of ['enumerable', 'configurable', 'writable']) {
          assert.equal(descriptors[1][field], descriptors[0][field])
          assert.equal(descriptors[2][field], descriptors[0][field])
        }
        const args = argsFor(method)
        const results = []
        for (let index = 0; index < pair.length; index++) {
          results.push(await observe(() => pair[index].service[method](...args), traces[index]))
        }
        assert.deepEqual(traces[2], traces[0], `guarded:${method}/${platform}/${mode}`)
        assert.deepEqual(results[2], results[0], `guarded:${method}/${platform}/${mode}`)
        assert.ok(pair[2].witnesses() > 0, `guarded selector:${method}`)
        assert.deepEqual(traces[1], traces[0], `${method}/${platform}/${mode}`)
        assert.deepEqual(results[1], results[0], `${method}/${platform}/${mode}`)
        if ('thrown' in results[0]) {
          assert.equal(results[0].thrown, sentinel)
          assert.equal(results[1].thrown, sentinel)
          assert.equal(results[2].thrown, sentinel)
        }
        if (method === 'selectMediaFiles' && results[0].value === shared.open.filePaths) {
          assert.equal(results[1].value, shared.open.filePaths)
          assert.equal(results[2].value, shared.open.filePaths)
        }
        if (method === 'saveSplitShareImage' && results[0].value === shared.parts) {
          assert.equal(results[1].value, shared.parts)
          assert.equal(results[2].value, shared.parts)
        }
        if (results[0].value && !Buffer.isBuffer(results[0].value)) {
          shape(results[0].value)
          shape(results[1].value)
        }
      }
    })
  }
}

it('Files native clipboard encoders match git-base bytes, including high characters, after command failure', async () => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    const paths =
      platform === 'linux'
        ? ['/fixture/café 名 & clip.mp4']
        : [
            '/fixture/café 名 & clip.mp4',
            "/fixture/apost'rophe.mp4",
            '/fixture/double"quote.mp4',
            '/fixture/back\\slash.mp4',
            '/fixture/all\'"\\combined.mp4',
            // Repeated characters guard the global (not first-only) replacement of every escape.
            '/fixture/re\'pe\'at""ed\\\\x.mp4'
          ]
    for (const target of paths) {
      const originalTrace = []
      const sentinel = new Error('command failed')
      const { service } = setup(
        true,
        '',
        'execFileAsync-reject',
        platform,
        originalTrace,
        sentinel,
        {}
      )
      await service.copyFileToClipboard(context, target)
      const nativeTrace = []
      const hosts = {
        platform,
        stat: (target) => {
          nativeTrace.push(['stat', target])
          return Promise.resolve({
            isFile() {
              nativeTrace.push(['isFile'])
              return true
            }
          })
        },
        execFile: (...args) => {
          nativeTrace.push(['execFileAsync', ...args])
          return Promise.reject(sentinel)
        },
        writeClipboard: (format, bytes) => {
          nativeTrace.push(['clipboard.writeBuffer', format, Buffer.from(bytes)])
        },
        toFileUrl: (target) => {
          nativeTrace.push(['pathToFileURL', target])
          return urls.pathToFileURL(target).toString()
        },
        logError: (...args) => nativeTrace.push(['error', ...args]),
        trace() {}
      }
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const files = yield* Files
          return yield* files.copyFileToClipboard(target)
        }).pipe(Effect.provide(filesLayer(hosts)))
      )
      assert.equal(result, true)
      assert.deepEqual(nativeTrace, originalTrace, `${platform}/${target}`)
    }
  }
})

for (const method of methods.slice(0, 19)) {
  it(`Files real registerLegacy handler ${method} retains wrapper and selected frame`, async () => {
    for (const platform of ['linux', 'darwin', 'win32']) {
      for (const mode of [
        'success',
        'showSaveDialog-reject',
        'stat-reject',
        'open-reject',
        'execFileAsync-reject',
        'thenable',
        'deferred',
        'reentry'
      ]) {
        const trace = [[], []]
        const sentinel = new Error('registered host failure')
        const shared = {
          open: { canceled: false, filePaths: ['/fixture/export'] },
          save: { canceled: false, filePath: '/fixture/export' },
          window: {},
          images: [Buffer.from([1])],
          parts: { path: '/fixture/parts', count: 1 }
        }
        const pair = ['registered-base', 'registered-current'].map((base, index) =>
          setup(base, method, mode, platform, trace[index], sentinel, shared)
        )
        // Owner-approved addition (PLAN.md amendments 2026-12-06): the git base registers no
        // saveImageCopy channel; the candidate adds it right after saveBinaryFile.
        const baseChannels = [...pair[0].registered.keys()]
        baseChannels.splice(baseChannels.indexOf('fs.saveBinaryFile') + 1, 0, 'fs.saveImageCopy')
        assert.deepEqual([...pair[1].registered.keys()], baseChannels)
        const event = { sender: context.sender }
        const args = argsFor(method).slice(1)
        const results = []
        for (let index = 0; index < pair.length; index++) {
          const handler = pair[index].registered.get(`fs.${method}`)
          assert.equal(typeof handler, 'function')
          results.push(await observe(() => handler(event, ...args), trace[index]))
        }
        assert.deepEqual(trace[1], trace[0], `${method}/${platform}/${mode}`)
        assert.deepEqual(results[1], results[0])
        assert.ok(pair[1].witnesses() > 0, `registered selector:${method}`)
        if ('thrown' in results[0]) {
          assert.equal(results[1].thrown, sentinel)
        }
      }
    }
  })
}

it('Files guarded and positional methods retain foreign receivers and notification callback arguments', async () => {
  for (const method of [
    'saveTextFile',
    'saveMarkdownPdf',
    'saveBinaryFile',
    'saveSplitShareImage',
    'copyFileToClipboard',
    'showDownloadCompletedNotification'
  ]) {
    for (const fail of [false, true]) {
      const traces = [[], [], []]
      const sentinel = new Error('foreign receiver failure')
      const shared = {
        open: { canceled: false, filePaths: ['/fixture/export'] },
        save: { canceled: false, filePath: '/fixture/export' },
        window: {},
        images: [Buffer.from([1])],
        parts: { path: '/fixture/parts', count: 1 }
      }
      const results = []
      for (const [index, kind] of [true, false, 'guarded'].entries()) {
        const fixture = setup(kind, method, 'success', 'darwin', traces[index], sentinel, shared)
        const foreign = {}
        for (const name of [
          'getDefaultDownloadPath',
          'sanitizePath',
          'selectDirectory',
          'copyFileToClipboardByPlatform',
          'openNotificationTarget'
        ]) {
          foreign[name] = function (...args) {
            assert.equal(this, foreign)
            if (name === 'getDefaultDownloadPath' || name === 'selectDirectory') {
              assert.equal(args[0], context)
            }
            if (name === 'openNotificationTarget') {
              assert.equal(args[0], callArgs[3])
              assert.equal(args[1], callArgs[4])
            }
            traces[index].push(['foreign', name, ...args])
            if (fail) {
              throw sentinel
            }
            return name === 'selectDirectory'
              ? Promise.resolve('/foreign/directory')
              : name === 'copyFileToClipboardByPlatform'
                ? Promise.resolve()
                : '/foreign/path'
          }
        }
        const callArgs = argsFor(method)
        results.push(
          await observe(() => fixture.service[method].call(foreign, ...callArgs), traces[index])
        )
        if (fixture.click()) {
          try {
            fixture.click()()
          } catch (error) {
            assert.equal(error, sentinel)
            traces[index].push(['click-threw', error])
          }
        }
      }
      assert.deepEqual(traces[1], traces[0], `positional:${method}/${fail}`)
      assert.deepEqual(traces[2], traces[0], `guarded:${method}/${fail}`)
      assert.deepEqual(results[1], results[0])
      assert.deepEqual(results[2], results[0])
    }
  }
})

it('Files notification iteration retains cached next, IteratorClose and original throw precedence', async () => {
  for (const mode of ['success', 'stat-throw', 'openPath-reject', 'next-throw']) {
    const traces = [[], [], []]
    const sentinel = new Error('iteration failure')
    const returnError = new Error('iterator return failure')
    const results = []
    for (const [index, kind] of [true, false, 'guarded'].entries()) {
      const fixture = setup(kind, '', mode, 'linux', traces[index], sentinel, {})
      let position = 0
      const iterator = {
        get next() {
          traces[index].push(['next-get'])
          return function () {
            assert.equal(this, iterator)
            traces[index].push(['next', position])
            if (mode === 'next-throw') {
              throw sentinel
            }
            return position++ === 0 ? { value: '/fixture/first', done: false } : { done: true }
          }
        },
        return() {
          assert.equal(this, iterator)
          traces[index].push(['return'])
          throw returnError
        }
      }
      const iterable = {
        [Symbol.iterator]() {
          assert.equal(this, iterable)
          traces[index].push(['iterator'])
          return iterator
        }
      }
      results.push(
        await observe(() => fixture.service.openNotificationTarget(iterable, ''), traces[index])
      )
    }
    assert.deepEqual(traces[1], traces[0])
    assert.deepEqual(traces[2], traces[0])
    assert.deepEqual(results[1], results[0])
    assert.deepEqual(results[2], results[0])
    if (mode !== 'success') {
      for (const result of results) {
        assert.equal(result.thrown, sentinel)
      }
    }
  }
})

// Exercise the real native supplier adapter, retaining every provider trace.
// Native RPC completion has its own settlement contract; frame timing is
// compared separately above through the selected positional/class paths.
const nativeFiles = (hosts, effectApi = Effect) =>
  load(
    readFileSync('apps/desktop/src/main/ipc/legacy/FilesSupplier.entry.ts', 'utf8'),
    (id) => {
      if (id === 'node:fs/promises') {
        return hosts.fs
      }
      if (id === 'node:os') {
        return hosts.os
      }
      if (id === 'node:path') {
        return hosts.path
      }
      if (id === 'node:url') {
        return hosts
      }
      if (id === 'node:child_process') {
        return { execFile: unavailable, execSync: hosts.execSync }
      }
      if (id === 'node:util') {
        return { promisify: () => hosts.execFileAsync }
      }
      if (id === 'effect/Effect') {
        return effectApi
      }
      if (id === 'effect/Schema') {
        return S
      }
      if (id === 'electron' || id === '@vidbee/ui/lib/url-kind') {
        return hosts
      }
      if (id.endsWith('types/share-card')) {
        return ShareCardTypes
      }
      if (id.endsWith('FilesPolicy.model')) {
        return FilesPolicy
      }
      if (id.endsWith('Files.layer')) {
        return { layer: filesLayer }
      }
      if (id.endsWith('LegacyOwnerRejection.model')) {
        return { LegacyOwnerRejection }
      }
      if (id.endsWith('MediaFiles.driver')) {
        return MediaFiles
      }
      if (
        id.endsWith('markdown-export') ||
        id.endsWith('markdown-pdf') ||
        id.endsWith('share-capture-window') ||
        id.endsWith('share-image-split') ||
        id.endsWith('portable') ||
        id.endsWith('utils/logger')
      ) {
        return hosts
      }
      throw new Error(`Unexpected native supplier dependency ${id}`)
    },
    hosts.process,
    hosts.clock
  ).filesSupplierLayer

const runNativeFile = (hosts, method, args) =>
  Effect.runPromise(
    Effect.flatMap(Files, (service) =>
      method === 'readClipboardFilePaths'
        ? service.readClipboardFilePaths
        : service[method](...args)
    ).pipe(Effect.provide(nativeFiles(hosts)), Effect.mapError(unwrapFileFailure))
  ).catch((thrown) => {
    assert.deepEqual(
      { rejected: true, thrown },
      { rejected: false },
      'native operation must retain the successful git-base outcome'
    )
  })

for (const method of [
  'openFile',
  'openFileLocation',
  'fileExists',
  'deleteFile',
  'copyFileToClipboard'
]) {
  it(`Files native ${method} retains weak stat observations and raw provider throws`, async () => {
    for (const mode of ['missing', 'file', 'directory', 'method-throw']) {
      for (const value of [undefined, null, false, 0, Number.NaN, '', true, 1, 'yes']) {
        // Only successful weak scalar observations and the original thrown
        // object are in this matrix; engine errors from invalid stats are not.
        if (
          mode === 'missing' &&
          (method === 'copyFileToClipboard' ||
            Boolean(value) ||
            ((method === 'openFileLocation' || method === 'fileExists') && value != null))
        ) {
          continue
        }
        const traces = [[], []]
        const sentinel = Object.create(null)
        const result = []
        for (let side = 0; side < 2; side++) {
          const trace = traces[side]
          const env = setup(true, method, 'success', 'linux', trace, sentinel, {})
          env.hosts.fs.stat = function (target) {
            assert.equal(this, env.hosts.fs)
            trace.push(['stat', target])
            return Promise.resolve(
              mode === 'missing'
                ? value
                : {
                    isFile() {
                      trace.push(['isFile'])
                      if (mode === 'method-throw') {
                        throw sentinel
                      }
                      return mode === 'file' ? value : false
                    },
                    isDirectory() {
                      trace.push(['isDirectory'])
                      return mode === 'directory' ? value : false
                    }
                  }
            )
          }
          const args = ['/fixture/item', true]
          result.push(
            side === 0
              ? await env.service[method](context, ...args)
              : await runNativeFile(env.hosts, method, args)
          )
        }
        assert.deepEqual(result[1], result[0], `${mode}/${String(value)}`)
        assert.deepEqual(traces[1], traces[0], `${mode}/${String(value)}`)
      }
    }
  })
}

for (const method of ['openFile', 'openFileLocation']) {
  it(`Files native ${method} retains shell success truthiness`, async () => {
    for (const value of [undefined, null, false, 0, Number.NaN, '', true, 1, 'denied']) {
      const traces = [[], []]
      const results = []
      for (let side = 0; side < 2; side++) {
        const trace = traces[side]
        const env = setup(true, method, 'directory', 'linux', trace, {}, {})
        env.hosts.shell.openPath = function (target) {
          assert.equal(this, env.hosts.shell)
          trace.push(['openPath', target])
          return Promise.resolve(value)
        }
        results.push(
          side === 0
            ? await env.service[method](context, '/fixture/item')
            : await runNativeFile(env.hosts, method, ['/fixture/item'])
        )
      }
      assert.equal(results[1], results[0], String(value))
      assert.deepEqual(traces[1], traces[0], String(value))
    }
  })
}

it('Files native supplier retains dialog, capture image array and result reference topology', async () => {
  for (const method of ['selectMediaFiles', 'saveSplitShareImage', 'saveMarkdownPdf']) {
    const shared = {
      open: { canceled: false, filePaths: ['/fixture/export', '/fixture/second'] },
      save: { canceled: false, filePath: '/fixture/export' },
      window: {},
      images: [Buffer.from([1]), Buffer.from([2])],
      parts: Object.assign(Object.create(null), { path: '/fixture/parts', count: 2 })
    }
    const payload = { kind: 'prompt', markdown: 'body', promptTitle: 'title', tagline: 'tag' }
    const input = { ...options, payload }
    const traces = [[], []]
    const results = []
    for (let side = 0; side < 2; side++) {
      const trace = traces[side]
      const env = setup(true, method, 'success', 'linux', trace, {}, shared)
      env.hosts.captureShareCardPages = function (...args) {
        assert.equal(this, undefined)
        assert.equal(args[0], payload)
        trace.push(['capture', ...args])
        return Promise.resolve(shared.images)
      }
      env.hosts.writeMarkdownPdf = function (target, supplied) {
        assert.equal(this, undefined)
        assert.equal(supplied, input)
        assert.equal(Object.hasOwn(supplied, 'threadId'), true)
        trace.push(['pdf', target, supplied])
        return Promise.resolve()
      }
      // Rebuild base after replacing bare function imports; the native supplier
      // is likewise loaded after the same provider functions are installed.
      const service = load(
        original,
        (id) => {
          if (id === 'node:fs/promises') {
            return env.hosts.fs
          }
          if (id === 'node:os') {
            return env.hosts.os
          }
          if (id === 'node:path') {
            return paths
          }
          if (id === 'node:url') {
            return env.hosts
          }
          if (id === 'node:child_process') {
            return { execSync: env.hosts.execSync, execFile: unavailable }
          }
          if (id === 'node:util') {
            return { promisify: () => env.hosts.execFileAsync }
          }
          if (id === 'electron' || id === '@vidbee/ui/lib/url-kind') {
            return env.hosts
          }
          if (id === 'electron-ipc-decorator') {
            return {
              IpcService: class {},
              IpcMethod: () => (_target, _key, descriptor) => descriptor
            }
          }
          if (id.endsWith('Files.entry')) {
            return {
              bindFiles() {},
              IpcMethod: () => (_target, _key, descriptor) => descriptor
            }
          }
          if (id.endsWith('LocalMediaDialog.model')) {
            return { mediaFileDialogFilters }
          }
          if (
            id.endsWith('markdown-export') ||
            id.endsWith('markdown-pdf') ||
            id.endsWith('share-capture-window') ||
            id.endsWith('share-image-split') ||
            id.endsWith('portable') ||
            id.endsWith('utils/logger')
          ) {
            return env.hosts
          }
          throw new Error(`Unexpected topology dependency ${id}`)
        },
        env.hosts.process,
        env.hosts.clock
      ).FileSystemService
      const args = method === 'selectMediaFiles' ? [] : [input]
      results.push(
        side === 0
          ? await new service()[method](context, ...args)
          : await (method === 'selectMediaFiles'
              ? Effect.runPromise(
                  Effect.flatMap(Files, (files) => files.selectMediaFiles).pipe(
                    Effect.provide(nativeFiles(env.hosts))
                  )
                )
              : runNativeFile(env.hosts, method, args))
      )
      if (method === 'selectMediaFiles') {
        assert.equal(results[side], shared.open.filePaths)
      }
      if (method === 'saveSplitShareImage') {
        assert.equal(results[side], shared.parts)
      }
    }
    assert.deepEqual(results[1], results[0])
    assert.equal(Object.getPrototypeOf(results[1]), Object.getPrototypeOf(results[0]))
    assert.deepEqual(traces[1], traces[0])
  }
})

// Owner-approved addition (PLAN.md amendments 2026-12-06): the git base has no saveImageCopy,
// so the candidate legacy entry and the native owner are compared with each other.
it('Files saveImageCopy legacy entry and native owner agree on outcomes and host order', async () => {
  const options = { sourcePath: '/fixture/photo.jpg', extension: 'jpg' }
  const taken = Object.assign(new Error('taken'), { code: 'EEXIST' })
  for (const [mode, sentinel, expected] of [
    ['success', new Error('success'), { path: '/fixture/photo-edited.jpg' }],
    ['absent', new Error('absent'), null],
    // Every name is taken: the loop moves through all of them and gives up.
    ['writeFile-reject', taken, null]
  ]) {
    const traces = [[], []]
    const results = []
    for (let side = 0; side < 2; side++) {
      const env = setup('guarded', 'saveImageCopy', mode, 'linux', traces[side], sentinel, {
        window: {}
      })
      // The copy-name loop awaits up to 999 writes, beyond observe's microtask budget.
      results.push(
        await (side === 0
          ? env.service.saveImageCopy(context, { ...options, data: new Uint8Array([1, 2]).buffer })
          : runNativeFile(env.hosts, 'saveImageCopy', [
              { ...options, data: new Uint8Array([1, 2]) }
            ]))
      )
    }
    assert.deepEqual(results[0], expected, mode)
    assert.deepEqual(results[1], results[0], mode)
    assert.deepEqual(traces[1], traces[0], mode)
  }
  const refused = setup('guarded', 'saveImageCopy', 'success', 'linux', [], new Error('x'), {})
  assert.equal(
    await refused.service.saveImageCopy(context, {
      sourcePath: '/fixture/photo.jpg',
      extension: 'png/../../outside',
      data: new Uint8Array([1]).buffer
    }),
    null
  )
})

for (const method of ['saveTextFile', 'saveMarkdownPdf', 'saveBinaryFile']) {
  it(`Files native ${method} preserves weak save-dialog cancellation`, async () => {
    for (const value of [undefined, null, false, 0, Number.NaN, '']) {
      const traces = [[], []]
      const results = []
      const shared = { save: { canceled: false, filePath: value }, window: {} }
      for (let side = 0; side < 2; side++) {
        const env = setup(true, method, 'success', 'linux', traces[side], {}, shared)
        results.push(
          side === 0
            ? await env.service[method](context, options)
            : await runNativeFile(env.hosts, method, [options])
        )
      }
      assert.equal(results[1], results[0], String(value))
      assert.deepEqual(traces[1], traces[0], String(value))
    }
  })
}

it('Files native split export preserves weak first-directory cancellation', async () => {
  for (const value of [undefined, null, false, 0, Number.NaN, '']) {
    const shared = { open: { canceled: false, filePaths: [value] } }
    const traces = [[], []]
    const results = []
    for (let side = 0; side < 2; side++) {
      const env = setup(true, 'saveSplitShareImage', 'success', 'linux', traces[side], {}, shared)
      results.push(
        side === 0
          ? await env.service.saveSplitShareImage(context, options)
          : await runNativeFile(env.hosts, 'saveSplitShareImage', [options])
      )
    }
    assert.equal(results[1], results[0], String(value))
    assert.deepEqual(traces[1], traces[0], String(value))
  }
})

it('Files native save dialog preserves short-circuit getter order and read count', async () => {
  for (const canceled of [false, true]) {
    for (const method of ['saveTextFile', 'saveMarkdownPdf', 'saveBinaryFile']) {
      const traces = [[], []]
      const results = []
      for (let side = 0; side < 2; side++) {
        const trace = traces[side]
        const shared = {
          window: {},
          save: {
            get canceled() {
              trace.push(['canceled-read'])
              return canceled
            },
            get filePath() {
              trace.push(['filePath-read'])
              return '/fixture/export'
            }
          }
        }
        const env = setup(true, method, 'success', 'linux', trace, {}, shared)
        results.push(
          side === 0
            ? await env.service[method](context, options)
            : await runNativeFile(env.hosts, method, [options])
        )
      }
      assert.deepEqual(results[1], results[0])
      assert.deepEqual(traces[1], traces[0])
    }
  }
})

for (const method of ['openFile', 'openFileLocation', 'fileExists', 'deleteFile']) {
  it(`Files native ${method} distinguishes synchronous stat failure from rejected stat`, async () => {
    for (const mode of ['stat-throw', 'stat-reject']) {
      const traces = [[], []]
      const results = []
      const original = Object.assign(new Error('stat failure'), { code: 'ENOENT' })
      for (let side = 0; side < 2; side++) {
        const env = setup(true, method, mode, 'linux', traces[side], original, {})
        results.push(
          side === 0
            ? await env.service[method](context, '/fixture/item', true)
            : await runNativeFile(env.hosts, method, ['/fixture/item', true])
        )
      }
      assert.deepEqual(results[1], results[0], mode)
      assert.deepEqual(traces[1], traces[0], mode)
    }
  })
}

it('Files native delete distinguishes synchronous unlink/rmdir failure from rejected missing-file cleanup', async () => {
  for (const operation of ['unlink', 'rmdir']) {
    for (const failure of ['throw', 'reject']) {
      const traces = [[], []]
      const results = []
      const original = Object.assign(new Error('cleanup failure'), { code: 'ENOENT' })
      for (let side = 0; side < 2; side++) {
        const trace = traces[side]
        const env = setup(
          true,
          'deleteFile',
          operation === 'rmdir' ? 'directory' : 'success',
          'linux',
          trace,
          original,
          {}
        )
        env.hosts.fs[operation] = function (target) {
          assert.equal(this, env.hosts.fs)
          trace.push([operation, target])
          if (failure === 'throw') {
            throw original
          }
          return Promise.reject(original)
        }
        results.push(
          side === 0
            ? await env.service.deleteFile(context, '/fixture/item', true)
            : await runNativeFile(env.hosts, 'deleteFile', ['/fixture/item', true])
        )
      }
      assert.equal(results[1], results[0], `${operation}/${failure}`)
      assert.deepEqual(traces[1], traces[0], `${operation}/${failure}`)
    }
  }
})

it('Files native share retains weak filename fallback and raw menu failures', async () => {
  for (const fileName of [undefined, null, false, 0, Number.NaN, '', '名<>.png']) {
    for (const mode of [
      'success',
      'writeFile-throw',
      'writeFile-reject',
      'popup-throw',
      'no-focus'
    ]) {
      const traces = [[], []]
      const results = []
      const sentinel = Object.create(null)
      const shared = { window: {} }
      for (const side of [0, 1]) {
        const env = setup(true, 'shareFile', mode, 'darwin', traces[side], sentinel, shared)
        const input = { fileName, data: options.data }
        results.push(
          side === 0
            ? await env.service.shareFile(context, input)
            : await runNativeFile(env.hosts, 'shareFile', [
                { fileName, data: new Uint8Array(input.data) }
              ])
        )
      }
      assert.deepEqual(traces[1], traces[0], `${String(fileName)}/${mode}`)
      assert.deepEqual(results[1], results[0])
    }
  }
})

it('Files native notification click retains weak stat and shell observations and continuation failures', async () => {
  const cases = [
    ...[undefined, null, false, 0, Number.NaN, '', true, 1, 'error'].map((value) => ({
      kind: 'shell',
      value
    })),
    ...[undefined, null].map((value) => ({ kind: 'stat', value })),
    ...[false, 0, '', true, 1, 'file'].map((value) => ({ kind: 'isFile', value })),
    ...['iterator-success', 'iterator-open-throw', 'iterator-next-throw'].map((kind) => ({ kind })),
    ...['stat-throw', 'stat-reject', 'openPath-throw', 'openPath-reject', 'isFile-throw'].map(
      (kind) => ({ kind })
    )
  ]
  for (const scenario of cases) {
    const traces = [[], []]
    const results = []
    const sentinel = Object.create(null)
    const returnError = Object.create(null)
    for (const side of [0, 1]) {
      const trace = traces[side]
      const env = setup(true, '', 'success', 'linux', trace, sentinel, {})
      env.hosts.fs.stat = function (target) {
        assert.equal(this, env.hosts.fs)
        trace.push(['stat', target])
        if (scenario.kind === 'stat-throw') {
          throw sentinel
        }
        if (scenario.kind === 'stat-reject') {
          return Promise.reject(sentinel)
        }
        return Promise.resolve(
          scenario.kind === 'stat'
            ? scenario.value
            : {
                isFile() {
                  trace.push(['isFile'])
                  if (scenario.kind === 'isFile-throw') {
                    throw sentinel
                  }
                  return scenario.kind === 'isFile' ? scenario.value : true
                }
              }
        )
      }
      env.hosts.shell.openPath = function (target) {
        assert.equal(this, env.hosts.shell)
        trace.push(['openPath', target])
        if (scenario.kind === 'openPath-throw' || scenario.kind === 'iterator-open-throw') {
          throw sentinel
        }
        if (scenario.kind === 'openPath-reject') {
          return Promise.reject(sentinel)
        }
        return Promise.resolve(scenario.kind === 'shell' ? scenario.value : '')
      }
      let pending
      const record = (promise) => {
        pending = promise.then(
          (value) => ({ value }),
          (thrown) => ({ thrown })
        )
        return promise
      }
      const filePaths = ['/fixture/before']
      if (scenario.kind.startsWith('iterator-')) {
        let position = 0
        const iterator = {
          get next() {
            trace.push(['next-get'])
            return function () {
              assert.equal(this, iterator)
              trace.push(['next', position])
              if (scenario.kind === 'iterator-next-throw') {
                throw sentinel
              }
              return position++ === 0 ? { done: false, value: filePaths[0] } : { done: true }
            }
          },
          return() {
            assert.equal(this, iterator)
            trace.push(['return'])
            throw returnError
          }
        }
        filePaths[Symbol.iterator] = function () {
          assert.equal(this, filePaths)
          trace.push(['iterator'])
          return iterator
        }
      }
      if (side === 0) {
        const open = env.service.openNotificationTarget
        env.service.openNotificationTarget = function (...args) {
          return record(open.apply(this, args))
        }
        assert.equal(
          env.service.showDownloadCompletedNotification(
            context,
            'title',
            'body',
            filePaths,
            '/fixture/download'
          ),
          true
        )
      } else {
        const effectApi = { ...Effect, runPromise: (effect) => record(Effect.runPromise(effect)) }
        assert.equal(
          await Effect.runPromise(
            Effect.flatMap(Files, (service) =>
              service.showDownloadCompletedNotification({
                title: 'title',
                body: 'body',
                filePaths,
                downloadPath: '/fixture/download'
              })
            ).pipe(Effect.provide(nativeFiles(env.hosts, effectApi)))
          ),
          true
        )
      }
      // The click observes the original mutable input array, including later edits.
      filePaths[0] = '/fixture/after'
      filePaths.push('/fixture/second')
      env.click()()
      assert.ok(pending, 'the actual Notification callback must execute its continuation')
      results.push(await pending)
      if ('thrown' in results[side]) {
        assert.ok(results[side].thrown === sentinel || results[side].thrown === returnError)
      }
    }
    assert.deepEqual(traces[1], traces[0], `${scenario.kind}/${String(scenario.value)}`)
    assert.deepEqual(results[1], results[0])
  }
})

for (const method of [
  'saveTextFile',
  'saveBinaryFile',
  'saveMarkdownPdf',
  'saveSplitShareImage',
  'shareFile'
]) {
  it(`Files native ${method} retains options getter order and raw failures`, async () => {
    const original = Object.create(null)
    for (const failing of [
      undefined,
      'defaultFileName',
      'content',
      'threadId',
      'thinkingLabel',
      'source',
      'data',
      'fileName',
      'payload',
      'imageCount'
    ]) {
      const traces = [[], []]
      const results = []
      const shared = {
        window: {},
        open: { canceled: false, filePaths: ['/fixture/export'] },
        save: { canceled: false, filePath: '/fixture/export' },
        images: [Buffer.from([1])],
        parts: Object.assign(Object.create(null), { path: '/fixture/parts', count: 1 })
      }
      let trace
      const payload = { kind: 'prompt', markdown: 'body', promptTitle: 'title', tagline: 'tag' }
      shared.payload = payload
      const input = new Proxy(
        { ...options, payload },
        {
          get(target, key, receiver) {
            trace.push(['option', key])
            if (key === failing) {
              throw original
            }
            return Reflect.get(target, key, receiver)
          }
        }
      )
      for (const side of [0, 1]) {
        trace = traces[side]
        const env = setup(true, method, 'success', 'darwin', trace, original, shared, input)
        if (side === 0) {
          try {
            results.push({ value: await env.service[method](context, input) })
          } catch (thrown) {
            results.push({ thrown })
          }
        } else {
          const exit = await Effect.runPromiseExit(
            Effect.flatMap(Files, (service) => service[method](input)).pipe(
              Effect.provide(nativeFiles(env.hosts))
            )
          )
          results.push(
            Exit.isSuccess(exit)
              ? { value: exit.value }
              : { thrown: unwrapFileFailure(Cause.squash(exit.cause)) }
          )
        }
      }
      assert.deepEqual(traces[1], traces[0], String(failing))
      assert.deepEqual(results[1], results[0], String(failing))
      if ('thrown' in results[0]) {
        assert.equal(results[1].thrown, original)
      }
    }
  })
}

it('Files native share preserves temp-path acquisition failure before the write recovery block', async () => {
  for (const stage of ['tmp', 'pid', 'now']) {
    const traces = [[], []]
    const results = []
    const original = Object.create(null)
    for (const side of [0, 1]) {
      const trace = traces[side]
      const env = setup(true, 'shareFile', 'success', 'darwin', trace, original, { window: {} })
      const fail = () => {
        trace.push(['prefix-failure', stage])
        throw original
      }
      if (stage === 'tmp') {
        env.hosts.os.tmpdir = fail
      } else if (stage === 'pid') {
        Object.defineProperty(env.hosts.process, 'pid', { get: fail })
      } else {
        env.hosts.clock.now = fail
      }
      if (side === 0) {
        try {
          results.push({ value: await env.service.shareFile(context, options) })
        } catch (thrown) {
          results.push({ thrown })
        }
      } else {
        const exit = await Effect.runPromiseExit(
          Effect.flatMap(Files, (service) => service.shareFile(options)).pipe(
            Effect.provide(nativeFiles(env.hosts))
          )
        )
        results.push(
          Exit.isSuccess(exit)
            ? { value: exit.value }
            : { thrown: unwrapFileFailure(Cause.squash(exit.cause)) }
        )
      }
    }
    assert.deepEqual(traces[1], traces[0], stage)
    assert.deepEqual(results[1], results[0], stage)
    assert.equal(results[1].thrown, original)
  }
})

for (const method of ['selectDirectory', 'selectFile', 'selectMediaFiles']) {
  it(`Files native ${method} preserves sparse and changing dialog provider references`, async () => {
    for (const changing of [false, true]) {
      const missing = Symbol('missing')
      for (const first of [missing, undefined, null, false, 0, '', '/fixture/file']) {
        for (const failing of [undefined, 'canceled', 'filePaths', 'length', 'index']) {
          const traces = [[], []]
          const results = []
          const failure = Object.create(null)
          let trace
          let reads
          const rawPaths = Object.create(null)
          Object.defineProperty(rawPaths, 'length', {
            get() {
              trace.push(['paths.length'])
              if (failing === 'length') {
                throw failure
              }
              return 1
            }
          })
          if (first !== missing) {
            Object.defineProperty(rawPaths, '0', {
              get() {
                trace.push(['paths.index'])
                if (failing === 'index') {
                  throw failure
                }
                return first
              }
            })
          }
          const replacementPaths = Object.assign(Object.create(null), { 0: first, length: 1 })
          const open = Object.create(null)
          Object.defineProperties(open, {
            canceled: {
              get() {
                trace.push(['dialog.canceled'])
                if (failing === 'canceled') {
                  throw failure
                }
                return false
              }
            },
            filePaths: {
              get() {
                trace.push(['dialog.filePaths', ++reads])
                if (failing === 'filePaths') {
                  throw failure
                }
                return reads === 1 || !changing ? rawPaths : replacementPaths
              }
            }
          })
          for (const side of [0, 1]) {
            trace = traces[side]
            reads = 0
            const env = setup(true, method, 'success', 'linux', trace, failure, {
              open,
              window: {}
            })
            if (side === 0) {
              try {
                results.push({ value: await env.service[method](context) })
              } catch (thrown) {
                results.push({ thrown })
              }
            } else {
              const exit = await Effect.runPromiseExit(
                Effect.flatMap(Files, (service) => service[method]).pipe(
                  Effect.provide(nativeFiles(env.hosts))
                )
              )
              results.push(
                Exit.isSuccess(exit)
                  ? { value: exit.value }
                  : { thrown: unwrapFileFailure(Cause.squash(exit.cause)) }
              )
            }
          }
          assert.deepEqual(traces[1], traces[0], `${String(first)} / ${failing}`)
          assert.deepEqual(results[1], results[0], `${String(first)} / ${failing}`)
          if ('thrown' in results[0]) {
            assert.equal(results[1].thrown, failure)
          } else if (method === 'selectMediaFiles') {
            assert.equal(results[1].value, changing ? replacementPaths : rawPaths)
            assert.equal(results[0].value, changing ? replacementPaths : rawPaths)
          }
        }
      }
    }
  })
}

it('Files native cookie validation retains resource cleanup and failure observation order', async () => {
  for (const stage of [
    'success',
    'open-throw',
    'open-reject',
    'read-throw',
    'read-reject',
    'close-throw',
    'close-reject',
    'code-getter',
    'code-throw',
    'log-throw',
    'read-close-throw',
    'bytes-getter'
  ]) {
    const traces = [[], []]
    const results = []
    const failure = Object.create(null)
    const secondary = Object.create(null)
    let trace
    Object.defineProperty(failure, 'code', {
      get() {
        trace.push(['failure.code'])
        if (stage === 'code-throw') {
          throw secondary
        }
        return 'EIO'
      }
    })
    for (const side of [0, 1]) {
      trace = traces[side]
      const env = setup(true, 'validateCookiesFile', 'success', 'linux', trace, failure, {})
      if (stage === 'log-throw') {
        env.hosts.scopedLoggers.system.error = (...args) => {
          trace.push(['error', ...args])
          throw secondary
        }
      }
      const handle = {
        read(buffer, ...args) {
          assert.equal(this, handle)
          trace.push(['read', buffer, ...args])
          if (stage === 'read-throw') {
            throw failure
          }
          if (
            ['read-reject', 'code-getter', 'code-throw', 'log-throw', 'read-close-throw'].includes(
              stage
            )
          ) {
            return Promise.reject(failure)
          }
          const sample = Buffer.from('# Netscape HTTP Cookie File')
          sample.copy(buffer)
          return Promise.resolve(
            Object.defineProperty({}, 'bytesRead', {
              get() {
                trace.push(['bytesRead'])
                if (stage === 'bytes-getter') {
                  throw failure
                }
                return sample.length
              }
            })
          )
        },
        close() {
          assert.equal(this, handle)
          trace.push(['close'])
          if (stage === 'read-close-throw') {
            throw secondary
          }
          if (stage === 'close-throw') {
            throw failure
          }
          return stage === 'close-reject' ? Promise.reject(failure) : Promise.resolve()
        }
      }
      env.hosts.fs.open = function (...args) {
        assert.equal(this, env.hosts.fs)
        trace.push(['open', ...args])
        if (stage === 'open-throw') {
          throw failure
        }
        return stage === 'open-reject' ? Promise.reject(failure) : Promise.resolve(handle)
      }
      if (side === 0) {
        try {
          results.push({
            value: await env.service.validateCookiesFile(context, '/fixture/cookies.txt')
          })
        } catch (thrown) {
          results.push({ thrown })
        }
      } else {
        const exit = await Effect.runPromiseExit(
          Effect.flatMap(Files, (service) =>
            service.validateCookiesFile('/fixture/cookies.txt')
          ).pipe(Effect.provide(nativeFiles(env.hosts)))
        )
        results.push(
          Exit.isSuccess(exit)
            ? { value: exit.value }
            : { thrown: unwrapFileFailure(Cause.squash(exit.cause)) }
        )
      }
    }
    assert.deepEqual(traces[1], traces[0], stage)
    if ('thrown' in results[0]) {
      assert.equal(results[1].thrown, results[0].thrown, stage)
      assert.equal([failure, secondary].includes(results[1].thrown), true, stage)
    } else {
      assert.deepEqual(results[1], results[0], stage)
    }
  }
})

for (const heldAt of ['open', 'read']) {
  it(`Files native cookie validation retains cleanup after cancellation during ${heldAt}`, async () => {
    const traces = [[], []]
    for (const side of [0, 1]) {
      const trace = traces[side]
      const reached = Promise.withResolvers()
      const held = Promise.withResolvers()
      const env = setup(true, 'validateCookiesFile', 'success', 'linux', trace, {}, {})
      const handle = {
        read(buffer, ...args) {
          assert.equal(this, handle)
          trace.push(['read', buffer, ...args])
          Buffer.from('# Netscape HTTP Cookie File').copy(buffer)
          if (heldAt === 'read') {
            reached.resolve()
            return held.promise
          }
          return Promise.resolve({ bytesRead: 27 })
        },
        close() {
          assert.equal(this, handle)
          trace.push(['close'])
          return Promise.resolve()
        }
      }
      env.hosts.fs.open = function (...args) {
        assert.equal(this, env.hosts.fs)
        trace.push(['open', ...args])
        if (heldAt === 'open') {
          reached.resolve()
          return held.promise
        }
        return Promise.resolve(handle)
      }
      let completion
      let interrupted
      if (side === 0) {
        completion = env.service.validateCookiesFile(context, '/fixture/cookies.txt')
      } else {
        const fiber = Effect.runFork(
          Effect.flatMap(Files, (service) =>
            service.validateCookiesFile('/fixture/cookies.txt')
          ).pipe(Effect.provide(nativeFiles(env.hosts)))
        )
        completion = Effect.runPromise(Fiber.await(fiber))
        await reached.promise
        interrupted = Effect.runPromise(Fiber.interrupt(fiber))
      }
      await reached.promise
      held.resolve(heldAt === 'open' ? handle : { bytesRead: 27 })
      await completion
      await interrupted
      // All providers above settle through native promises, without external I/O.
      // Drain their completed reactions before observing eventual cleanup after cancellation.
      await new Promise((resolve) => setImmediate(resolve))
    }
    assert.deepEqual(traces[1], traces[0])
  })
}

it('Files native clipboard paths match git-base parsing and URL recovery', async () => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    for (const raw of ['', '  \r\n ', ' FILE:///tmp/a \r\n plain \n\nfile:///tmp/b ', 'file:bad']) {
      for (const mode of ['success', 'clipboard.read-throw', 'fileURLToPath-throw']) {
        const traces = [[], []]
        const results = []
        const sentinel = new Error('clipboard provider failure')
        for (const side of [0, 1]) {
          const env = setup(
            true,
            'readClipboardFilePaths',
            mode,
            platform,
            traces[side],
            sentinel,
            {}
          )
          env.hosts.clipboard.read = (format) => {
            traces[side].push(['clipboard.read', format])
            if (mode === 'clipboard.read-throw') {
              throw sentinel
            }
            return raw
          }
          results.push(
            side === 0
              ? env.service.readClipboardFilePaths(context)
              : await runNativeFile(env.hosts, 'readClipboardFilePaths', [])
          )
        }
        assert.deepEqual(results[1], results[0], `${platform}/${raw}/${mode}`)
        assert.deepEqual(traces[1], traces[0], `${platform}/${raw}/${mode}`)
      }
    }
  }
})

it('Files deletion missing result retains omitted, undefined and explicit flags against git base', async () => {
  for (const flagArgs of [[], [undefined], [false], [true], [null], [0], ['']]) {
    const traces = [[], [], []]
    const results = []
    const sentinel = Object.assign(new Error('missing'), { code: 'ENOENT' })
    for (const side of [0, 1, 2]) {
      const env = setup(
        side === 1 ? 'guarded' : true,
        'deleteFile',
        'stat-reject',
        'linux',
        traces[side],
        sentinel,
        {}
      )
      results.push(
        side === 2
          ? await runNativeFile(env.hosts, 'deleteFile', ['/fixture/file', ...flagArgs])
          : await env.service.deleteFile(context, '/fixture/file', ...flagArgs)
      )
    }
    assert.deepEqual(results[1], results[0])
    assert.deepEqual(results[2], results[0])
    assert.deepEqual(traces[1], traces[0])
    assert.deepEqual(traces[2], traces[0])
  }
})
