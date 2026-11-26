import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Scheduler from 'effect/Scheduler'
import * as Stream from 'effect/Stream'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service.ts'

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
const baselineServer = () => {
  const modules = new Map()
  const load = (file) => {
    if (modules.has(file)) {
      return modules.get(file).exports
    }
    const text = execFileSync('git', ['show', `055ec782:${file}`], { encoding: 'utf8' })
    const code = transformSync(text, { loader: 'ts', format: 'cjs' }).code
    const module = { exports: {} }
    modules.set(file, module)
    new Function('module', 'exports', 'require', code)(module, module.exports, (id) =>
      id.startsWith('.')
        ? load(
            `${path.posix.normalize(path.posix.join(path.posix.dirname(file), id.replace(/\.js$/, '')))}.ts`
          )
        : nativeRequire(id)
    )
    return module.exports
  }
  return load('apps/desktop/src/main/FoundationServer.entry.ts').runFoundationServer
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
let baselineReplies
for (const extra of ['baseline', false, true]) {
  it(`real server composition shares its wire, codec, classifier and context (extra=${extra})`, async () => {
    const spans = []
    const tracer = Tracer.make({
      span(options) {
        spans.push(options.name)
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
          const runServer = extra === 'baseline' ? baselineServer() : runFoundationServer
          const ready = yield* Deferred.make()
          const admission = makeAdmission()
          admission.connectNow('window/1', 'window')
          const operations = yield* makeOperations(admission.operationAccount)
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
          const services = Layer.mergeAll(
            Layer.succeed(DesktopApp, {
              forCall: () => fake
            }),
            Layer.succeed(DesktopSettings, { forCall: () => fake }),
            Layer.succeed(DesktopWindow, { forCall: () => fake }),
            Layer.succeed(ApplicationOperations, operations),
            Layer.succeed(
              Downloads,
              new Proxy(fake, {
                get: (target, name) => (name === 'registerRaw' ? () => () => {} : target[name])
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
            Layer.succeed(Player, { detach: Effect.void }),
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
          const worker = yield* Effect.forkScoped(
            runServer({
              ...(extra === true
                ? {
                    capabilities: (streams) =>
                      makeCapabilityHandlers(streams).pipe(Layer.provide(services))
                  }
                : {}),
              mountDownloads: true,
              coalesce: () => ({ dispose() {}, clear() {}, flush() {}, push() {} }),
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
            }).pipe(Effect.provide(services))
          )
          yield* Deferred.await(ready)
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
          if (extra === true) {
            for (const [tag, payload, expected] of [
              ['Downloads.GetQueueStatus', undefined, { active: 1, pending: 2 }],
              [
                'History.GetHistoryCount',
                undefined,
                { active: 0, completed: 1, error: 0, cancelled: 0, total: 1 }
              ],
              ['Files.FileExists', { filePath: '/clip' }, true],
              ['Thumbnail.GetThumbnailPath', { url: 'https://example.test' }, '/thumbnail'],
              ['Player.Detach', undefined, undefined],
              ['BrowserCookies.GetBrowserProfilePath', { browser: 'chrome' }, '/profile']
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
              'Player.Detach',
              'BrowserCookies.GetBrowserProfilePath',
              'ShareCapture.Watch'
            ])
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
            for (const tag of DesktopRpcs.merge(DownloadsRpcs).requests.keys()) {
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
          if (extra !== true) {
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
            expect(replies).toEqual(baselineReplies)
          }
          expect(listeners).toBe(1)
          expect(worker.pollUnsafe()).toBeUndefined()
          yield* operations.drain
        })
      ).pipe(Effect.timeout('10 seconds'), Effect.provideService(Tracer.Tracer, tracer))
    )
  })
}

import { makeElectronWire } from '../src/main/ipc/ElectronRpcServer.driver.ts'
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
