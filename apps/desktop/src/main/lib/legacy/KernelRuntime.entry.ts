import { HostFailure as ProcessHostFailure } from '@vidbee/downloader-core/Downloader.errors'
import { runLegacyPromise, runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { KernelFailure } from '../Kernel.errors'
import { unwrapOriginal } from '../OriginalFailure.errors'

const runtime = ManagedRuntime.make(Layer.succeed(Scheduler.PreventSchedulerYield, true))
runtime.runSync(Effect.void)
export const kernelError = (cause: Cause.Cause<unknown>): unknown => {
  const error = unwrapOriginal(Cause.squash(cause))
  if (error instanceof ProcessHostFailure) {
    return error.cause ?? error
  }
  return error instanceof KernelFailure ? new Error(error.legacyMessage) : error
}
export const runKernelSync = <A, E>(effect: Effect.Effect<A, E>): A =>
  runLegacySync(runtime, effect, kernelError)
export const runKernelPromise = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  runLegacyPromise(runtime, effect, kernelError)
