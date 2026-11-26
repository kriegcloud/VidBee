import { randomUUID } from 'node:crypto'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { ipcMain } from 'electron'
import { APP_PROTOCOL_SCHEME } from '../../shared/constants'
import { runFoundationServer } from '../FoundationServer.entry'
import { makeElectronWire } from '../ipc/ElectronRpcServer.driver'
import { layer as downloadsLayer } from '../lib/Downloads.layer'
import { registerFoundationDisposal } from '../lib/foundation-disposal'
import { createKeyedCoalescer } from '../lib/ipc-coalescer'
import { metadataLayer } from '../lib/legacy/DesktopMetadataHost.entry'
import { deeplinkHostLayer } from '../lib/legacy/DownloadsDeeplink.entry'
import { facadeHostLayer } from '../lib/legacy/DownloadsFacade.entry'
import { ApplicationOperations } from '../runtime/ApplicationOperations.service'
import {
  closeLegacyNativeAdmission,
  drainLegacyNative,
  foundationAdmission,
  foundationEvents,
  foundationRuntime,
  foundationServicesLayer,
  nativeSettingsEffects
} from './foundation-runtime'
import { foundationWindowRole } from './foundation-windows'

const downloadsHosts = downloadsLayer.pipe(
  Layer.provide(facadeHostLayer),
  Layer.provide(metadataLayer),
  Layer.provide(deeplinkHostLayer)
)
const foundationTransportRuntime = ManagedRuntime.make(
  Layer.mergeAll(foundationServicesLayer, facadeHostLayer, deeplinkHostLayer, downloadsHosts)
)
let server: ReturnType<typeof foundationTransportRuntime.runFork> | undefined
let stopping: Promise<void> | undefined
export const startFoundationTransport = (): void => {
  if (server) {
    return
  }
  const wire = makeElectronWire({
    ipc: ipcMain,
    authority: {
      packagedRendererUrl: `${APP_PROTOCOL_SCHEME}renderer/index.html`,
      ...(process.env.ELECTRON_RENDERER_URL
        ? { developmentRendererUrl: process.env.PORTLESS_URL || process.env.ELECTRON_RENDERER_URL }
        : {}),
      registeredRole: foundationWindowRole,
      allowsProcedure: (role, tag) =>
        role === 'visible' ||
        tag === 'App.GetPlatform' ||
        tag === 'App.GetVersion' ||
        tag === 'Settings.WatchChanged' ||
        tag === 'Settings.Get' ||
        tag === 'Settings.GetAll'
    }
  })
  let ready = false
  const running = foundationTransportRuntime.runFork(
    runFoundationServer({
      wire,
      admission: foundationAdmission,
      handlers: {
        events: foundationEvents,
        settingsNative: nativeSettingsEffects,
        epoch: randomUUID()
      },
      mountDownloads: true,
      coalesce: createKeyedCoalescer,
      ready: () => {
        ready = true
      }
    }),
    { scheduler: new Scheduler.MixedScheduler('sync') }
  )
  running.currentDispatcher.flush()
  if (!ready) {
    running.interruptUnsafe()
    throw new Error('Foundation transport failed to initialize')
  }
  server = running
  registerFoundationDisposal(stopFoundationTransport)
}
export const stopFoundationTransport = (): Promise<void> => {
  stopping ??= foundationRuntime
    .runPromise(
      Effect.gen(function* () {
        const operations = yield* ApplicationOperations
        closeLegacyNativeAdmission()
        yield* operations.closeAdmission
        if (server) {
          yield* Fiber.interrupt(server)
        }
        yield* operations.drain
        yield* drainLegacyNative
      })
    )
    .then(() => foundationRuntime.dispose())
  return stopping
}
