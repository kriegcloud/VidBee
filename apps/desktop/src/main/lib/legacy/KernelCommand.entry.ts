import path from 'node:path'
import { layer as processDriver } from '@vidbee/downloader-core/Process.driver'
import { makeRawProcessPrimitiveLayer } from '@vidbee/downloader-core-legacy/Process.layer'
import { backgroundChildSpawnOptions, lowerChildPriority } from '@vidbee/task-queue-legacy/process'
import { runLegacyPromise, runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { KernelProcess, KernelRuntime } from '../KernelRuntime.service'
import { kernelCommandLayer } from '../ytdlp-kernel-command'
import type { KernelCommandRunner } from './Kernel.entry'
import { kernelError } from './KernelRuntime.entry'

let runtime: ManagedRuntime.ManagedRuntime<KernelProcess, never>
const host = Layer.succeed(KernelRuntime, {
  path,
  platform: process.platform,
  root: '',
  bundledOnly: false,
  bundledNodePath: '',
  bundledYtDlpPath: '',
  now: Effect.sync(() => Date.now()),
  random: Effect.sync(() => Math.random()),
  uuid: Effect.succeed(''),
  activate: () => Effect.void,
  publish: () => Effect.void,
  info: () => Effect.void,
  warn: () => Effect.void,
  error: () => Effect.void,
  format: (error) => (error instanceof Error ? error.message : String(error)),
  newAbortController: () => new AbortController(),
  abortTimeout: (controller) => controller.abort(new Error('Kernel update timed out')),
  deliver: (effect) => {
    runLegacySync(runtime, effect, kernelError)
  },
  turn: Effect.callback<void>((resume) => {
    queueMicrotask(() => resume(Effect.void))
  }),
  after: (ms, effect) =>
    Effect.sync(() => {
      const timer = setTimeout(() => {
        runLegacySync(runtime, effect, kernelError)
      }, ms)
      return Effect.sync(() => clearTimeout(timer))
    })
})
const primitive = processDriver.pipe(
  Layer.provide(
    makeRawProcessPrimitiveLayer(() => runtime, kernelError, {
      options: (_spec, defaults) => ({
        env: defaults.env,
        shell: false,
        windowsHide: true,
        ...backgroundChildSpawnOptions()
      }),
      acquired: (child) => lowerChildPriority(child.pid)
    })
  )
)
runtime = ManagedRuntime.make(
  kernelCommandLayer.pipe(
    Layer.provide(Layer.merge(host, primitive)),
    Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
  )
)
export const kernelCommandProcess = runtime.runSync(KernelProcess)
export const runKernelCommand: KernelCommandRunner = (file, args, options) =>
  runLegacyPromise(runtime, kernelCommandProcess.run(file, args, options), kernelError)
