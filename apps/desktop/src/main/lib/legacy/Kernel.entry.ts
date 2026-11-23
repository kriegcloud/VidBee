import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createReadStream, createWriteStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { runLegacyPromise, runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import type { YtDlpKernelStatus } from '../../../shared/types'
import { desktopKernelLayer } from '../DesktopKernel.layer'
import { KernelOwner, KernelProcess, KernelRuntime } from '../DesktopKernel.service'
import { KernelFailure } from '../Kernel.errors'
import type { KernelPersistentStateInput } from '../Kernel.model'
import { kernelFilesLayer } from '../KernelFiles.driver'
import { kernelHttpLayer } from '../KernelHttp.driver'
import { kernelProcessFromPrimitive } from '../KernelProcess.driver'
import { unwrapOriginal } from '../OriginalFailure.errors'
import { kernelError } from './KernelRuntime.entry'
import { stateDiagnostic } from './KernelStateDiagnostic.entry'

type Mutable<T> = T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T
export type KernelPersistentState = Mutable<KernelPersistentStateInput>
export interface KernelCommandResult {
  stdout: string
  stderr: string
}
export interface KernelCommandOptions {
  signal?: AbortSignal
  timeoutMs: number
}
export type KernelCommandRunner = (
  executable: string,
  args: string[],
  options: KernelCommandOptions
) => Promise<KernelCommandResult>
interface KernelActivation {
  jsRuntimePath: string
  ytDlpPath: string
}
interface KernelLogger {
  error: (message: string) => void
  info: (message: string) => void
  warn: (message: string) => void
}
export interface YtDlpKernelServiceOptions {
  activate: (paths: KernelActivation) => void
  bundledOnly?: boolean
  bundledNodePath: string
  bundledYtDlpPath: string
  fetch: typeof fetch
  kernelRoot: string
  logger?: KernelLogger
  now?: () => number
  platform: string
  random?: () => number
  runCommand: KernelCommandRunner
}
// Fetch's body and Node's web stream types do not overlap. Pass the runtime
// value through so Readable.fromWeb raises ERR_INVALID_ARG_TYPE itself.
const fromWeb = Readable.fromWeb as (body: unknown) => ReturnType<typeof Readable.fromWeb>
const silent: KernelLogger = {
  error: () => undefined,
  info: () => undefined,
  warn: () => undefined
}
const format = (value: unknown, stack: boolean): string => {
  const unwrapped = unwrapOriginal(value)
  const error = unwrapped instanceof KernelFailure ? new Error(unwrapped.legacyMessage) : unwrapped
  return error instanceof Error
    ? stack
      ? error.stack?.trim() || error.message
      : String(error)
    : String(error)
}
/** Compatibility owns only callable/EventEmitter/Promise identity and primitive host adaptation. */
export class YtDlpKernelService extends EventEmitter {
  private readonly native: typeof KernelOwner.Service
  private readonly sync: <A, E>(effect: Effect.Effect<A, E>) => A
  private readonly promise: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>
  private preparePromise: Promise<boolean> | null = null
  private updatePromise: Promise<void> | null = null
  constructor(input: YtDlpKernelServiceOptions, process?: typeof KernelProcess.Service) {
    super()
    const options = { ...input, logger: input.logger ?? silent }
    let runtime: ManagedRuntime.ManagedRuntime<KernelOwner, never>
    const host = Layer.succeed(KernelRuntime, {
      path,
      platform: options.platform,
      bundledOnly: Boolean(options.bundledOnly),
      bundledNodePath: options.bundledNodePath,
      bundledYtDlpPath: options.bundledYtDlpPath,
      root: options.kernelRoot,
      now: Effect.sync(() => options.now?.() ?? Date.now()),
      random: Effect.sync(() => options.random?.() ?? Math.random()),
      uuid: Effect.sync(randomUUID),
      activate: (paths) => Effect.sync(() => options.activate(paths)),
      publish: (status) =>
        Effect.sync(() => {
          this.emit('status', status)
        }),
      info: (text) => Effect.sync(() => options.logger?.info(text)),
      warn: (text) => Effect.sync(() => options.logger?.warn(text)),
      error: (text) => Effect.sync(() => options.logger?.error(text)),
      format,
      stateDiagnostic,
      newAbortController: () => new AbortController(),
      abortTimeout: (controller) => controller.abort(new Error('Kernel update timed out')),
      facadePrepare: Effect.promise(() => this.prepare()),
      facadeCheck: Effect.sync(() => {
        void this.checkForUpdates()
      }),
      deliver: (effect) => {
        runLegacySync(runtime, effect, kernelError)
      },
      turn: Effect.callback<void>((resume) => {
        queueMicrotask(() => resume(Effect.void))
      }),
      after: (ms, effect) =>
        Effect.sync(() => {
          const timer = setTimeout(() => {
            void runLegacyPromise(runtime, effect, kernelError)
          }, ms)
          return Effect.sync(() => clearTimeout(timer))
        })
    })
    const fileDriver = kernelFilesLayer({
      stat: (file) => fs.stat(file),
      list: (file) => fs.readdir(file, { withFileTypes: true }),
      read: (file) => fs.readFile(file, 'utf8'),
      write: (file, text) => fs.writeFile(file, text, 'utf8'),
      mkdir: (file, recursive) => fs.mkdir(file, { recursive }),
      copy: (from, to) => fs.copyFile(from, to),
      copyProgress: (from, to, bytes) =>
        pipeline(
          createReadStream(from),
          new Transform({
            transform(chunk: Buffer, _encoding, callback) {
              bytes(chunk.length)
              callback(null, chunk)
            }
          }),
          createWriteStream(to)
        ),
      rename: (from, to) => fs.rename(from, to),
      remove: (file) => fs.rm(file, { force: true, recursive: true }),
      removeFile: (file) => fs.rm(file, { force: true }),
      chmod: (file) => fs.chmod(file, 0o755),
      hash: (file) => {
        const hash = createHash('sha256')
        return pipeline(createReadStream(file), hash).then(() => hash.digest('hex'))
      },
      parse: (text) => JSON.parse(text),
      stringify: (value) => JSON.stringify(value, null, 2) ?? 'undefined'
    })
    const httpDriver = kernelHttpLayer((url, signal) =>
      options
        .fetch(url, { headers: { 'User-Agent': 'VidBee-Desktop' }, signal })
        .then((response) => ({
          get ok() {
            return response.ok
          },
          get status() {
            return response.status
          },
          get hasBody() {
            return Boolean(response.body)
          },
          copyTo: (file, signal) =>
            pipeline(fromWeb(response.body), createWriteStream(file), { signal })
        }))
    )
    const processDriver =
      process === undefined
        ? kernelProcessFromPrimitive((file, args, command) =>
            options.runCommand(file, [...args], command)
          )
        : Layer.succeed(KernelProcess, process)
    const dependencies = Layer.mergeAll(fileDriver, httpDriver, processDriver).pipe(
      Layer.provide(host)
    )
    runtime = ManagedRuntime.make(
      desktopKernelLayer.pipe(
        Layer.provide(Layer.merge(dependencies, host)),
        Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
      )
    )
    this.native = runtime.runSync(KernelOwner)
    this.sync = (effect) => runLegacySync(runtime, effect, kernelError)
    this.promise = (effect) => runLegacyPromise(runtime, effect, kernelError)
  }
  nativeService(): typeof KernelOwner.Service {
    return this.native
  }
  getStatus(): YtDlpKernelStatus {
    return this.sync(this.native.getStatus)
  }
  prepare(): Promise<boolean> {
    if (!this.preparePromise) {
      this.preparePromise = this.promise(this.native.prepare).finally(() => {
        this.preparePromise = null
      })
    }
    return this.preparePromise
  }
  checkForUpdates(): Promise<void> {
    if (!this.updatePromise) {
      this.updatePromise = this.promise(this.native.checkForUpdates).finally(() => {
        this.updatePromise = null
      })
    }
    return this.updatePromise
  }
  startBackgroundUpdates(): void {
    this.sync(this.native.startBackgroundUpdates)
  }
  stop(): void {
    this.sync(this.native.stop)
    this.removeAllListeners()
  }
}
