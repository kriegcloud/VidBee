import { resolveYtDlpWrapCtor } from '@vidbee/downloader-core/yt-dlp-wrap'
import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import type * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import YTDlpWrap from 'yt-dlp-wrap-plus'
import { scopedLoggers } from '../../utils/logger'
import { YtDlpOwner } from '../BinaryRuntime.service'
import { makeYtDlpManager } from '../ytdlp-manager'
import { binaryHost } from './BinaryHost.entry'
import { kernelError } from './KernelRuntime.entry'

const Ctor = resolveYtDlpWrapCtor<typeof YTDlpWrap>(YTDlpWrap)
export interface YtDlpActivation {
  jsRuntimePath: string
  ytDlpPath: string
}
interface Logger {
  info: (message: string) => void
  warn: (message: string) => void
}
export class YtDlpManager {
  private readonly owner: typeof YtDlpOwner.Service
  private readonly run: <A, E>(effect: Effect.Effect<A, E>) => A
  constructor(logger: Logger = scopedLoggers.engine) {
    const host = binaryHost({
      newWrapper: (file) => new Ctor(file),
      info: (message) => logger.info(message),
      warn: (message) => logger.warn(message)
    })
    const runtime = ManagedRuntime.make(
      Layer.effect(YtDlpOwner, makeYtDlpManager()).pipe(
        Layer.provide(host),
        Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
      )
    )
    this.owner = runtime.runSync(YtDlpOwner)
    this.run = (effect) => runLegacySync(runtime, effect, kernelError)
  }
  activate(paths: YtDlpActivation): void {
    this.run(this.owner.activate(paths))
  }
  getInstance(): InstanceType<typeof Ctor> {
    return this.run(this.owner.getInstance)
  }
  getPath(): string {
    return this.run(this.owner.getPath)
  }
  isReady(): boolean {
    return this.run(this.owner.isReady)
  }
  getJsRuntimeArgs(): string[] {
    return this.run(this.owner.getJsRuntimeArgs)
  }
}
export const ytdlpManager = new YtDlpManager()
