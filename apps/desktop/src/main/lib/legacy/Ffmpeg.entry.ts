import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runLegacyPromise, runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import type * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { scopedLoggers } from '../../utils/logger'
import { resolveBundledResourcesPath } from '../bundled-resources-path'
import { FfmpegOwner } from '../DesktopBinaries.service'
import { makeFfmpegManager } from '../Ffmpeg.service'
import { binaryHost } from './BinaryHost.entry'
import { kernelError } from './KernelRuntime.entry'

let runtime: ManagedRuntime.ManagedRuntime<FfmpegOwner, never> | undefined
let owner: typeof FfmpegOwner.Service | undefined
const ensureFfmpeg = () => {
  if (runtime === undefined || owner === undefined) {
    runtime = ManagedRuntime.make(
      Layer.effect(FfmpegOwner, makeFfmpegManager()).pipe(
        Layer.provide(binaryHost()),
        Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
      )
    )
    owner = runtime.runSync(FfmpegOwner)
  }
  return { runtime, owner }
}
// Preserve the original async method's adoption of the shared initialization
// chain. This runner awaits the native completion; the public async method
// adopts that Promise. The cached branch still returns its value immediately.
const adopt = async <A, E>(effect: Effect.Effect<A, E>): Promise<A> => {
  const current = ensureFfmpeg()
  return await runLegacyPromise(current.runtime, effect, kernelError).then((value) => value)
}
class FfmpegManager {
  // The historical cache lived on the receiver. It stays null so a missing
  // receiver still throws TypeError at `this.ffmpegPath`, while a real instance
  // reads the strict owner's cache.
  private readonly ffmpegPath: string | null = null
  initialize(): Promise<void> {
    try {
      // The old async method rejects an invalid receiver; it never throws it synchronously.
      // The private finder stays on the prototype for the frozen name list.
      void this.findFfmpegBinary
      void this.ffmpegPath
    } catch (error) {
      return Promise.reject(error)
    }
    const current = ensureFfmpeg()
    return runLegacyPromise(current.runtime, current.owner.initialize, kernelError)
  }
  getPath(): string {
    if (!this.ffmpegPath) {
      const current = ensureFfmpeg()
      return runLegacySync(current.runtime, current.owner.getPath, kernelError)
    }
    return this.ffmpegPath
  }
  async isReady(): Promise<boolean> {
    try {
      void this.ffmpegPath
      const current = ensureFfmpeg()
      const cached = runLegacySync(current.runtime, current.owner.getCachedPath, kernelError)
      return await (cached === null
        ? adopt(current.owner.isReady).then((value) => value)
        : runLegacyPromise(current.runtime, current.owner.isReady, kernelError))
    } catch {
      return false
    }
  }
  async ensureInitialized(): Promise<string> {
    if (this.ffmpegPath) {
      return this.ffmpegPath
    }
    const current = ensureFfmpeg()
    const cached = runLegacySync(current.runtime, current.owner.getCachedPath, kernelError)
    if (cached !== null) {
      return cached
    }
    return adopt(current.owner.ensureInitialized)
  }
  private getResourcesPath(): string {
    return resolveBundledResourcesPath(['ffmpeg'])
  }
  /**
   * Resolve the bundled ffmpeg binary, validating that ffprobe is colocated.
   *
   * The desktop app deliberately uses ONLY its shipped ffmpeg/ffprobe (under
   * resources/ffmpeg/). FFMPEG_PATH and any system install are ignored so the
   * runtime behaves identically everywhere and can't break on an incompatible
   * system ffmpeg.
   */
  private async findFfmpegBinary(): Promise<string> {
    const platform = os.platform()
    const ffmpegFileName = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    const ffprobeFileName = platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
    const bundledDir = path.join(this.getResourcesPath(), 'ffmpeg')
    const ffmpegPath = path.join(bundledDir, ffmpegFileName)
    const ffprobePath = path.join(bundledDir, ffprobeFileName)
    if (!(fs.existsSync(ffmpegPath) && fs.existsSync(ffprobePath))) {
      throw new Error(
        `Bundled ffmpeg/ffprobe not found in ${bundledDir}. Ensure they are packaged under resources/ffmpeg/.`
      )
    }
    if (platform !== 'win32') {
      try {
        for (const binaryPath of [ffmpegPath, ffprobePath]) {
          try {
            fs.accessSync(binaryPath, fs.constants.X_OK)
          } catch {
            fs.chmodSync(binaryPath, 0o755)
          }
        }
      } catch (error) {
        scopedLoggers.engine.warn('Failed to set executable permission on bundled ffmpeg:', error)
      }
    }
    scopedLoggers.engine.info('Using bundled ffmpeg:', ffmpegPath)
    return ffmpegPath
  }
}
export const ffmpegManager = new FfmpegManager()
