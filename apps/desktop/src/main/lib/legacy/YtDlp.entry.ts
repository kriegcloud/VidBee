import { existsSync } from 'node:fs'
import { resolveYtDlpWrapCtor } from '@vidbee/downloader-core/yt-dlp-wrap'
import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import YTDlpWrap from 'yt-dlp-wrap-plus'
import { scopedLoggers } from '../../utils/logger'
import { YtDlpOwner } from '../DesktopBinaries.service'
import { makeYtDlpManager } from '../YtDlp.service'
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
const loggers = new WeakMap<YtDlpManager, Logger>()
const sessions = new WeakMap<
  YtDlpManager,
  {
    readonly runtime: ManagedRuntime.ManagedRuntime<YtDlpOwner, never>
    readonly owner: typeof YtDlpOwner.Service
  }
>()
const openYtDlp = (manager: YtDlpManager) => {
  const existing = sessions.get(manager)
  if (existing !== undefined) {
    return existing
  }
  const logger = loggers.get(manager) ?? scopedLoggers.engine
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
  const session = { runtime, owner: runtime.runSync(YtDlpOwner) }
  sessions.set(manager, session)
  return session
}
export class YtDlpManager {
  constructor(logger: Logger = scopedLoggers.engine) {
    loggers.set(this, logger)
  }
  activate(paths: YtDlpActivation): void {
    const session = openYtDlp(this)
    runLegacySync(session.runtime, session.owner.activate(paths), kernelError)
  }
  getInstance(): InstanceType<typeof Ctor> {
    const session = openYtDlp(this)
    return runLegacySync(session.runtime, session.owner.getInstance, kernelError)
  }
  getPath(): string {
    const session = openYtDlp(this)
    return runLegacySync(session.runtime, session.owner.getPath, kernelError)
  }
  isReady(): boolean {
    const session = openYtDlp(this)
    return runLegacySync(session.runtime, session.owner.isReady, kernelError)
  }
  getJsRuntimeArgs(): string[] {
    // The private builder stays on the prototype for the frozen name list.
    void this.buildJsRuntimeArgs
    const session = openYtDlp(this)
    return runLegacySync(session.runtime, session.owner.getJsRuntimeArgs, kernelError)
  }
  /**
   * Build `--js-runtimes` for EJS. yt-dlp defaults to Deno; VidBee uses the
   * bundled Node LTS so the installer does not also ship a Deno binary.
   */
  private buildJsRuntimeArgs(managedNodePath: string): string[] {
    const runtime = (process.env.YTDLP_JS_RUNTIME || 'node').trim()
    if (!runtime || runtime === 'none') {
      return []
    }
    const overridePath = process.env.YTDLP_JS_RUNTIME_PATH?.trim()
    if (overridePath && existsSync(overridePath)) {
      return ['--js-runtimes', `${runtime}:${overridePath}`]
    }
    if (overridePath) {
      const logger = loggers.get(this) ?? scopedLoggers.engine
      logger.warn(
        `YTDLP_JS_RUNTIME_PATH does not exist; using the managed runtime: ${overridePath}`
      )
    }
    if (runtime === 'node' || runtime === 'deno') {
      return ['--js-runtimes', `${runtime}:${managedNodePath}`]
    }
    return ['--js-runtimes', runtime]
  }
}
export const ytdlpManager = new YtDlpManager()
