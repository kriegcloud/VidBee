import { runLegacyPromise, runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import type * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { FfmpegOwner } from '../BinaryRuntime.service'
import { makeFfmpegManager } from '../ffmpeg-manager'
import { binaryHost } from './BinaryHost.entry'
import { kernelError } from './KernelRuntime.entry'

const runtime = ManagedRuntime.make(
  Layer.effect(FfmpegOwner, makeFfmpegManager()).pipe(
    Layer.provide(binaryHost()),
    Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
  )
)
const owner = runtime.runSync(FfmpegOwner)
// Preserve the original async method's adoption of the shared initialization
// chain. This runner awaits the native completion; the public async method
// adopts that Promise. The cached branch still returns its value immediately.
const adopt = async <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  await runLegacyPromise(runtime, effect, kernelError).then((value) => value)
class FfmpegManager {
  private readonly native = owner
  initialize(): Promise<void> {
    // The old async method rejects an invalid receiver; it never throws it synchronously.
    try {
      return runLegacyPromise(runtime, this.native.initialize, kernelError)
    } catch (error) {
      return Promise.reject(error)
    }
  }
  async ensureInitialized(): Promise<string> {
    const cached = runLegacySync(runtime, this.native.getCachedPath, kernelError)
    if (cached !== null) {
      return cached
    }
    return adopt(this.native.ensureInitialized)
  }
  async isReady(): Promise<boolean> {
    try {
      const cached = runLegacySync(runtime, this.native.getCachedPath, kernelError)
      return await (cached === null
        ? adopt(this.native.isReady).then((value) => value)
        : runLegacyPromise(runtime, this.native.isReady, kernelError))
    } catch {
      return false
    }
  }
  getPath(): string {
    return runLegacySync(runtime, this.native.getPath, kernelError)
  }
}
export const ffmpegManager = new FfmpegManager()
