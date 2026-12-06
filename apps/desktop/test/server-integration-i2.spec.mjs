import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import * as Stream from 'effect/Stream'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import { createStore } from 'jotai'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service.ts'
import { downloadRecipientDelivery } from '../src/main/ipc/DownloadsDelivery.service.ts'
import { makeBoundRendererDownloadClients } from '../src/renderer/src/hooks/renderer-download-clients.ts'
import {
  makeCaptureRendererBinding,
  makeVisibleRendererBinding
} from '../src/renderer/src/legacy/RendererBinding.entry.ts'
import { makeRendererListeners } from '../src/renderer/src/runtime/RendererBinding.driver.ts'
import {
  bindRendererDownloads,
  ledgerIfBridged
} from '../src/renderer/src/store/download-ledger-bridge.ts'
import {
  cookiesIfBridged,
  metadataIfBridged
} from '../src/renderer/src/store/RendererBinding.atoms.ts'
import { makeThumbnailSupplierOracle } from './LegacyBoundaryOracle.driver.ts'
import { holdDocumentTasks } from './LegacyRejectionTest.driver.ts'

const names = [
  'download-removed',
  'download-queued',
  'download-updated',
  'download-started',
  'download-progress',
  'download-log',
  'download-completed',
  'download-error',
  'download-cancelled'
]

for (let failAt = 0; failAt <= names.length; failAt++) {
  it(`Watch installation owns every acquired release, registration step ${failAt}`, async () => {
    const trace = []
    const listeners = new Map()
    const registered = []
    let coalescer = 0
    const streams = makeDownloadsStreams({
      epoch: 'epoch',
      coalesce: () => {
        const name = coalescer++ === 0 ? 'progress' : 'log'
        return { dispose: () => trace.push(name), clear() {}, flush() {}, push() {} }
      },
      server: {
        requestLease: () => Effect.succeed({ request: { session: 'document', client: 1 } }),
        ownSubscription: (_headers, sub) => Effect.sync(() => registered.push(sub.registered))
      }
    })
    const fiber = Effect.runFork(
      Effect.scoped(
        streams
          .watch({}, (name, listener) => {
            const index = names.indexOf(name)
            if (index === failAt) {
              throw new Error(`registration ${index}`)
            }
            listeners.set(name, listener)
            return () => {
              trace.push(name)
              listeners.delete(name)
            }
          })
          .pipe(Stream.runDrain)
      ),
      { scheduler: new Scheduler.MixedScheduler('sync') }
    )
    fiber.currentDispatcher.flush()
    if (failAt < names.length) {
      const exit = await Effect.runPromise(Fiber.await(fiber))
      expect(Exit.isFailure(exit)).toBe(true)
      expect(registered).toEqual([])
    } else {
      expect(registered).toHaveLength(1)
      expect(listeners.size).toBe(9)
      await Effect.runPromise(Fiber.interrupt(fiber))
    }
    expect(listeners.size).toBe(0)
    expect(trace).toEqual(['progress', 'log', ...names.slice(0, failAt)])
  })
}

import { CapabilityRpcs } from '../src/main/ipc/CapabilityRpc.layer.ts'
import { allowsCaptureProcedure } from '../src/main/ipc/RegistrationPolicy.model.ts'
import { DesktopRpcs } from '../src/shared/Desktop.rpc.ts'
import { DownloadsRpcs } from '../src/shared/Downloads.rpc.ts'
import { FoundationRpcs } from '../src/shared/Foundation.rpc.ts'

it('classifies every role and declared procedure, including unknown tags', () => {
  for (const role of ['visible', 'capture']) {
    for (const tag of [
      ...DesktopRpcs.merge(DownloadsRpcs, CapabilityRpcs).requests.keys(),
      'Unknown.Tag'
    ]) {
      const capture = [
        'ShareCapture.Watch',
        'ShareCapture.WatchMermaid',
        'ShareCapture.Ready'
      ].includes(tag)
      const expected =
        role === 'capture'
          ? capture ||
            [
              'App.GetPlatform',
              'App.GetVersion',
              'Settings.WatchChanged',
              'Settings.Get',
              'Settings.GetAll'
            ].includes(tag)
          : !capture
      expect(allowsCaptureProcedure(role, tag), `${role}/${tag}`).toBe(expected)
      expect(allowsCaptureProcedure(tag)(role), `${role}/${tag}/curried`).toBe(expected)
    }
  }
})

import * as Deferred from 'effect/Deferred'
import * as Layer from 'effect/Layer'
import { DesktopApp } from '../src/main/App.service.ts'
import { makeFoundationEvents } from '../src/main/FoundationEvents.service.ts'
import { runFoundationServer } from '../src/main/FoundationServer.entry.ts'
import { CaptureDelivery, PlayerDelivery } from '../src/main/ipc/CapabilityDelivery.service.ts'
import { makeCapabilityHandlers } from '../src/main/ipc/CapabilityRpc.layer.ts'
import { makeAdmission } from '../src/main/ipc/ElectronRpcAdmission.service.ts'
import { BrowserCookies } from '../src/main/lib/BrowserCookies.service.ts'
import { Downloads } from '../src/main/lib/Downloads.service.ts'
import { DownloadsDeeplinkHost } from '../src/main/lib/DownloadsDeeplinkHost.service.ts'
import { Files } from '../src/main/lib/Files.service.ts'
import { History } from '../src/main/lib/History.service.ts'
import { Player } from '../src/main/lib/Player.service.ts'
import { Thumbnail } from '../src/main/lib/Thumbnail.service.ts'
import { makeOperations } from '../src/main/runtime/ApplicationOperations.layer.ts'
import { ApplicationOperations } from '../src/main/runtime/ApplicationOperations.service.ts'
import { DesktopSettings } from '../src/main/Settings.service.ts'
import { DesktopWindow } from '../src/main/Window.service.ts'
import { makeRetentionLedger } from '../src/renderer/src/transport/ElectronRpc.model.ts'
import { DesktopRpcConnection } from '../src/renderer/src/transport/ElectronRpcClient.layer.ts'

const nativeRequire = createRequire(import.meta.url)
const observedServerGroups = []
// The legacy connection methods exist before native capability RPC serving.
// Load that expected path and all relative helpers from the behavioral base;
// only its extension owner and decorator I/O boundary are supplied by the fixture.
const legacyCookieConnectionService = (connection) => {
  const modules = new Map()
  const load = (file) => {
    if (modules.has(file)) {
      return modules.get(file).exports
    }
    const source = execFileSync('git', ['show', `f28d553c:${file}`], { encoding: 'utf8' })
    const module = { exports: {} }
    modules.set(file, module)
    const code = transformSync(source, {
      loader: 'ts',
      format: 'cjs',
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }).code
    new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
      if (id === 'electron-ipc-decorator') {
        return { IpcService: class {}, IpcMethod: () => (_target, _key, descriptor) => descriptor }
      }
      if (id.endsWith('/extension-cookies')) {
        return {
          getExtensionCookieConnection: () => connection,
          setExtensionCookieSourceOrder: () => connection,
          removeExtensionCookieSource: () => connection
        }
      }
      if (id.startsWith('.')) {
        return load(
          `${path.posix.normalize(path.posix.join(path.posix.dirname(file), id.replace(/\.js$/, '')))}.ts`
        )
      }
      return nativeRequire(id)
    })
    return module.exports
  }
  const { BrowserCookiesService } = load(
    'apps/desktop/src/main/ipc/services/browser-cookies-service.ts'
  )
  return new BrowserCookiesService()
}

const baselineServer = (revision = '055ec782', groupOnly = false) => {
  const modules = new Map()
  const load = (file) => {
    if (modules.has(file)) {
      return modules.get(file).exports
    }
    const text = revision
      ? execFileSync('git', ['show', `${revision}:${file}`], { encoding: 'utf8' })
      : readFileSync(file, 'utf8')
    const code = transformSync(text, { loader: 'ts', format: 'cjs' }).code
    const module = { exports: {} }
    modules.set(file, module)
    new Function('module', 'exports', 'require', code)(module, module.exports, (id) =>
      id.startsWith('.')
        ? load(
            `${path.posix.normalize(path.posix.join(path.posix.dirname(file), id.replace(/\.js$/, '')))}.ts`
          )
        : id === 'effect/rpc/RpcServer'
          ? {
              ...nativeRequire(id),
              make: (group, options) => {
                observedServerGroups.push(group)
                return nativeRequire(id).make(group, options)
              }
            }
          : nativeRequire(id)
    )
    return module.exports
  }
  return groupOnly
    ? load('apps/desktop/src/shared/Desktop.rpc.ts').DesktopRpcs
    : load('apps/desktop/src/main/FoundationServer.entry.ts').runFoundationServer
}
const isolatedClientProtocol = () => {
  const clientFile = nativeRequire.resolve('effect/rpc/RpcClient')
  const isolated = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    transformSync(readFileSync(clientFile, 'utf8'), { loader: 'js', format: 'cjs' }).code
  )(isolated, isolated.exports, createRequire(clientFile))
  const protocolFile = path.resolve(
    'apps/desktop/src/renderer/src/transport/ElectronRpcClient.layer.ts'
  )
  const protocol = { exports: {} }
  const localRequire = createRequire(protocolFile)
  new Function(
    'module',
    'exports',
    'require',
    transformSync(readFileSync(protocolFile, 'utf8'), { loader: 'ts', format: 'cjs' }).code
  )(protocol, protocol.exports, (id) =>
    id === 'effect/rpc/RpcClient' ? isolated.exports : localRequire(id)
  )
  return protocol.exports.makeClientProtocol()
}
const shippingSamples = async () => {
  const file = path.resolve('apps/desktop/test/transport-corpus/Downloads.spec.mjs')
  const localRequire = createRequire(file)
  const source = readFileSync(file, 'utf8').replace(
    '  let count = 0',
    '  return cases;\n  let count = 0'
  )
  let result
  const module = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    transformSync(source, { loader: 'js', format: 'cjs' }).code
  )(module, module.exports, (id) =>
    id === '@effect/vitest'
      ? {
          it: (_name, run) => {
            result = run()
          }
        }
      : localRequire(id)
  )
  return await result
}
const loadComposition = (file, mocks) => {
  const module = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    transformSync(readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs' }).code
  )(module, module.exports, (id) => (Object.hasOwn(mocks, id) ? mocks[id] : nativeRequire(id)))
  return module.exports
}
// Use the real early installer, selector, and strict entry below foundation boot.
const installedCoalescers = () => {
  const registry = loadComposition(
    'apps/desktop/src/main/lib/legacy/IpcCoalescerActivationRegistry.ts',
    {}
  )
  const selected = []
  const entry = nativeRequire('../src/main/lib/legacy/IpcCoalescer.entry.ts')
  const selector = loadComposition('apps/desktop/src/main/lib/ipc-coalescer.ts', {
    './legacy/IpcCoalescerActivationRegistry': registry
  })
  loadComposition('apps/desktop/src/main/legacy/IpcCoalescerActivation.entry.ts', {
    '../lib/legacy/IpcCoalescerActivationRegistry': registry,
    '../lib/legacy/IpcCoalescer.entry': {
      createKeyedCoalescer: (options) => {
        selected.push(options)
        return entry.createKeyedCoalescer(options)
      }
    }
  })
  return { factory: selector.createKeyedCoalescer, selected }
}
// Load the actual four supplier adapters with only external/native owners replaced.
// No operation in this graph can reach the owner's filesystem or Electron process.
const nativeMediaSuppliers = () => {
  const calls = []
  const fail = (name) => () => {
    throw new Error(`Unexpected native fixture operation ${name}`)
  }
  const record =
    (name, result) =>
    (...args) => {
      calls.push([name, ...args])
      return result
    }
  const logger = { info: record('info'), warn: record('warn'), error: record('error') }
  const connection = {
    activeSourceId: undefined,
    browser: undefined,
    connected: true,
    lastSeenAt: undefined,
    sites: [],
    sources: [],
    retainedExtra: { ownUndefined: undefined, value: 7 }
  }
  const fs = {
    stat: record(
      'stat',
      Promise.resolve({ isDirectory: () => false, isFile: () => true, size: 1 })
    ),
    unlink: record('unlink', Promise.resolve()),
    rmdir: fail('rmdir'),
    readdir: fail('readdir'),
    writeFile: record('writeFile', Promise.resolve())
  }
  const os = { homedir: () => '/fixture/home', platform: () => 'linux' }
  const app = { getPath: record('getPath', '/fixture/user') }
  const thumbnailCache = { getThumbnailUrl: record('thumbnail', Promise.resolve('/thumbnail')) }
  const localPosterCache = { getPosterUrl: record('poster', Promise.resolve('/poster')) }
  const ffmpegManager = {
    ensureInitialized: record('initialize', Promise.resolve()),
    getPath: record('ffmpeg', 'ffmpeg')
  }
  const preparePlayableMedia = (...args) => {
    calls.push(['prepare', ...args])
    return Promise.resolve({
      mode: 'remux',
      playablePath: args[1] === '/weak' ? undefined : args[1]
    })
  }
  const menu = { setAppIconMenuState: record('menu') }
  const load = (file, mocks) => {
    const location = path.resolve(`apps/desktop/src/main/${file}`)
    const local = createRequire(location)
    const module = { exports: {} }
    new Function(
      'module',
      'exports',
      'require',
      transformSync(readFileSync(location, 'utf8'), {
        loader: 'ts',
        format: 'cjs'
      }).code
    )(module, module.exports, (id) => (Object.hasOwn(mocks, id) ? mocks[id] : local(id)))
    return module.exports
  }
  const playerMocks = {
    'node:fs': { existsSync: record('exists', true) },
    electron: { app },
    '../../../shared/utils/native-playable': {
      isNativelyPlayableAudio: record('nativeAudio', false)
    },
    '../../shared/utils/native-playable': { isNativelyPlayableAudio: record('nativeAudio', false) },
    '../../lib/app-icon-menu': menu,
    '../../lib/ffmpeg-manager': { ffmpegManager },
    '../../lib/playable-media': { preparePlayableMedia },
    '../../utils/logger': { scopedLoggers: { player: logger } },
    '../utils/logger': { scopedLoggers: { player: logger } },
    './ffmpeg-manager': { ffmpegManager },
    './playable-media': { preparePlayableMedia }
  }
  const playerHost = load('lib/player-host.ts', playerMocks)
  const playerSupplierLayer = load('ipc/legacy/PlayerSupplier.entry.ts', {
    ...playerMocks,
    '../../lib/player-host': playerHost
  }).playerSupplierLayer
  const thumbnailSupplierLayer = load('ipc/legacy/ThumbnailSupplier.entry.ts', {
    '../../lib/thumbnail-cache': { thumbnailCache },
    '../../lib/local-poster': { localPosterCache }
  }).thumbnailSupplierLayer
  const filesSupplierLayer = load('ipc/legacy/FilesSupplier.entry.ts', {
    'node:fs/promises': fs,
    'node:os': os,
    'node:child_process': { execFile: fail('execFile'), execSync: fail('execSync') },
    electron: {
      BrowserWindow: { getFocusedWindow: record('focused', null) },
      clipboard: { read: record('clipboard', '') },
      dialog: {
        showOpenDialog: record('showOpen', Promise.resolve({ canceled: true, filePaths: [] })),
        showSaveDialog: record('showSave', Promise.resolve({ canceled: true }))
      },
      shell: {
        openPath: record('openPath', Promise.resolve('')),
        openExternal: record('openExternal', Promise.resolve()),
        showItemInFolder: record('reveal')
      },
      Notification: { isSupported: record('notification-supported', false) },
      ShareMenu: fail('ShareMenu')
    },
    '../../lib/markdown-export': {
      markdownWithEmbeddedImages: record('embed', Promise.resolve('embedded')),
      writeMarkdownPdf: record('pdf', Promise.resolve())
    },
    '../../lib/markdown-pdf': {
      withVidBeeExportAttribution: record('attribute', 'attributed'),
      withVideoSourceLink: record('source', 'linked')
    },
    '../../lib/share-capture-window': { captureShareCardPages: fail('captureShare') },
    '../../lib/share-image-split': { saveSplitShareImageFiles: fail('saveParts') },
    '../../portable': {
      isPortableMode: true,
      getPortableDownloadsPath: () => '/fixture/downloads'
    },
    '../../utils/logger': { scopedLoggers: { system: logger } }
  }).filesSupplierLayer
  const browserCookiesSupplierLayer = load('ipc/legacy/BrowserCookiesSupplier.entry.ts', {
    'node:fs': {
      existsSync: record('cookie-exists', false),
      statSync: fail('cookie-stat'),
      readdirSync: fail('cookie-readdir')
    },
    'node:os': os,
    '../../lib/extension-cookies': {
      getExtensionCookieConnection: record('connection', connection),
      setExtensionCookieSourceOrder: record('order', connection),
      removeExtensionCookieSource: record('remove', connection),
      extensionCookieHealth: record('health', null)
    }
  }).browserCookiesSupplierLayer
  return {
    calls,
    connection,
    playerHost,
    layers: {
      filesSupplierLayer,
      browserCookiesSupplierLayer,
      playerSupplierLayer,
      thumbnailSupplierLayer
    }
  }
}
// Foundation owners remain fixture boundaries. The native variant supplies all
// four real media adapters/layers; boot, composition, admission and protocol stay real.
const bootedServer =
  (services, media = {}) =>
  (options) =>
    Effect.scoped(
      Effect.gen(function* () {
        const tracer = yield* Effect.tracer
        const owner = ManagedRuntime.make(
          Layer.merge(services, Layer.succeed(Tracer.Tracer, tracer))
        )
        owner.runSync(owner.contextEffect)
        let warmedReads = 0
        let disposals = 0
        let starts = 0
        const suppliers = loadComposition(
          'apps/desktop/src/main/ipc/legacy/CapabilitySuppliers.entry.ts',
          {
            '../CapabilityRpc.layer': { makeCapabilityHandlers },
            './HistorySupplier.entry': { historySupplierLayer: services },
            './FilesSupplier.entry': { filesSupplierLayer: media.filesSupplierLayer ?? services },
            './BrowserCookiesSupplier.entry': {
              browserCookiesSupplierLayer: media.browserCookiesSupplierLayer ?? services
            },
            './PlayerSupplier.entry': {
              playerSupplierLayer: media.playerSupplierLayer ?? services
            },
            './ThumbnailSupplier.entry': {
              thumbnailSupplierLayer: media.thumbnailSupplierLayer ?? services
            },
            './CapabilityDelivery.entry': { capabilityDeliveryLayer: services }
          }
        ).capabilitySuppliers
        const boot = loadComposition('apps/desktop/src/main/legacy/foundation-boot.ts', {
          electron: { ipcMain: {} },
          '../../shared/constants': { APP_PROTOCOL_SCHEME: 'vidbee://' },
          '../FoundationServer.entry': {
            runFoundationServer: (selected) => {
              starts++
              expect(selected.admission).toBe(options.admission)
              expect(selected.handlers.events).toBe(options.handlers.events)
              return runFoundationServer(selected)
            }
          },
          '../ipc/ElectronRpcServer.driver': {
            makeElectronWire: ({ authority }) => {
              expect(authority.allowsProcedure).toBe(allowsCaptureProcedure)
              return options.wire
            }
          },
          '../ipc/legacy/CapabilitySuppliers.entry': { capabilitySuppliers: suppliers },
          '../ipc/RegistrationPolicy.model': { allowsCaptureProcedure },
          '../lib/Downloads.layer': { layer: Layer.empty },
          '../lib/foundation-disposal': {
            registerFoundationDisposal: () => {
              disposals++
            }
          },
          '../lib/ipc-coalescer': { createKeyedCoalescer: options.coalesce },
          '../lib/legacy/DesktopMetadataHost.entry': { metadataLayer: Layer.empty },
          '../lib/legacy/DownloadsDeeplink.entry': { deeplinkHostLayer: Layer.empty },
          '../lib/legacy/DownloadsFacade.entry': { facadeHostLayer: Layer.empty },
          '../runtime/ApplicationOperations.service': { ApplicationOperations },
          './foundation-windows': { foundationWindowRole: () => 'visible' },
          './foundation-runtime': {
            foundationRuntime: {
              contextEffect: owner.contextEffect,
              runSync: (effect) => {
                warmedReads++
                return owner.runSync(effect)
              },
              runPromise: owner.runPromise,
              dispose: owner.dispose
            },
            foundationAdmission: options.admission,
            foundationEvents: options.handlers.events,
            nativeSettingsEffects: options.handlers.settingsNative,
            closeLegacyNativeAdmission() {},
            drainLegacyNative: Effect.void
          }
        })
        yield* Effect.addFinalizer(() => Effect.promise(boot.stopFoundationTransport))
        boot.startFoundationTransport()
        boot.startFoundationTransport()
        expect(starts).toBe(1)
        expect(warmedReads).toBe(1)
        expect(disposals).toBe(1)
        options.ready()
        return yield* Effect.never
      })
    )

let baselineReplies
for (const extra of ['baseline', false, 'foundation-only', true, 'booted', 'native']) {
  it(`real server composition shares its wire, codec, classifier and context (extra=${extra})`, async () => {
    const native = extra === 'native' ? nativeMediaSuppliers() : undefined
    const legacyCookies = native ? legacyCookieConnectionService(native.connection) : undefined
    const booted = extra === 'booted' || extra === 'native'
    const coalescers = booted ? installedCoalescers() : undefined
    const rawListeners = new Map()
    const spans = []
    const serverRequestSpans = []
    const tracer = Tracer.make({
      span(options) {
        spans.push(options.name)
        if (options.kind === 'server') {
          serverRequestSpans.push(options.name)
        }
        return new Tracer.NativeSpan(options)
      }
    })
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          let receiveMain = () => {
            throw new Error('missing server')
          }
          let receiveRenderer = () => {
            throw new Error('missing client')
          }
          let listeners = 0
          const classified = []
          const replies = []
          observedServerGroups.length = 0
          const runServer =
            extra === 'baseline'
              ? baselineServer()
              : extra === 'foundation-only'
                ? baselineServer(null)
                : runFoundationServer
          const ready = yield* Deferred.make()
          const admission = makeAdmission()
          admission.connectNow('window/1', 'window')
          const operations = yield* makeOperations(admission.operationAccount)
          const acceptedCohorts = []
          if (extra === 'native') {
            const accept = operations.accept
            operations.accept = (options) =>
              Effect.suspend(() => {
                acceptedCohorts.push(options.cohort)
                expect(options.cohort, 'accepted server work uses transport cohort').toBe(
                  'transport'
                )
                return accept(options)
              })
          }
          const failed = Effect.fail(
            nativeRequire('../src/main/lib/MediaFiles.driver.ts').carry(
              'fixture',
              new Error('fixture failure')
            )
          )
          const effectProperties = [
            'getVersion',
            'getPlatform',
            'getOsVersion',
            'getDownloaderStatus',
            'getYtDlpKernelStatus',
            'retryYtDlpKernelPreparation',
            'quit',
            'view',
            'reset',
            'freshLocale',
            'markWhatsNewSeen',
            'shouldPromptWhatsNew',
            'minimize',
            'maximize',
            'close',
            'isMaximized',
            'listFanslyProfiles',
            'listOnlyFansProfiles',
            'listSocialProfiles',
            'listInstagramProfiles',
            // Owner-approved addition (PLAN.md amendments 2026-12-05): an Effect-valued member.
            'listMappingJobs',
            'cancelAllDownloads',
            'getActiveDownloads',
            'getQueueStatus'
          ]
          const fake = new Proxy(
            {},
            {
              get: (_target, name) =>
                name === 'getPlatform'
                  ? Effect.succeed('fixture')
                  : name === 'getQueueStatus'
                    ? Effect.succeed({ active: 1, pending: 2 })
                    : effectProperties.includes(name)
                      ? failed
                      : () => failed
            }
          )
          const fixtureServices = Layer.mergeAll(
            Layer.succeed(DesktopApp, {
              forCall: () => fake
            }),
            Layer.succeed(DesktopSettings, { forCall: () => fake }),
            Layer.succeed(DesktopWindow, { forCall: () => fake }),
            Layer.succeed(ApplicationOperations, operations),
            Layer.succeed(
              Downloads,
              new Proxy(fake, {
                get: (target, name) =>
                  name === 'registerRaw'
                    ? (event, callback) => {
                        rawListeners.set(event, callback)
                        return () => {
                          rawListeners.delete(event)
                        }
                      }
                    : target[name]
              })
            ),
            Layer.succeed(DownloadsDeeplinkHost, { listen: () => () => {} }),
            Layer.succeed(History, {
              getHistoryCount: Effect.succeed({
                active: 0,
                completed: 1,
                error: 0,
                cancelled: 0,
                total: 1
              })
            }),
            Layer.succeed(Files, { fileExists: () => Effect.succeed(true) }),
            Layer.succeed(Thumbnail, { getThumbnailPath: () => Effect.succeed('/thumbnail') }),
            Layer.succeed(Player, {
              detach: Effect.void,
              attach: (input) =>
                Effect.succeed({
                  playablePath: input.filePath === '/weak' ? undefined : input.filePath
                })
            }),
            Layer.succeed(BrowserCookies, {
              getBrowserProfilePath: () => Effect.succeed('/profile')
            }),
            Layer.succeed(PlayerDelivery, { listen: () => () => {} }),
            Layer.succeed(CaptureDelivery, {
              listenCard: () => () => {},
              listenMermaid: () => () => {},
              ready: () => Effect.void
            })
          )
          const services = native
            ? Layer.mergeAll(fixtureServices, ...Object.values(native.layers))
            : fixtureServices
          const worker = yield* Effect.forkScoped(
            (booted ? bootedServer(services, native?.layers) : runServer)({
              ...(extra === true
                ? {
                    capabilities: (streams) =>
                      makeCapabilityHandlers(streams).pipe(Layer.provide(services))
                  }
                : {}),
              mountDownloads: extra !== 'foundation-only',
              coalesce:
                coalescers?.factory ??
                (() => ({ dispose() {}, clear() {}, flush() {}, push() {} })),
              handlers: {
                epoch: 'epoch',
                events: makeFoundationEvents(),
                settingsNative: () => {
                  throw new Error('not writing settings')
                }
              },
              admission,
              ready: () => Deferred.doneUnsafe(ready, Exit.void),
              wire: {
                authorize: (_session, tag) =>
                  Effect.sync(() => {
                    classified.push(tag)
                    return true
                  }),
                account: () => Effect.succeed('window'),
                listen: (receive) =>
                  Effect.sync(() => {
                    listeners++
                    receiveMain = receive
                  }),
                send: (_session, frame) => Effect.sync(() => receiveRenderer(frame))
              }
            }).pipe(
              Effect.provide(services),
              Effect.onError((cause) =>
                Effect.sync(() => Deferred.doneUnsafe(ready, Exit.failCause(cause)))
              )
            )
          )
          yield* Deferred.await(ready)
          if (extra === 'native') {
            // Close foundation operation admission while the actual server keeps listening.
            // Completion and History requests below retain all serialized-wire assertions.
            yield* operations.closeAdmission
          }
          const ledger = makeRetentionLedger()
          ledger.connect('window/1', 'window')
          const renderer = yield* isolatedClientProtocol().pipe(
            Effect.provideService(DesktopRpcConnection, {
              session: 'window/1',
              retention: ledger.document('window/1'),
              listen: (receive) =>
                Effect.sync(() => {
                  receiveRenderer = receive
                }),
              send: (frame) => Effect.sync(() => receiveMain(frame, 'window/1', 'window'))
            })
          )
          const client = yield* renderer.makeClient(
            DesktopRpcs.merge(DownloadsRpcs, CapabilityRpcs)
          )
          const foundationReply = yield* client['App.GetPlatform']()
          replies.push(foundationReply)
          expect(foundationReply).toEqual({ exit: { _tag: 'Success', value: 'fixture' }, cuts: [] })
          expect(serverRequestSpans).toContain('App.GetPlatform')
          if (extra === 'foundation-only') {
            expect(observedServerGroups).toHaveLength(1)
            expect([...observedServerGroups[0].requests.keys()]).toEqual([
              ...baselineServer('69cee14b', true).requests.keys()
            ])
            return
          }
          if (extra === true || booted) {
            for (const [tag, payload, expected] of [
              ['Downloads.GetQueueStatus', undefined, { active: 1, pending: 2 }],
              [
                'History.GetHistoryCount',
                undefined,
                { active: 0, completed: 1, error: 0, cancelled: 0, total: 1 }
              ],
              ['Files.FileExists', { filePath: '/clip' }, true],
              ['Thumbnail.GetThumbnailPath', { url: 'https://example.test' }, '/thumbnail'],
              ['Player.Attach', { input: { filePath: '/clip' } }, { playablePath: '/clip' }],
              ['Player.Detach', undefined, undefined],
              [
                'BrowserCookies.GetBrowserProfilePath',
                { browser: native ? 'none' : 'chrome' },
                native ? '' : '/profile'
              ]
            ]) {
              const response = yield* Effect.exit(client[tag](payload))
              expect(Exit.isSuccess(response), tag).toBe(true)
              if (Exit.isSuccess(response)) {
                expect(response.value).toEqual({
                  exit: { _tag: 'Success', value: expected },
                  cuts: []
                })
              }
            }
            const token = yield* Deferred.make()
            const capture = yield* Effect.forkScoped(
              client['ShareCapture.Watch']().pipe(
                Stream.runForEach((event) =>
                  Effect.sync(() => {
                    if (event._tag === 'Registered') {
                      Deferred.doneUnsafe(token, Exit.succeed(event.token))
                    }
                  })
                )
              )
            )
            expect((yield* Deferred.await(token)).family).toBe('capture-card')
            yield* Fiber.interrupt(capture)
            expect(classified).toEqual([
              'App.GetPlatform',
              'Downloads.GetQueueStatus',
              'History.GetHistoryCount',
              'Files.FileExists',
              'Thumbnail.GetThumbnailPath',
              'Player.Attach',
              'Player.Detach',
              'BrowserCookies.GetBrowserProfilePath',
              'ShareCapture.Watch'
            ])
            const refusedAttachment = yield* client['Player.Attach']({
              input: { filePath: '/weak' }
            })
            expect(refusedAttachment.exit._tag).toBe('Failure')
            expect(refusedAttachment.exit.error.operation).toBe('attach')
            expect(refusedAttachment.exit.error.kind).toBe('file')
            const recoveredAttachment = yield* client['Player.Attach']({
              input: { filePath: '/recovered' }
            })
            expect(recoveredAttachment).toEqual({
              exit: { _tag: 'Success', value: { playablePath: '/recovered' } },
              cuts: []
            })
            if (native) {
              // The first requests cross real adapters and reach these exact raw owners.
              expect(native.calls).toEqual([
                ['stat', '/clip'],
                ['thumbnail', 'https://example.test'],
                ['exists', '/clip'],
                ['nativeAudio', '/clip'],
                ['initialize'],
                ['ffmpeg'],
                ['getPath', 'userData'],
                ['prepare', 'ffmpeg', '/clip', { cacheDir: '/fixture/user/html5-preview' }],
                ['info', 'Prepared in-page media:', 'remux', '/clip'],
                ['exists', '/weak'],
                ['nativeAudio', '/weak'],
                ['initialize'],
                ['ffmpeg'],
                ['getPath', 'userData'],
                ['prepare', 'ffmpeg', '/weak', { cacheDir: '/fixture/user/html5-preview' }],
                ['info', 'Prepared in-page media:', 'remux', undefined],
                ['exists', '/recovered'],
                ['nativeAudio', '/recovered'],
                ['initialize'],
                ['ffmpeg'],
                ['getPath', 'userData'],
                ['prepare', 'ffmpeg', '/recovered', { cacheDir: '/fixture/user/html5-preview' }],
                ['info', 'Prepared in-page media:', 'remux', '/recovered']
              ])
              const calls = [
                ['Files.ReadClipboardFilePaths', undefined, []],
                ['Files.SelectDirectory', undefined, null],
                ['Files.SelectFile', undefined, null],
                ['Files.SelectMediaFiles', undefined, []],
                ['Files.GetDefaultDownloadPath', undefined, '/fixture/downloads'],
                ['Files.OpenMacFilesAndFoldersSettings', undefined, false],
                ['Files.OpenFileLocation', { filePath: '/clip' }, true],
                ['Files.OpenFile', { filePath: '/clip' }, true],
                ['Files.CopyFileToClipboard', { filePath: '' }, false],
                ['Files.DeleteFile', { filePath: '/clip' }, true],
                ['Files.OpenExternal', { url: 'https://example.test' }, true],
                [
                  'Files.ValidateCookiesFile',
                  { filePath: '' },
                  { valid: false, reason: 'not-found' }
                ],
                [
                  'Files.SaveTextFile',
                  { options: { content: 'text', defaultFileName: 'text.txt' } },
                  null
                ],
                [
                  'Files.SaveMarkdownPdf',
                  { options: { markdown: '# title', defaultFileName: 'text.pdf' } },
                  null
                ],
                [
                  'Files.SaveBinaryFile',
                  { options: { data: new Uint8Array([1, 2]), defaultFileName: 'image.png' } },
                  null
                ],
                // Owner-approved addition (PLAN.md amendments 2026-12-06): no source, so no write.
                [
                  'Files.SaveImageCopy',
                  { options: { data: new Uint8Array([1, 2]), sourcePath: '', extension: 'png' } },
                  null
                ],
                [
                  'Files.SaveSplitShareImage',
                  {
                    options: {
                      payload: { kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' },
                      defaultFileName: 'image.png'
                    }
                  },
                  null
                ],
                [
                  'Files.ShareFile',
                  { options: { data: new Uint8Array([1, 2]), fileName: 'image.png' } },
                  false
                ],
                [
                  'Files.ShowDownloadCompletedNotification',
                  {
                    title: 'title',
                    body: 'body',
                    filePaths: ['/clip'],
                    downloadPath: '/fixture/downloads'
                  },
                  false
                ],
                ['Thumbnail.GetLocalPoster', { request: { filePath: '/clip' } }, '/poster'],
                [
                  'Player.SyncIconMenu',
                  { state: { canNext: true, canPrevious: false, canToggle: true, playing: false } },
                  undefined
                ],
                ['BrowserCookies.ListInstalledBrowsers', undefined, []],
                [
                  'BrowserCookies.GetExtensionConnection',
                  undefined,
                  legacyCookies.getExtensionConnection({ sender: {} })
                ],
                [
                  'BrowserCookies.SetExtensionSourceOrder',
                  { sourceIds: ['one', 'two'] },
                  legacyCookies.setExtensionSourceOrder({ sender: {} }, ['one', 'two'])
                ],
                [
                  'BrowserCookies.RemoveExtensionSource',
                  { sourceId: 'one' },
                  legacyCookies.removeExtensionSource({ sender: {} }, 'one')
                ],
                [
                  'BrowserCookies.InspectCookieHealth',
                  { input: { browser: 'none', profile: '', cookiesPath: '' } },
                  nativeRequire('@vidbee/downloader-core/cookie-setup').unconfiguredCookieHealth()
                ],
                [
                  'BrowserCookies.ValidateBrowserProfilePath',
                  { browser: 'none', profilePath: '' },
                  { valid: false, reason: 'browserUnsupported' }
                ]
              ]
              for (const [tag, payload, expected] of calls) {
                const reply = yield* client[tag](payload)
                expect(reply, tag).toEqual({ exit: { _tag: 'Success', value: expected }, cuts: [] })
                if (expected === native.connection) {
                  expect(Reflect.ownKeys(reply.exit.value)).toEqual(Reflect.ownKeys(expected))
                }
              }
              // Native observations stay raw until the RPC completion boundary;
              // malformed provider results still fail before wire publication.
              native.connection.connected = 'weak'
              for (const [tag, payload, operation] of [
                ['BrowserCookies.GetExtensionConnection', undefined, 'getExtensionConnection'],
                [
                  'BrowserCookies.SetExtensionSourceOrder',
                  { sourceIds: ['one'] },
                  'setExtensionSourceOrder'
                ],
                [
                  'BrowserCookies.RemoveExtensionSource',
                  { sourceId: 'one' },
                  'removeExtensionSource'
                ]
              ]) {
                const refused = yield* client[tag](payload)
                expect(refused.exit._tag).toBe('Failure')
                expect(refused.exit.error.operation).toBe(operation)
                expect(refused.exit.error.kind).toBe('cookie')
                expect(refused.cuts).toEqual([])
              }
              native.connection.connected = true
              expect(yield* client['BrowserCookies.GetExtensionConnection']()).toEqual({
                exit: { _tag: 'Success', value: native.connection },
                cuts: []
              })
              const menuRegistered = yield* Deferred.make()
              const menuWatch = yield* Effect.forkScoped(
                client['Player.WatchIconMenu']().pipe(
                  Stream.runForEach((event) =>
                    Effect.sync(() => {
                      if (event._tag === 'Registered') {
                        Deferred.doneUnsafe(menuRegistered, Exit.succeed(event))
                      }
                    })
                  )
                )
              )
              expect((yield* Deferred.await(menuRegistered)).token.family).toBe('player-icon-menu')
              yield* Fiber.interrupt(menuWatch)
              // Every declared native media procedure has actually crossed the serialized wire.
              for (const tag of DesktopRpcs.requests.keys()) {
                if (
                  ['Files.', 'Thumbnail.', 'Player.', 'BrowserCookies.'].some((prefix) =>
                    tag.startsWith(prefix)
                  )
                ) {
                  expect(classified, tag).toContain(tag)
                }
              }
            }
            if (coalescers) {
              expect(coalescers.selected).toHaveLength(0)
              for (let subscription = 1; subscription <= 2; subscription++) {
                const registered = yield* Deferred.make()
                const completed = yield* Deferred.make()
                const events = []
                const watching = yield* Effect.forkScoped(
                  client['Downloads.Watch']().pipe(
                    Stream.runForEach((event) =>
                      Effect.sync(() => {
                        events.push(event)
                        if (event._tag === 'Registered') {
                          Deferred.doneUnsafe(registered, Exit.succeed(event))
                        }
                        if (event._tag === 'Observation' && event.value._tag === 'Completed') {
                          Deferred.doneUnsafe(completed, Exit.void)
                        }
                      })
                    )
                  )
                )
                const initial = yield* Deferred.await(registered)
                // Shipping boot feeds Watch from post-coalescer recipient sends.
                // The in-stream coalescer is no longer acquired for that path.
                expect(coalescers.selected).toHaveLength(0)
                expect(rawListeners.size).toBe(0)
                expect(subscription).toBeGreaterThan(0)
                downloadRecipientDelivery.publish('window', 'download:progress', {
                  id: 'movie',
                  progress: { percent: 0.2 }
                })
                downloadRecipientDelivery.publish('window', 'download:log', {
                  id: 'movie',
                  chunk: 'firstsecond'
                })
                downloadRecipientDelivery.publish('window', 'download:completed', 'movie')
                yield* Deferred.await(completed)
                expect(events).toEqual([
                  initial,
                  {
                    _tag: 'Observation',
                    token: initial.token,
                    epoch: initial.epoch,
                    sequence: 1,
                    value: { _tag: 'Progress', id: 'movie', progress: { percent: 0.2 } }
                  },
                  {
                    _tag: 'Observation',
                    token: initial.token,
                    epoch: initial.epoch,
                    sequence: 2,
                    value: { _tag: 'Log', id: 'movie', chunk: 'firstsecond' }
                  },
                  {
                    _tag: 'Observation',
                    token: initial.token,
                    epoch: initial.epoch,
                    sequence: 3,
                    value: { _tag: 'Completed', id: 'movie' }
                  }
                ])
                yield* Fiber.interrupt(watching)
                expect(rawListeners.size).toBe(0)
                // Closing the Watch removes its watcher. After a new publication,
                // a transcript send to this recipient is synchronous again.
                const sendsSynchronously = () => {
                  downloadRecipientDelivery.publish('window', 'download:started', 'movie')
                  let sent = false
                  downloadRecipientDelivery.afterObservations('window', () => {
                    sent = true
                  })
                  return sent
                }
                yield* Effect.promise(() => expect.poll(sendsSynchronously).toBe(true))
              }
            }
          } else {
            const unknownReply = yield* Effect.exit(
              client['Files.FileExists']({ filePath: '/clip' })
            )
            replies.push(unknownReply)
            expect(unknownReply._tag).toBe('Failure')
            expect(classified).toEqual(['App.GetPlatform', 'Files.FileExists'])
            const samples = yield* Effect.promise(shippingSamples)
            const tokens = {}
            const watchers = []
            for (const tag of [
              'Settings.WatchChanged',
              'App.WatchYtDlpKernelStatus',
              'App.WatchShowHome',
              'Downloads.WatchDeeplink',
              'Downloads.Watch'
            ]) {
              const latch = yield* Deferred.make()
              watchers.push(
                yield* Effect.forkScoped(
                  client[tag]().pipe(
                    Stream.runForEach((event) =>
                      Effect.sync(() => {
                        replies.push([tag, event])
                        if (event._tag === 'Registered') {
                          Deferred.doneUnsafe(latch, Exit.succeed(event.token))
                        }
                      })
                    ),
                    Effect.onError(() =>
                      Effect.sync(() =>
                        Deferred.doneUnsafe(latch, Exit.succeed({ _tag: 'StreamFailure' }))
                      )
                    )
                  )
                )
              )
              tokens[tag] = yield* Deferred.await(latch)
              expect(tokens[tag].family, tag).toBe(
                tag === 'Settings.WatchChanged'
                  ? 'settings'
                  : tag === 'App.WatchYtDlpKernelStatus'
                    ? 'kernel'
                    : tag === 'App.WatchShowHome'
                      ? 'home'
                      : 'downloads'
              )
            }
            const foundationPayloads = {
              'Settings.Get': { key: 'language', settings: tokens['Settings.WatchChanged'] },
              'Settings.GetAll': { settings: tokens['Settings.WatchChanged'] },
              'Settings.Set': { key: 'language', value: 'en' },
              'Settings.SetAll': { settings: [] },
              'App.GetYtDlpKernelStatus': { kernel: tokens['App.WatchYtDlpKernelStatus'] },
              'App.RetryYtDlpKernelPreparation': { kernel: tokens['App.WatchYtDlpKernelStatus'] },
              'App.ShowMessageBox': { options: { message: 'test' } },
              'App.GetSiteIcon': { domain: 'example.test' },
              'Window.CaptureShareCard': {
                payload: { kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' }
              },
              'Window.WriteShareImage': { data: new Uint8Array([1]) }
            }
            for (const tag of FoundationRpcs.merge(DownloadsRpcs).requests.keys()) {
              if (tag.includes('.Watch')) {
                continue
              }
              const payload =
                tag === 'Downloads.GetActiveDownloads'
                  ? { token: tokens['Downloads.Watch'] }
                  : tag.startsWith('Downloads.')
                    ? samples[tag][0]
                    : foundationPayloads[tag]
              const reply = yield* Effect.exit(client[tag](payload))
              replies.push([tag, reply])
              expect(classified, `server received ${tag}`).toContain(tag)
              if (tag === 'Downloads.GetQueueStatus') {
                expect(reply._tag).toBe('Success')
                expect(reply.value.exit.value).toEqual({ active: 1, pending: 2 })
              }
            }
            for (const watcher of watchers) {
              yield* Fiber.interrupt(watcher)
            }
          }
          if (extra === true || booted) {
            expect(classified).toContain('Files.FileExists')
            expect(serverRequestSpans).not.toContain('Files.FileExists')
            expect(serverRequestSpans).not.toContain('Downloads.GetQueueStatus')
          } else {
            for (const name of [
              'DownloadsStreams.owner',
              'DownloadsStreams.bindOptional',
              'Downloads.complete',
              'Downloads.run',
              'Downloads.GetActiveDownloads'
            ]) {
              expect(spans, `native RPC records ${name}`).toContain(name)
            }
          }
          if (extra === 'baseline') {
            baselineReplies = replies
          }
          if (extra === false) {
            // Owner-approved additions (PLAN.md amendments 2026-12-05): the baseline server
            // predates the profile-mapping job queue and dies on its two unknown tags. The
            // composed server answers them like every other fixture-failed Downloads call.
            const fixtureFailed = baselineReplies.find(
              (entry) =>
                Array.isArray(entry) && entry[0] === 'Downloads.CancelInstagramProfileMapping'
            )?.[1]
            expect(fixtureFailed).toMatchObject({
              _tag: 'Success',
              value: { exit: { _tag: 'Failure', error: { message: 'fixture failure' } }, cuts: [] }
            })
            expect(replies).toEqual(
              baselineReplies.map((entry) =>
                Array.isArray(entry) &&
                ['Downloads.ListMappingJobs', 'Downloads.CancelMappingJob'].includes(entry[0])
                  ? [entry[0], fixtureFailed]
                  : entry
              )
            )
          }
          if (extra === 'native') {
            expect(acceptedCohorts.length).toBeGreaterThan(0)
            expect(acceptedCohorts).toEqual(acceptedCohorts.map(() => 'transport'))
          }
          expect(listeners).toBe(1)
          expect(worker.pollUnsafe()).toBeUndefined()
          yield* operations.drain
        })
      ).pipe(Effect.timeout('10 seconds'), Effect.provideService(Tracer.Tracer, tracer))
    )
  }, 15_000)
}

import { makeElectronWire } from '../src/main/ipc/ElectronRpcServer.driver.ts'
import { LegacyOwnerRejection } from '../src/main/lib/LegacyOwnerRejection.model.ts'
import { makePreloadBridge } from '../src/preload/DesktopRpcBridge.driver.ts'
import { makeDesktopDocument } from '../src/renderer/src/runtime/DesktopAtomRuntime.entry.ts'
import { makeCapabilityFacade } from '../src/renderer/src/runtime/RendererCapabilities.entry.ts'
import { channels } from '../src/renderer/src/transport/ElectronRpc.model.ts'

it('the Electron authority authenticates the role before applying the entire procedure matrix', async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const handlers = new Map()
        const windowListeners = new Map()
        let currentRole = 'capture'
        const frame = { url: 'vidbee://renderer/index.html#/share-capture', send() {} }
        const contents = {
          id: 17,
          mainFrame: frame,
          isDestroyed: () => false,
          on: (tag, receive) => windowListeners.set(tag, receive),
          removeListener: (tag) => windowListeners.delete(tag)
        }
        const wire = makeElectronWire({
          ipc: {
            handle: (tag, handler) => handlers.set(tag, handler),
            removeHandler: (tag) => handlers.delete(tag),
            on: (tag, handler) => handlers.set(tag, handler),
            removeListener: (tag) => handlers.delete(tag)
          },
          authority: {
            packagedRendererUrl: 'vidbee://renderer/index.html',
            registeredRole: () => currentRole,
            allowsProcedure: allowsCaptureProcedure
          }
        })
        yield* wire.listen(
          () => {},
          () => {}
        )
        const connect = handlers.get(channels.connect)
        for (const role of ['visible', 'capture']) {
          currentRole = role
          const { session } = connect({ sender: contents, senderFrame: frame })
          for (const tag of [
            ...DesktopRpcs.merge(DownloadsRpcs, CapabilityRpcs).requests.keys(),
            'Unknown.Tag'
          ]) {
            expect(yield* wire.authorize(session, tag), `${role}/${tag}`).toBe(
              role === 'capture'
                ? [
                    'App.GetPlatform',
                    'Settings.WatchChanged',
                    'Settings.Get',
                    'Settings.GetAll',
                    'App.GetVersion',
                    'ShareCapture.Watch',
                    'ShareCapture.WatchMermaid',
                    'ShareCapture.Ready'
                  ].includes(tag)
                : ![
                    'ShareCapture.Watch',
                    'ShareCapture.WatchMermaid',
                    'ShareCapture.Ready'
                  ].includes(tag)
            )
          }
          currentRole = undefined
          expect(yield* wire.authorize(session, 'ShareCapture.Ready')).toBe(false)
          expect(() => connect({ sender: contents, senderFrame: frame })).toThrow()
          currentRole = role
          expect(() => connect({ sender: contents, senderFrame: { ...frame } })).toThrow()
          frame.url = 'https://untrusted.test/'
          expect(yield* wire.authorize(session, 'ShareCapture.Ready')).toBe(false)
          expect(() => connect({ sender: contents, senderFrame: frame })).toThrow()
          frame.url = 'vidbee://renderer/index.html#/share-capture'
        }
      })
    )
  )
})

for (const failAt of [0, 1]) {
  it(`Watch owns already acquired coalescers when construction ${failAt} throws`, async () => {
    const disposed = []
    const registered = []
    let count = 0
    const streams = makeDownloadsStreams({
      epoch: 'e',
      coalesce: () => {
        const id = count++
        if (id === failAt) {
          throw new Error('coalescer construction failed')
        }
        return { dispose: () => disposed.push(id), clear() {}, flush() {}, push() {} }
      },
      server: {
        requestLease: () => Effect.succeed({ request: { session: 'd', client: 1 } }),
        ownSubscription: (_headers, sub) => Effect.sync(() => registered.push(sub))
      }
    })
    const result = await Effect.runPromise(
      Effect.exit(
        Effect.scoped(
          streams
            .watch({}, () => {
              throw new Error('no source acquired')
            })
            .pipe(Stream.runDrain)
        )
      )
    )
    expect(result._tag).toBe('Failure')
    expect(disposed).toEqual(failAt === 0 ? [] : [0])
    expect(registered).toEqual([])
  })
}

it('actual capability delivery routes two documents by native window identity and retains raw Ready messages', async () => {
  const { CaptureDelivery, PlayerDelivery } = nativeRequire(
    '../src/main/ipc/CapabilityDelivery.service.ts'
  )
  const schemas = nativeRequire('../src/main/ipc/CapabilityDelivery.model.ts')
  const readySchema = nativeRequire('../src/shared/types/share-card.ts')
  const media = nativeRequire('../src/main/lib/MediaFiles.driver.ts')
  const windows = [{ webContents: { id: 17 } }, { webContents: { id: 23 } }]
  let currentWindows = windows
  const callbacks = { player: [], card: [], mermaid: [] }
  const released = []
  const received = []
  const readies = []
  const original = Object.create(null)
  let readyThrows = false
  const listen = (kind, callback) => {
    const entry = { callback, active: true }
    callbacks[kind].push(entry)
    return () => {
      entry.active = false
      released.push([kind, callback])
    }
  }
  const { capabilityDeliveryLayer } = loadComposition(
    'apps/desktop/src/main/ipc/legacy/CapabilityDelivery.entry.ts',
    {
      electron: { BrowserWindow: { getAllWindows: () => currentWindows } },
      '../../../shared/types/share-card': readySchema,
      '../../lib/app-icon-menu': {
        listenPlayerRpcCommands: (callback) => listen('player', callback)
      },
      '../../lib/MediaFiles.driver': media,
      '../../lib/share-capture-window': {
        shareCaptureRpcDelivery: {
          card: (callback) => listen('card', callback),
          mermaid: (callback) => listen('mermaid', callback),
          ready(sender, message) {
            readies.push([sender, message])
            if (readyThrows) {
              throw original
            }
          }
        }
      },
      '../CapabilityDelivery.model': schemas,
      '../CapabilityDelivery.service': { CaptureDelivery, PlayerDelivery }
    }
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const capture = yield* CaptureDelivery
      const player = yield* PlayerDelivery
      const releases = []
      for (const document of ['17/first', '23/second']) {
        for (const [kind, acquire] of [
          ['player', player.listen],
          ['card', capture.listenCard],
          ['mermaid', capture.listenMermaid]
        ]) {
          releases.push(acquire(document, (message) => received.push([document, kind, message])))
        }
      }
      const card = {
        requestId: 1,
        payload: { kind: 'prompt', markdown: 'text', promptTitle: 'title', tagline: 'tag' }
      }
      const mermaid = {
        requestId: 2,
        payload: { source: 'graph TD; A-->B', format: 'svg', theme: 'light' }
      }
      for (const [kind, message] of [
        ['player', 'next'],
        ['card', card],
        ['mermaid', mermaid]
      ]) {
        for (const window of windows) {
          const sender = kind === 'player' ? window.webContents.id : window.webContents
          for (const entry of callbacks[kind]) {
            entry.callback(sender, message)
          }
          expect(received.at(-1)).toEqual([
            `${window.webContents.id}/${window.webContents.id === 17 ? 'first' : 'second'}`,
            kind,
            message
          ])
          expect(received.at(-1)[2]).toBe(message)
        }
        expect(received.length).toBe((kind === 'player' ? 1 : kind === 'card' ? 2 : 3) * 2)
      }
      const expected = [...received]
      for (const kind of ['card', 'mermaid']) {
        for (const entry of callbacks[kind]) {
          entry.callback({ id: 17 }, kind === 'card' ? card : mermaid)
          entry.callback(windows[0].webContents, { requestId: 'invalid', payload: {} })
        }
      }
      for (const entry of callbacks.player) {
        entry.callback(170, 'next')
        entry.callback(17, 'invalid')
      }
      expect(received).toEqual(expected)
      const ready = Object.assign(Object.create({ owner: 'legacy-capture' }), {
        requestId: 3,
        width: 12,
        height: 20
      })
      for (const [index, document] of ['17/first', '23/second'].entries()) {
        yield* capture.ready(document, ready)
        expect(readies[index][0]).toBe(windows[index].webContents)
        expect(readies[index][1]).toBe(ready)
      }
      yield* capture.ready('17/first', { requestId: 'invalid', width: 1, height: 1 })
      yield* capture.ready('170/foreign', ready)
      expect(readies.length).toBe(2)
      currentWindows = [windows[1]]
      yield* capture.ready('17/first', ready)
      expect(readies.length).toBe(2)
      readyThrows = true
      const failure = yield* Effect.exit(capture.ready('23/second', ready))
      expect(Exit.isFailure(failure)).toBe(true)
      expect(Cause.squash(failure.cause).original).toBe(original)
      for (const release of releases) {
        release()
      }
      expect(released.length).toBe(6)
      for (const kind of ['player', 'card', 'mermaid']) {
        expect(callbacks[kind].every((entry) => !entry.active)).toBe(true)
      }
    }).pipe(Effect.provide(capabilityDeliveryLayer))
  )
})

it('booted serialized capture joins authenticated documents, both tokens, native delivery and menu recipients', async () => {
  const handlers = new Map()
  const callbacks = { card: [], mermaid: [], player: [] }
  const releases = []
  let allReleased
  let rendererReleased
  const readies = []
  const receivers = new Map()
  const documents = [17, 23, 31, 47].map((id) => {
    const frame = {
      url: 'vidbee://renderer/index.html#/share-capture',
      send(channel, packet) {
        expect(channel).toBe(channels.message)
        receivers.get(id)(packet)
      }
    }
    return {
      webContents: {
        id,
        mainFrame: frame,
        isDestroyed: () => false,
        on() {},
        removeListener() {}
      }
    }
  })
  const listen = (kind, receive) => {
    const entry = { receive, active: true }
    callbacks[kind].push(entry)
    return () => {
      entry.active = false
      releases.push(kind)
      if (releases.length === 6) {
        Deferred.doneUnsafe(allReleased, Exit.void)
      }
      if (releases.length === 8) {
        Deferred.doneUnsafe(rendererReleased, Exit.void)
      }
    }
  }
  const delivery = loadComposition('apps/desktop/src/main/ipc/legacy/CapabilityDelivery.entry.ts', {
    electron: { BrowserWindow: { getAllWindows: () => documents } },
    '../../../shared/types/share-card': nativeRequire('../src/shared/types/share-card.ts'),
    '../../lib/app-icon-menu': { listenPlayerRpcCommands: (receive) => listen('player', receive) },
    '../../lib/MediaFiles.driver': nativeRequire('../src/main/lib/MediaFiles.driver.ts'),
    '../../lib/share-capture-window': {
      shareCaptureRpcDelivery: {
        card: (receive) => listen('card', receive),
        mermaid: (receive) => listen('mermaid', receive),
        ready: (sender, message) => readies.push([sender, message])
      }
    },
    '../CapabilityDelivery.model': nativeRequire('../src/main/ipc/CapabilityDelivery.model.ts'),
    '../CapabilityDelivery.service': { CaptureDelivery, PlayerDelivery }
  }).capabilityDeliveryLayer
  const wire = makeElectronWire({
    ipc: {
      handle: (tag, receive) => handlers.set(tag, receive),
      removeHandler: (tag) => handlers.delete(tag),
      on: (tag, receive) => handlers.set(tag, receive),
      removeListener: (tag) => handlers.delete(tag)
    },
    authority: {
      packagedRendererUrl: 'vidbee://renderer/index.html',
      registeredRole: (contents) =>
        documents.some((window) => window.webContents === contents)
          ? contents.id === 31
            ? 'visible'
            : 'capture'
          : undefined,
      allowsProcedure: allowsCaptureProcedure
    }
  })
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        allReleased = yield* Deferred.make()
        const admission = makeAdmission()
        const operations = yield* makeOperations(admission.operationAccount)
        const services = Layer.mergeAll(
          Layer.succeed(DesktopApp, { forCall: () => ({}) }),
          Layer.succeed(DesktopSettings, { forCall: () => ({}) }),
          Layer.succeed(DesktopWindow, { forCall: () => ({}) }),
          Layer.succeed(ApplicationOperations, operations),
          Layer.succeed(Downloads, { registerRaw: () => () => {} }),
          Layer.succeed(DownloadsDeeplinkHost, { listen: () => () => {} }),
          Layer.succeed(History, {}),
          Layer.succeed(Files, {}),
          Layer.succeed(Thumbnail, {}),
          Layer.succeed(Player, {}),
          Layer.succeed(BrowserCookies, {}),
          delivery
        )
        const ready = yield* Deferred.make()
        yield* Effect.forkScoped(
          bootedServer(services)({
            admission,
            wire,
            handlers: {
              epoch: 'capture-epoch',
              events: makeFoundationEvents(),
              settingsNative: () => ({})
            },
            coalesce: () => ({ clear() {}, flush() {}, push() {}, dispose() {} }),
            ready: () => Deferred.doneUnsafe(ready, Exit.void)
          }).pipe(
            Effect.onError((cause) =>
              Effect.sync(() => Deferred.doneUnsafe(ready, Exit.failCause(cause)))
            )
          )
        )
        yield* Deferred.await(ready)
        const connect = Effect.fnUntraced(function* (window) {
          const sender = window.webContents
          const event = { sender, senderFrame: sender.mainFrame }
          const { session } = handlers.get(channels.connect)(event)
          const retention = makeRetentionLedger()
          retention.connect(session, String(sender.id))
          const protocol = yield* isolatedClientProtocol().pipe(
            Effect.provideService(DesktopRpcConnection, {
              session,
              retention: retention.document(session),
              listen: (receive) => Effect.sync(() => receivers.set(sender.id, receive)),
              send: (packet) => Effect.sync(() => handlers.get(channels.message)(event, packet))
            })
          )
          return { client: yield* protocol.makeClient(DesktopRpcs), session }
        })
        const first = yield* connect(documents[0])
        const second = yield* connect(documents[1])
        const visible = yield* connect(documents[2])
        expect(yield* wire.authorize(visible.session, 'ShareCapture.Watch')).toBe(false)
        expect(yield* wire.authorize(first.session, 'Player.WatchIconMenu')).toBe(false)
        const watch = Effect.fnUntraced(function* (owner, tag) {
          const registered = yield* Deferred.make()
          const observed = yield* Deferred.make()
          const events = []
          const fiber = yield* Effect.forkScoped(
            owner.client[tag]().pipe(
              Stream.runForEach((event) =>
                Effect.sync(() => {
                  events.push(event)
                  if (event._tag === 'Registered') {
                    Deferred.doneUnsafe(registered, Exit.succeed(event.token))
                  } else {
                    Deferred.doneUnsafe(observed, Exit.succeed(event.value))
                  }
                })
              ),
              Effect.onError((cause) =>
                Effect.sync(() => Deferred.doneUnsafe(registered, Exit.failCause(cause)))
              )
            )
          )
          return { token: yield* Deferred.await(registered), events, fiber, observed }
        })
        const firstCard = yield* watch(first, 'ShareCapture.Watch')
        const firstMermaid = yield* watch(first, 'ShareCapture.WatchMermaid')
        const secondCard = yield* watch(second, 'ShareCapture.Watch')
        const secondMermaid = yield* watch(second, 'ShareCapture.WatchMermaid')
        const menu = yield* watch(visible, 'Player.WatchIconMenu')
        const message = { requestId: 7, width: 12, height: 20 }
        const accept = (owner, tokens) =>
          Effect.exit(owner.client['ShareCapture.Ready']({ message, tokens }))
        for (const tokens of [
          [],
          [firstCard.token],
          [firstCard.token, secondMermaid.token],
          [secondCard.token, secondMermaid.token]
        ]) {
          expect(Exit.isFailure(yield* accept(first, tokens))).toBe(true)
        }
        expect(readies).toEqual([])
        expect(Exit.isSuccess(yield* accept(first, [firstCard.token, firstMermaid.token]))).toBe(
          true
        )
        expect(Exit.isSuccess(yield* accept(second, [secondCard.token, secondMermaid.token]))).toBe(
          true
        )
        expect(readies).toEqual([
          [documents[0].webContents, message],
          [documents[1].webContents, message]
        ])
        const command = {
          requestId: 8,
          payload: { kind: 'prompt', markdown: 'text', promptTitle: 'title', tagline: 'tag' }
        }
        for (const entry of callbacks.card) {
          entry.receive(documents[0].webContents, command)
        }
        for (const entry of callbacks.player) {
          entry.receive(17, 'next')
          entry.receive(31, 'previous')
        }
        expect(yield* Deferred.await(firstCard.observed)).toEqual(command)
        expect(yield* Deferred.await(menu.observed)).toBe('previous')
        expect(firstCard.events.at(-1).value).toEqual(command)
        expect(secondCard.events).toHaveLength(1)
        expect(menu.events.at(-1).value).toBe('previous')
        // Replace a live subscription, rather than cancelling it first. The
        // previous native listener must be gone before replacement registration.
        expect(callbacks.card[0].active).toBe(true)
        const replacement = yield* watch(first, 'ShareCapture.Watch')
        expect(callbacks.card[0].active).toBe(false)
        expect(releases).toEqual(['card'])
        expect(Exit.isFailure(yield* Fiber.await(firstCard.fiber))).toBe(true)
        expect(replacement.token).not.toEqual(firstCard.token)
        expect(Exit.isFailure(yield* accept(first, [firstCard.token, firstMermaid.token]))).toBe(
          true
        )
        expect(Exit.isSuccess(yield* accept(first, [replacement.token, firstMermaid.token]))).toBe(
          true
        )
        for (const watcher of [replacement, firstMermaid, secondCard, secondMermaid, menu]) {
          yield* Fiber.interrupt(watcher.fiber)
        }
        yield* Deferred.await(allReleased)
        expect(releases).toHaveLength(6)
        expect(callbacks.card.every((entry) => !entry.active)).toBe(true)
        expect(callbacks.mermaid.every((entry) => !entry.active)).toBe(true)
        expect(callbacks.player.every((entry) => !entry.active)).toBe(true)
        const reconnected = yield* connect(documents[0])
        expect(reconnected.session).not.toBe(first.session)
        expect(yield* wire.authorize(first.session, 'ShareCapture.Ready')).toBe(false)
        expect(
          Exit.isFailure(yield* accept(reconnected, [replacement.token, firstMermaid.token]))
        ).toBe(true)
        expect(readies).toHaveLength(3)

        const sender = documents[3].webContents
        const event = { sender, senderFrame: sender.mainFrame }
        rendererReleased = yield* Deferred.make()
        const captured = yield* Deferred.make()
        const hold = new Map()
        const requests = new Map()
        const sentReady = []
        const bridge = makePreloadBridge({
          invoke: async (channel) => handlers.get(channel)(event),
          send: (channel, raw) => {
            if (channel === channels.message) {
              const packet = JSON.parse(raw)
              if (packet.message._tag === 'Request') {
                if (packet.message.tag === 'ShareCapture.Ready') {
                  sentReady.push(packet.client)
                } else {
                  requests.set(packet.message.id, packet.message.tag)
                }
              }
            }
            handlers.get(channel)(event, raw)
          },
          on: (channel, receive) => {
            expect(channel).toBe(channels.message)
            receivers.set(sender.id, (raw) => {
              const packet = JSON.parse(raw)
              const tag = requests.get(packet.message.requestId)
              if (packet.message._tag === 'Chunk' && tag !== undefined && !hold.has(tag)) {
                hold.set(tag, () => receive({}, raw))
                if (hold.size === 2) {
                  Deferred.doneUnsafe(captured, Exit.void)
                }
              } else {
                receive({}, raw)
              }
            })
          },
          removeListener: () => receivers.delete(sender.id)
        })
        const document = makeDesktopDocument({ bridge, sendLog: () => {} })
        yield* Effect.addFinalizer(() => Effect.promise(() => Promise.resolve(document.close())))
        const binding = yield* Effect.promise(() => makeCaptureRendererBinding(document))
        const ports = { card: () => {}, mermaid: () => {} }
        const setup = binding.acquireCaptureBinding(ports)
        const earlierReady = setup.ready({ requestId: 0, width: 0, height: 0 })
        setup.release()
        const replay = binding.acquireCaptureBinding(ports)
        const laterReady = replay.ready({ requestId: 0, width: 0, height: 0 })
        const readyAll = Promise.allSettled([earlierReady, laterReady])
        yield* Deferred.await(captured)
        expect(sentReady).toEqual([])
        expect(document.owner.pending()).toBe(2)
        hold.get('ShareCapture.Watch')()
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
        expect(sentReady).toEqual([])
        hold.get('ShareCapture.WatchMermaid')()
        expect((yield* Effect.promise(() => readyAll)).map(({ status }) => status)).toEqual([
          'fulfilled',
          'fulfilled'
        ])
        expect(new Set(sentReady).size).toBe(1)
        expect(sentReady).toHaveLength(2)
        expect(readies.slice(3)).toEqual([
          [sender, { requestId: 0, width: 0, height: 0 }],
          [sender, { requestId: 0, width: 0, height: 0 }]
        ])
        expect(callbacks.card.filter(({ active }) => active)).toHaveLength(1)
        expect(callbacks.mermaid.filter(({ active }) => active)).toHaveLength(1)
        yield* Effect.promise(() => document.close())
        yield* Deferred.await(rendererReleased)
        expect(document.owner.pending()).toBe(0)
        expect(document.retentionStats()).toMatchObject({ data: 0, control: 0, leases: 0 })
      })
    ).pipe(Effect.timeout('10 seconds'))
  )
  expect(handlers.size).toBe(0)
})

it('binding dispatch preserves the git-base preload wrapper and reentrant listener order', () => {
  const source = execFileSync('git', ['show', '4a112008:apps/desktop/src/preload/index.ts'], {
    encoding: 'utf8'
  })
  const emitter = new EventEmitter()
  const exports = {}
  let api
  const modules = {
    '@better-auth/electron/preload': { setupRenderer() {} },
    '@electron-toolkit/preload': { electronAPI: {} },
    '@vidbee/logger/legacy/client': {
      logger: {
        error: (error) => {
          throw error
        }
      }
    },
    electron: {
      ipcRenderer: emitter,
      contextBridge: {
        exposeInMainWorld: (name, value) => {
          if (name === 'api') {
            api = value
          }
        }
      }
    },
    'electron-ipc-decorator/client': { createIpcProxy: () => ({}) },
    '../shared/logging/DesktopLog.model': { DesktopLogChannel: 'log' },
    './DesktopRpcBridge.driver': { makePreloadBridge: () => ({}) },
    './logging/PreloadLogger.entry': { createPreloadLogger: () => ({}) }
  }
  new Function(
    'module',
    'exports',
    'require',
    'process',
    transformSync(source, { loader: 'ts', format: 'cjs' }).code
  )(
    { exports },
    exports,
    (name) => {
      if (!Object.hasOwn(modules, name)) {
        throw new Error(`Unexpected preload import: ${name}`)
      }
      return modules[name]
    },
    { contextIsolated: true }
  )
  expect(api?.on).toBeTypeOf('function')
  const observe = (listeners) => {
    const events = []
    const twice = function (value, type) {
      events.push(['duplicate', value, type, this])
    }
    const first = listeners.on('links', twice)
    const second = listeners.on('links', twice)
    listeners.removeListener('links', twice)
    let tail
    const head = listeners.on('links', (value) => {
      events.push(['head', value])
      if (value === 'outer') {
        listeners.removeListener('links', tail)
        listeners.on('links', (next) => events.push(['new', next]))
        listeners.dispatch('links', 'nested', 'playlist')
      }
    })
    tail = listeners.on('links', (value) => events.push(['tail', value]))
    listeners.dispatch('links', 'outer', 'single')
    listeners.removeListener('wrong', first)
    listeners.removeListener('links', second)
    listeners.removeListener('links', head)
    listeners.dispatch('links', 'later', 'single')
    expect(first).not.toBe(second)
    return events
  }
  const legacy = observe({
    on: api.on,
    removeListener: api.removeListener,
    dispatch: (channel, ...args) => emitter.emit(channel, { native: true }, ...args)
  })
  expect(legacy).toEqual([
    ['duplicate', 'outer', 'single', undefined],
    ['duplicate', 'outer', 'single', undefined],
    ['head', 'outer'],
    ['duplicate', 'nested', 'playlist', undefined],
    ['duplicate', 'nested', 'playlist', undefined],
    ['head', 'nested'],
    ['new', 'nested'],
    ['tail', 'outer'],
    ['duplicate', 'later', 'single', undefined],
    ['new', 'later']
  ])
  expect(observe(makeRendererListeners())).toEqual(legacy)
})

it('a replaced document projection cannot clear the current ledger, metadata, or cookies', async () => {
  const [{ makeBrowserCookieSession }, { makeDownloadLedger }, { makeMetadataSession }] =
    await Promise.all([
      import('../src/renderer/src/store/BrowserCookies.atoms.ts'),
      import('../src/renderer/src/store/DownloadLedger.model.ts'),
      import('../src/renderer/src/store/Metadata.atoms.ts')
    ])
  const session = () => ({
    ledger: makeDownloadLedger(),
    metadata: makeMetadataSession(),
    cookies: makeBrowserCookieSession()
  })
  const oldRelease = bindRendererDownloads(session())
  const current = session()
  const release = bindRendererDownloads(current)
  try {
    oldRelease()
    expect(ledgerIfBridged()).toBe(current.ledger)
    expect(metadataIfBridged()).toBe(current.metadata)
    expect(cookiesIfBridged()).toBe(current.cookies)
  } finally {
    release()
  }
  expect(ledgerIfBridged()).toBeUndefined()
  expect(metadataIfBridged()).toBeUndefined()
  expect(cookiesIfBridged()).toBeUndefined()
})

it('release of an obsolete hook registration preserves the current document adapters', async () => {
  const { bindRendererDownloadClients, rendererDownloadClients } = await import(
    '../src/renderer/src/hooks/renderer-download-clients.ts'
  )
  const clients = (id) => ({
    loadHistory: async () => [],
    thumbnailPath: async () => id,
    localPoster: async () => id,
    selectMediaFiles: async () => [id],
    importLocal: async () => id
  })
  const first = clients('first')
  const second = clients('second')
  const releaseFirst = bindRendererDownloadClients(first)
  const releaseSecond = bindRendererDownloadClients(second)
  try {
    releaseFirst()
    expect(rendererDownloadClients()).toBe(second)
    expect(await rendererDownloadClients().thumbnailPath()).toBe('second')
  } finally {
    releaseSecond()
  }
  expect(rendererDownloadClients()).toBeUndefined()
})

const actualDocumentDepartureCases = [
  ...['false', 'failure', 'absent', 'null', 'undefined', 'throwing'].map((label) => `cut/${label}`),
  ...['null', 'undefined', 'throwing'].map((label) => `task/${label}`),
  ...['success', 'failure', 'absent', 'null', 'undefined', 'throwing'].map(
    (label) => `frame/${label}`
  )
]
it.each(actualDocumentDepartureCases)(
  'actual document and preload keep two authenticated Downloads registration owners on one Protocol and abandon a held %s',
  async (departurePoint) => {
    const ipcHandlers = new Map()
    const rendererListeners = new Set()
    const watchRequests = []
    const readRequests = []
    const prefixStates = []
    const mutationRequests = []
    const outcomes = {
      failure: 'cancel failure',
      absent: '',
      null: null,
      undefined,
      throwing: {
        toString() {
          throw new Error('coercion')
        }
      }
    }
    let heldCut
    let heldThumbnail
    let thumbnailRequest
    let mutationReply
    const activeListeners = new Map()
    const deeplinkListeners = new Set()
    const menuListeners = new Set()
    const reads = []
    let connectCount = 0
    let disconnectCount = 0
    let holdFirstRegistration = true
    let firstRegistration
    let observersSent
    let departureStarted = false
    let departureReleased
    let idleReleased
    let inactiveFamiliesReleased
    const observeRelease = () => {
      if (
        inactiveFamiliesReleased !== undefined &&
        activeListeners.size + menuListeners.size === 0
      ) {
        Deferred.doneUnsafe(inactiveFamiliesReleased, Exit.void)
      }
      if (activeListeners.size + deeplinkListeners.size + menuListeners.size !== 0) {
        return
      }
      if (idleReleased !== undefined) {
        Deferred.doneUnsafe(idleReleased, Exit.void)
      }
      if (departureStarted) {
        Deferred.doneUnsafe(departureReleased, Exit.void)
      }
    }
    const frame = {
      url: 'vidbee://renderer/index.html',
      send(channel, raw) {
        expect(channel).toBe(channels.message)
        const packet = JSON.parse(raw)
        const firstWatch = watchRequests.find(({ tag }) => tag === 'Downloads.Watch')
        const currentWatch = watchRequests.findLast(({ tag }) => tag === 'Downloads.Watch')
        if (
          holdFirstRegistration &&
          firstWatch?.client === packet.client &&
          firstWatch.id === packet.message.requestId &&
          packet.message._tag === 'Chunk'
        ) {
          holdFirstRegistration = false
          Deferred.doneUnsafe(
            firstRegistration,
            Exit.succeed(() => deliver(channel, raw))
          )
        } else if (
          heldThumbnail !== undefined &&
          packet.message._tag === 'Exit' &&
          packet.message.requestId === thumbnailRequest
        ) {
          Deferred.doneUnsafe(
            heldThumbnail,
            Exit.succeed(() => deliver(channel, raw))
          )
        } else if (
          heldCut !== undefined &&
          currentWatch?.client === packet.client &&
          currentWatch.id === packet.message.requestId &&
          packet.message._tag === 'Chunk'
        ) {
          Deferred.doneUnsafe(
            heldCut,
            Exit.succeed(() => deliver(channel, raw))
          )
        } else {
          deliver(channel, raw)
          if (
            packet.message._tag === 'Exit' &&
            mutationRequests.at(-1) === packet.message.requestId
          ) {
            Deferred.doneUnsafe(mutationReply, Exit.void)
          }
        }
      }
    }
    const deliver = (channel, raw) => {
      expect(channel).toBe(channels.message)
      for (const receive of rendererListeners) {
        receive({}, raw)
      }
    }
    const sender = {
      id: 41,
      mainFrame: frame,
      on() {},
      removeListener() {},
      isDestroyed: () => false
    }
    const event = { sender, senderFrame: frame }
    const wire = makeElectronWire({
      ipc: {
        handle: (channel, receive) => ipcHandlers.set(channel, receive),
        removeHandler: (channel) => ipcHandlers.delete(channel),
        on: (channel, receive) => ipcHandlers.set(channel, receive),
        removeListener: (channel) => ipcHandlers.delete(channel)
      },
      authority: {
        packagedRendererUrl: frame.url,
        registeredRole: (contents) => (contents === sender ? 'visible' : undefined),
        allowsProcedure: allowsCaptureProcedure
      }
    })
    const bridge = makePreloadBridge({
      async invoke(channel) {
        expect(channel).toBe(channels.connect)
        expect(rendererListeners.size).toBe(1)
        connectCount++
        return ipcHandlers.get(channel)(event)
      },
      send(channel, raw) {
        if (channel === channels.message) {
          const packet = JSON.parse(raw)
          if (packet.message._tag === 'Request') {
            const tag = packet.message.tag
            if (tag === 'Downloads.Watch' || tag === 'Downloads.WatchDeeplink') {
              watchRequests.push({
                tag,
                client: packet.client,
                id: packet.message.id,
                session: packet.session
              })
              if (watchRequests.length === 2) {
                Deferred.doneUnsafe(observersSent, Exit.void)
              }
            }
            if (tag === 'Downloads.GetActiveDownloads' || tag === 'History.GetHistory') {
              readRequests.push({ tag, client: packet.client, session: packet.session })
            }
            if (tag === 'Downloads.CancelDownload') {
              mutationRequests.push(packet.message.id)
            }
            if (tag === 'Thumbnail.GetThumbnailPath') {
              thumbnailRequest = packet.message.id
            }
          }
        } else {
          expect(channel).toBe(channels.end)
          disconnectCount++
        }
        ipcHandlers.get(channel)(event, raw)
      },
      on: (_channel, receive) => rendererListeners.add(receive),
      removeListener: (_channel, receive) => rendererListeners.delete(receive)
    })
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          firstRegistration = yield* Deferred.make()
          observersSent = yield* Deferred.make()
          departureReleased = yield* Deferred.make()
          const admission = makeAdmission()
          const operations = yield* makeOperations(admission.operationAccount)
          const thumbnail = yield* makeThumbnailSupplierOracle({
            thumbnail: {
              getThumbnailUrl: async (url) => {
                const label = new URL(url).pathname.slice(1)
                if (label === 'success') {
                  return 'file:///thumbnail.png'
                }
                throw outcomes[label]
              }
            },
            poster: { getPosterUrl: async () => null }
          }).pipe(Effect.provide(NodeServices.layer))
          const services = Layer.mergeAll(
            Layer.succeed(DesktopApp, { forCall: () => ({}) }),
            Layer.succeed(DesktopSettings, { forCall: () => ({}) }),
            Layer.succeed(DesktopWindow, { forCall: () => ({}) }),
            Layer.succeed(ApplicationOperations, operations),
            Layer.succeed(Downloads, {
              registerRaw: (name, receive) => {
                expect(activeListeners.has(name)).toBe(false)
                activeListeners.set(name, receive)
                return () => {
                  expect(activeListeners.get(name)).toBe(receive)
                  activeListeners.delete(name)
                  observeRelease()
                }
              },
              getActiveDownloads: Effect.sync(() => {
                reads.push('active')
                return []
              }),
              cancelDownload: (id) =>
                Effect.sync(() => activeListeners.get('download-removed')(id)).pipe(
                  Effect.andThen(
                    id === 'false'
                      ? Effect.succeed(false)
                      : Effect.fail(
                          LegacyOwnerRejection.make({
                            operation: 'download.cancelDownload',
                            original: outcomes[id]
                          })
                        )
                  )
                )
            }),
            Layer.succeed(DownloadsDeeplinkHost, {
              listen: (receive) => {
                deeplinkListeners.add(receive)
                return () => {
                  deeplinkListeners.delete(receive)
                  observeRelease()
                }
              }
            }),
            Layer.succeed(History, {
              getHistory: Effect.sync(() => {
                reads.push('history')
                return []
              })
            }),
            Layer.succeed(Files, {}),
            thumbnail.selected,
            Layer.succeed(Player, {}),
            Layer.succeed(BrowserCookies, {}),
            Layer.succeed(PlayerDelivery, {
              listen: (_account, receive) => {
                menuListeners.add(receive)
                return () => {
                  menuListeners.delete(receive)
                  observeRelease()
                }
              }
            }),
            Layer.succeed(CaptureDelivery, {
              listenCard: () => () => {},
              listenMermaid: () => () => {},
              ready: () => Effect.void
            })
          )
          const ready = yield* Deferred.make()
          yield* Effect.forkScoped(
            runFoundationServer({
              admission,
              wire,
              handlers: {
                epoch: 'visible-epoch',
                events: makeFoundationEvents(),
                settingsNative: () => ({})
              },
              capabilities: (streams) => makeCapabilityHandlers(streams),
              coalesce: () => ({ clear() {}, flush() {}, push() {}, dispose() {} }),
              ready: () => Deferred.doneUnsafe(ready, Exit.void)
            }).pipe(
              Effect.provide(services),
              Effect.onError((cause) =>
                Effect.sync(() => Deferred.doneUnsafe(ready, Exit.failCause(cause)))
              )
            )
          )
          yield* Deferred.await(ready)
          const document = makeDesktopDocument({ bridge, sendLog: () => {} })
          yield* Effect.addFinalizer(() => Effect.promise(() => Promise.resolve(document.close())))
          const tasks = holdDocumentTasks()
          yield* Effect.addFinalizer(() => Effect.sync(tasks.restore))
          const first = yield* document.capabilityGraph
          const second = yield* document.capabilityGraph
          expect(first.capabilities).toBe(second.capabilities)
          expect(first.downloads.ledger).toBe(second.downloads.ledger)
          expect(first.foundation.transport.protocol).toBe(second.foundation.transport.protocol)
          expect(watchRequests).toEqual([])
          expect(first.foundation.transport.stats().clients).toBe(3)
          const capabilities = first.capabilities
          const facade = makeCapabilityFacade({
            document: document.owner,
            services: capabilities,
            legacy: {
              openExternal: () => Promise.reject(new Error('unexpected legacy openExternal')),
              inspectCookieHealth: () =>
                Promise.reject(new Error('unexpected legacy inspectCookieHealth')),
              hiddenThumbnail: () => Promise.reject(new Error('unexpected legacy thumbnail'))
            }
          })
          const imported = []
          const hookClients = makeBoundRendererDownloadClients(facade, {
            loadHistory: () =>
              Promise.reject(new Error('The history test uses the actual registered facade')),
            importLocal: (paths) => {
              imported.push(paths)
              return Promise.resolve('legacy-transcript')
            }
          })
          expect(
            yield* Effect.promise(() => hookClients.thumbnailPath('https://example.org/success'))
          ).toBe('file:///thumbnail.png')
          expect(watchRequests).toEqual([])
          const localPaths = ['/media/example.mp4']
          expect(yield* Effect.promise(() => hookClients.importLocal(localPaths))).toBe(
            'legacy-transcript'
          )
          expect(imported).toEqual([localPaths])
          expect(imported[0]).toBe(localPaths)
          const observedLink = yield* Deferred.make()
          const store = createStore()
          const binding = yield* Effect.promise(() => makeVisibleRendererBinding(document, store))
          expect(yield* Effect.promise(() => makeVisibleRendererBinding(document, store))).toBe(
            binding
          )
          expect(ledgerIfBridged()).toBe(first.downloads.ledger)
          const ports = {
            prefix: (downloadEvent) => {
              prefixStates.push([downloadEvent, document.owner.delivery.stats().pending])
            },
            iconMenu: () => {},
            deeplink: (url, type) => Deferred.doneUnsafe(observedLink, Exit.succeed([url, type]))
          }
          const initialLease = binding.acquireVisibleBinding(ports)
          initialLease.release()
          const replayLease = binding.acquireVisibleBinding(ports)
          initialLease.release()
          yield* Deferred.await(observersSent)
          const primary = watchRequests.find(({ tag }) => tag === 'Downloads.Watch')
          const links = watchRequests.find(({ tag }) => tag === 'Downloads.WatchDeeplink')
          expect(primary.client).not.toBe(links.client)
          expect(primary.session).toBe(links.session)
          const deliverRegistration = yield* Deferred.await(firstRegistration)
          const active = facade.download.getActiveDownloads()
          const history = facade.history.getHistory()
          // A host task runs while the actual serialized registration remains held.
          yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
          expect(reads).toEqual([])
          expect(readRequests).toEqual([])
          deliverRegistration()
          expect(yield* Effect.promise(() => Promise.all([active, history]))).toEqual([[], []])
          expect(reads).toHaveLength(2)
          expect(reads).toEqual(expect.arrayContaining(['active', 'history']))
          yield* Effect.promise(() => Promise.all([initialLease.ready, replayLease.ready]))
          expect(watchRequests).toHaveLength(2)
          const firstToken = yield* capabilities.downloadsRegistered
          expect(connectCount).toBe(1)
          expect(activeListeners.size).toBe(names.length)
          expect(deeplinkListeners.size).toBe(1)

          expect(readRequests).toEqual(
            expect.arrayContaining([
              {
                tag: 'Downloads.GetActiveDownloads',
                client: primary.client,
                session: primary.session
              },
              { tag: 'History.GetHistory', client: primary.client, session: primary.session }
            ])
          )
          const beginHeldMutation = Effect.fnUntraced(function* (id) {
            heldCut = yield* Deferred.make()
            mutationReply = yield* Deferred.make()
            const settled = []
            const invoke = facade.download.cancelDownload(id).then(
              (value) => settled.push(['resolved', value]),
              (error) => settled.push(['rejected', error.message])
            )
            const deliverCut = yield* Deferred.await(heldCut)
            yield* Deferred.await(mutationReply)
            yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
            expect(document.owner.delivery.stats().pending).toBe(1)
            expect(document.owner.pending()).toBe(1)
            expect(settled).toEqual([])
            return { deliverCut, invoke, settled }
          })
          for (const [index, id] of [
            'false',
            'failure',
            'absent',
            'null',
            'undefined',
            'throwing'
          ].entries()) {
            const { deliverCut, invoke, settled } = yield* beginHeldMutation(id)
            expect(prefixStates).toHaveLength(index)
            expect(document.owner.taskStats()).toBe(0)
            heldCut = undefined
            const posted = tasks.posted
            deliverCut()
            if (id === 'null' || id === 'undefined' || id === 'throwing') {
              yield* posted
              expect(settled).toEqual([])
              expect(document.owner.delivery.stats().pending).toBe(0)
              expect(document.owner.taskStats()).toBe(1)
              tasks.release()
            }
            yield* Effect.promise(() => invoke)
            expect(prefixStates.at(-1)).toEqual([{ _tag: 'Removed', id }, 1])
            const prefix = "Error invoking remote method 'download.cancelDownload': "
            const fallback = ['reply', 'was', 'never', 'sent'].join(' ')
            expect(settled).toEqual(
              id === 'false'
                ? [['resolved', false]]
                : id === 'absent'
                  ? [['resolved', undefined]]
                  : [['rejected', prefix + (id === 'failure' ? 'cancel failure' : fallback)]]
            )
            expect(document.owner.delivery.stats().pending).toBe(0)
            expect(document.owner.taskStats()).toBe(0)
          }

          const retainedUrls = []
          const retained = (url) => retainedUrls.push(url)
          const wrapper = binding.links.on('download:deeplink', retained)
          binding.links.removeListener('download:deeplink', retained)
          heldCut = yield* Deferred.make()
          activeListeners.get('download-removed')('obsolete')
          const deliverObsolete = yield* Deferred.await(heldCut)
          heldCut = undefined
          inactiveFamiliesReleased = yield* Deferred.make()
          replayLease.release()
          yield* Deferred.await(inactiveFamiliesReleased)
          expect(activeListeners.size + menuListeners.size).toBe(0)
          expect(deeplinkListeners.size).toBe(1)
          expect(ledgerIfBridged()).toBe(first.downloads.ledger)
          for (const receive of deeplinkListeners) {
            receive({ url: 'https://example.org/retained', type: 'single' })
          }
          yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
          expect(retainedUrls).toEqual(['https://example.org/retained'])
          idleReleased = yield* Deferred.make()
          binding.links.removeListener('download:deeplink', wrapper)
          yield* Deferred.await(idleReleased)
          expect(activeListeners.size + deeplinkListeners.size + menuListeners.size).toBe(0)
          expect(ledgerIfBridged()).toBe(first.downloads.ledger)

          const remount = binding.acquireVisibleBinding(ports)
          yield* Effect.promise(() => remount.ready)
          const original = yield* capabilities.downloadsRegistered
          expect(original.client).toBe(firstToken.client)
          expect(original).not.toEqual(firstToken)
          deliverObsolete()
          yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
          expect(prefixStates.map(([event]) => event.id)).not.toContain('obsolete')
          expect(watchRequests.map(({ client }) => client)).toEqual([
            primary.client,
            links.client,
            primary.client,
            links.client
          ])
          expect(yield* Effect.promise(() => facade.history.getHistory())).toEqual([])
          expect(ledgerIfBridged()).toBe(first.downloads.ledger)

          const watch = Effect.fnUntraced(function* (tag) {
            const registered = yield* Deferred.make()
            const fiber = yield* Effect.forkScoped(
              first.foundation.transport.consume(capabilities.client[tag](), (message) =>
                Effect.sync(() => {
                  if (message._tag === 'Registered') {
                    document.owner.delivery.applied({
                      token: message.token,
                      epoch: message.epoch,
                      through: 0
                    })
                    Deferred.doneUnsafe(registered, Exit.succeed(message.token))
                  } else {
                    document.owner.delivery.applied({
                      token: message.token,
                      epoch: message.epoch,
                      through: message.sequence
                    })
                  }
                })
              )
            )
            return { token: yield* Deferred.await(registered), fiber }
          })
          const replacementLinks = yield* watch('Downloads.WatchDeeplink')
          expect(watchRequests.at(-1).client).toBe(primary.client)
          expect(replacementLinks.token.client).toBe(original.client)
          expect(replacementLinks.token).not.toEqual(original)
          expect(activeListeners.size).toBe(0)
          expect(deeplinkListeners.size).toBe(2)
          const oldRead = yield* Effect.exit(
            capabilities.client['History.GetHistory']({ token: original })
          )
          expect(Exit.isFailure(oldRead)).toBe(true)
          const replacementDownloads = yield* watch('Downloads.Watch')
          expect(Exit.isFailure(yield* Fiber.await(replacementLinks.fiber))).toBe(true)
          expect(watchRequests.at(-1).client).toBe(primary.client)
          expect(replacementDownloads.token.client).toBe(original.client)
          expect(replacementDownloads.token).not.toEqual(replacementLinks.token)
          expect(activeListeners.size).toBe(names.length)
          expect(deeplinkListeners.size).toBe(1)
          for (const receive of deeplinkListeners) {
            receive({ url: 'https://example.org/late', type: 'single' })
          }
          expect(yield* Deferred.await(observedLink)).toEqual([
            'https://example.org/late',
            'single'
          ])
          expect(connectCount).toBe(1)
          let abandoned
          let deliverAfterDeparture
          const [departureStage, outcome] = departurePoint.split('/')
          if (departureStage === 'frame') {
            heldThumbnail = yield* Deferred.make()
            abandoned = []
            const url = `https://example.org/${outcome}`
            const [baseOutcome] = yield* Effect.promise(() =>
              Promise.allSettled([thumbnail.base.getThumbnailPath({}, url)])
            )
            if (outcome === 'success') {
              expect(baseOutcome).toEqual({ status: 'fulfilled', value: 'file:///thumbnail.png' })
            } else {
              expect(baseOutcome.status).toBe('rejected')
              expect(baseOutcome.reason).toBe(outcomes[outcome])
            }
            facade.thumbnail.getThumbnailPath(url).then(
              (value) => abandoned.push(['resolved', value]),
              (error) => abandoned.push(['rejected', error])
            )
            deliverAfterDeparture = yield* Deferred.await(heldThumbnail)
            yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
            expect(document.owner.pending()).toBe(1)
            expect(document.owner.delivery.stats().pending).toBe(0)
            expect(document.owner.taskStats()).toBe(0)
          } else {
            const mutation = yield* beginHeldMutation(outcome)
            abandoned = mutation.settled
            if (departureStage === 'task') {
              const posted = tasks.posted
              heldCut = undefined
              mutation.deliverCut()
              yield* posted
              expect(document.owner.taskStats()).toBe(1)
            } else {
              deliverAfterDeparture = mutation.deliverCut
            }
          }
          const native = document.owner.invokePromise(Effect.never).then(
            () => {
              throw new Error('Native invocation unexpectedly succeeded')
            },
            (error) => error
          )
          expect(abandoned).toEqual([])
          departureStarted = true
          yield* Effect.promise(() => document.close())
          yield* Deferred.await(departureReleased)
          deliverAfterDeparture?.()
          tasks.release()
          yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
          expect(abandoned).toEqual([])
          expect(yield* Effect.promise(() => native)).toMatchObject({ reason: 'DocumentClosed' })
          const sent = mutationRequests.length
          const late = facade.download.cancelDownload('late')
          yield* Effect.promise(() =>
            expect(late).rejects.toThrow('IPC method called after context was released')
          )
          expect(mutationRequests).toHaveLength(sent)
          expect(tasks.portCloses()).toEqual([1, 1])
          expect(rendererListeners.size).toBe(0)
          expect(ledgerIfBridged()).toBeUndefined()
          expect(disconnectCount).toBe(1)
          expect(document.owner.pending()).toBe(0)
          expect(document.owner.taskStats()).toBe(0)
          expect(document.owner.delivery.stats()).toEqual({ tokens: 0, pending: 0 })
          expect(document.retentionStats()).toMatchObject({ data: 0, control: 0, leases: 0 })
          expect(admission.stats().appNative).toBe(0)
        })
      ).pipe(Effect.timeout('10 seconds'))
    )
    expect(ipcHandlers.size).toBe(0)
  }
)

for (const missing of [
  'all',
  'History.GetHistory',
  'Files.FileExists',
  'Thumbnail.GetThumbnailPath',
  'Player.Attach',
  'BrowserCookies.GetExtensionConnection',
  'ShareCapture.Ready'
]) {
  for (const mode of missing === 'all' ? ['omit'] : ['omit', 'noncallable']) {
    it(`expanded server refuses a partial capability handler Context before announcing readiness (${missing}/${mode})`, async () => {
      let ready = false
      let sends = 0
      const admission = makeAdmission()
      const fake = new Proxy({}, { get: () => Effect.void })
      const native = nativeMediaSuppliers()
      const exit = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const operations = yield* makeOperations(admission.operationAccount)
            const services = Layer.mergeAll(
              Layer.succeed(DesktopApp, { forCall: () => fake }),
              Layer.succeed(DesktopSettings, { forCall: () => fake }),
              Layer.succeed(DesktopWindow, { forCall: () => fake }),
              Layer.succeed(ApplicationOperations, operations),
              Layer.succeed(Downloads, fake),
              Layer.succeed(DownloadsDeeplinkHost, { listen: () => () => {} }),
              Layer.succeed(History, fake),
              Layer.succeed(PlayerDelivery, { listen: () => () => {} }),
              Layer.succeed(CaptureDelivery, {
                listenCard: () => () => {},
                listenMermaid: () => () => {},
                ready: () => Effect.void
              }),
              ...Object.values(native.layers)
            )
            return yield* Effect.exit(
              runFoundationServer({
                wire: {
                  listen: () => Effect.void,
                  send: () =>
                    Effect.sync(() => {
                      sends++
                    }),
                  authorize: () => Effect.succeed(true),
                  account: () => Effect.succeed('window')
                },
                admission,
                handlers: {
                  epoch: 'partial',
                  events: makeFoundationEvents(),
                  settingsNative: () => fake
                },
                capabilities: (streams) =>
                  missing === 'all'
                    ? Layer.empty
                    : Layer.effectContext(
                        Effect.gen(function* () {
                          const context = yield* Layer.build(
                            makeCapabilityHandlers(streams).pipe(Layer.provide(services))
                          )
                          const key = Context.Service(DesktopRpcs.requests.get(missing).key)
                          return mode === 'omit'
                            ? Context.omit(key)(context)
                            : Context.add(context, key, { handler: null })
                        })
                      ),
                mountDownloads: true,
                coalesce: () => {
                  throw new Error('No request should acquire a coalescer')
                },
                ready: () => {
                  ready = true
                }
              }).pipe(Effect.provide(services), Effect.timeout('1 second'))
            )
          })
        )
      )
      expect(ready).toBe(false)
      expect(sends).toBe(0)
      expect(Exit.isFailure(exit)).toBe(true)
      const error = Cause.squash(exit.cause)
      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe(
        `Missing capability handler: ${missing === 'all' ? 'History.GetHistory' : missing}`
      )
      expect(native.calls).toEqual([])
    })
  }
}

it('unchanged App icon driver preserves git-base MIME, exact bytes, retention charges and cleanup', async () => {
  const { AppHost } = nativeRequire('../src/main/AppHost.service.ts')
  const { appHostLayer } = nativeRequire('../src/main/AppHost.driver.ts')
  const baseSource = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/AppHost.driver.ts'],
    { encoding: 'utf8' }
  )
  const baseline = { exports: {} }
  const baseRequire = createRequire(path.resolve('apps/desktop/src/main/AppHost.driver.ts'))
  new Function(
    'module',
    'exports',
    'require',
    transformSync(baseSource, {
      loader: 'ts',
      format: 'cjs'
    }).code
  )(baseline, baseline.exports, baseRequire)
  for (const mode of [
    'array-buffer',
    'stream',
    'default-mime',
    'icon-mime',
    'refused-mime',
    'not-ok',
    'missing-body',
    'capacity-first',
    'capacity-second',
    'read-failure',
    'cancel-failure',
    'release-failure'
  ]) {
    const traces = [[], []]
    const results = []
    const sentinel = new Error('icon provider failed')
    for (const side of [0, 1]) {
      const trace = traces[side]
      let read = 0
      let reservations = 0
      const chunks = [new Uint8Array([0, 127, 255]), new Uint8Array([1, 2])]
      const reader = {
        read() {
          trace.push(['read', read])
          if (mode === 'read-failure') {
            return Promise.reject(sentinel)
          }
          return Promise.resolve(
            read < chunks.length ? { done: false, value: chunks[read++] } : { done: true }
          )
        },
        cancel() {
          trace.push(['cancel'])
          return mode === 'cancel-failure' ? Promise.reject(sentinel) : Promise.resolve()
        },
        releaseLock() {
          trace.push(['release'])
          if (mode === 'release-failure') {
            throw sentinel
          }
        }
      }
      const response = {
        ok: mode !== 'not-ok',
        headers: {
          get(name) {
            trace.push(['header', name])
            return mode === 'default-mime'
              ? ''
              : mode === 'icon-mime'
                ? 'application/x-icon'
                : mode === 'refused-mime'
                  ? 'text/plain'
                  : 'image/png'
          }
        },
        body:
          mode === 'missing-body'
            ? undefined
            : {
                getReader() {
                  trace.push(['reader'])
                  return reader
                }
              },
        arrayBuffer() {
          trace.push(['arrayBuffer'])
          return Promise.resolve(new Uint8Array([0, 127, 255, 1, 2]).buffer)
        }
      }
      const primitives = {
        fetch(url) {
          trace.push(['fetch', url])
          return Promise.resolve(response)
        },
        base64(bytes) {
          trace.push(['base64', bytes])
          return Buffer.from(bytes).toString('base64')
        }
      }
      const retention =
        mode === 'array-buffer'
          ? undefined
          : {
              reserve(size) {
                trace.push(['reserve', size])
                reservations++
                return !(
                  (mode === 'capacity-first' && reservations === 1) ||
                  (mode === 'capacity-second' && reservations === 2)
                )
              }
            }
      const factory = side === 0 ? baseline.exports.appHostLayer : appHostLayer
      const service = await Effect.runPromise(
        Effect.provide(
          AppHost,
          factory(() => primitives)
        )
      )
      const result = await Effect.runPromiseExit(
        service
          .forCall({
            use(run) {
              trace.push(['use'])
              return run()
            }
          })
          .fetchIcon('https://fixture.test/favicon.ico', retention)
      )
      results.push(
        Exit.isSuccess(result) ? { value: result.value } : { failure: Cause.squash(result.cause) }
      )
    }
    expect(traces[1], mode).toEqual(traces[0])
    expect(results[1], mode).toEqual(results[0])
    if (results[0].failure?.original === sentinel) {
      expect(results[1].failure.original).toBe(sentinel)
    }
    if (['array-buffer', 'stream', 'cancel-failure'].includes(mode)) {
      expect(results[1].value, mode).toBe('data:image/png;base64,AH//AQI=')
    }
  }
})

it('connection validation preserves borrowed identity and the git-base malformed failure', async () => {
  const { ExtensionConnection } = await import('../src/shared/Downloads.model.ts')
  const media = await import('../src/main/lib/MediaFiles.driver.ts')
  const evaluate = (revision) => {
    const file = 'apps/desktop/src/main/ipc/BrowserCookiesRpc.layer.ts'
    const source = revision
      ? execFileSync('git', ['show', `${revision}:${file}`], { encoding: 'utf8' })
      : readFileSync(file, 'utf8')
    const module = { exports: {} }
    new Function(
      'module',
      'exports',
      'require',
      transformSync(source, { loader: 'ts', format: 'cjs' }).code
    )(module, module.exports, (id) => {
      if (id === 'effect/Effect') {
        return Effect
      }
      if (id === 'effect/Schema') {
        return nativeRequire(id)
      }
      if (id.endsWith('BrowserCookies.rpc.js')) {
        return { BrowserCookiesRpcs: { toLayer: (program) => program, of: (handlers) => handlers } }
      }
      if (id.endsWith('Downloads.model.js')) {
        return { ExtensionConnection }
      }
      if (id.endsWith('BrowserCookies.service.js')) {
        return { BrowserCookies }
      }
      if (id.endsWith('MediaFiles.driver.js')) {
        return media
      }
      if (id.endsWith('CompletionRpc.layer.js')) {
        return {
          makeCompletionRpc: () =>
            Effect.succeed(
              Object.assign((_headers, body) => body(), {
                mapped: (_headers, body, _kind, project) =>
                  Effect.flatMap(Effect.suspend(body), project)
              })
            )
        }
      }
      throw new Error(`Unexpected validation dependency ${id}`)
    })
    return module.exports.makeBrowserCookiesHandlers
  }
  for (const malformed of [false, true]) {
    const traces = [[], []]
    const results = []
    for (const [index, revision] of ['5796fdcb', undefined].entries()) {
      const nested = {
        id: 'source',
        browser: 'chrome',
        connected: true,
        sites: [],
        extra: undefined
      }
      const value = {
        activeSourceId: undefined,
        browser: undefined,
        connected: !malformed,
        lastSeenAt: undefined,
        sites: [],
        sources: [nested],
        retainedExtra: { value: 7 }
      }
      Object.defineProperty(value, 'connected', {
        enumerable: true,
        configurable: true,
        get() {
          traces[index].push('connected')
          return malformed ? 'weak' : true
        }
      })
      const effect = Effect.succeed(value)
      const handlers = await Effect.runPromise(
        evaluate(revision).pipe(
          Effect.provideService(BrowserCookies, {
            getExtensionConnection: effect,
            setExtensionSourceOrder: () => effect,
            removeExtensionSource: () => effect
          })
        )
      )
      const failures = []
      for (const [tag, payload] of [
        ['BrowserCookies.GetExtensionConnection', undefined],
        ['BrowserCookies.SetExtensionSourceOrder', { sourceIds: ['source'] }],
        ['BrowserCookies.RemoveExtensionSource', { sourceId: 'source' }]
      ]) {
        const exit = await Effect.runPromiseExit(handlers[tag](payload, { headers: {} }))
        if (malformed) {
          expect(Exit.isFailure(exit)).toBe(true)
          failures.push(Cause.squash(exit.cause).legacyMessage)
        } else {
          expect(Exit.isSuccess(exit)).toBe(true)
          if (!revision) {
            expect(exit.value).toBe(value)
            expect(exit.value.sources[0]).toBe(nested)
            expect(Reflect.ownKeys(exit.value)).toEqual(Reflect.ownKeys(value))
            expect(Object.hasOwn(exit.value, 'activeSourceId')).toBe(true)
          }
        }
      }
      results.push(failures)
    }
    expect(traces[1]).toEqual(traces[0])
    expect(results[1]).toEqual(results[0])
  }
})
