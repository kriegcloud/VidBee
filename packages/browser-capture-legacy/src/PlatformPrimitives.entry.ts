import type * as Cause from 'effect/Cause'
import type * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { DownloadProcess } from '@vidbee/downloader-core/DownloadProcess.service'
import { LegacyTiming } from '@vidbee/task-queue/LegacyTiming.service'
import { CaptureFiles } from '../../browser-capture/src/CaptureFiles.service.js'
import { CaptureTimers } from '../../browser-capture/src/CaptureTimers.service.js'
import { CapturePlatformLive } from '../../browser-capture/src/CapturePlatform.layer.js'
import type { NativeHostCapabilities } from '../../browser-capture/src/CaptureHost.driver.js'
import { makeProcessLayer } from '../../downloader-core-legacy/src/Process.layer.js'
import { legacyCaptureHost, legacyCaptureFiles, makeLegacyCaptureTimers, captureRawInvocation } from './CapturePlatform.layer.js'
/** Compose exact primitives against the receiving owner, retaining callback logger/context and scheduler policy. */
export const makeQualifiedCapturePlatformLayer = <R, ER>(
  runtime: () => ManagedRuntime.ManagedRuntime<R, ER>,
  mapError: (cause: Cause.Cause<unknown>) => unknown,
  capabilities: NativeHostCapabilities,
) => Layer.unwrap(Effect.gen(function* () {
  const process = yield* DownloadProcess
  const files = yield* CaptureFiles
  const timers = yield* CaptureTimers
  const timing = yield* LegacyTiming
  return CapturePlatformLive({...capabilities, discovery:legacyCaptureHost, qualifiedPrimitives:{process,files,timers,timing}})
})).pipe(Layer.provide(Layer.mergeAll(
  legacyCaptureFiles,
  makeLegacyCaptureTimers(runtime,mapError),
  makeProcessLayer(runtime,mapError,captureRawInvocation),
  Layer.succeed(LegacyTiming,{turn:()=>Effect.callback<void>(resume=>{queueMicrotask(()=>resume(Effect.void))})}),
)))
