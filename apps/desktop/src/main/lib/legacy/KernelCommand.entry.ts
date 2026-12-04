import path from 'node:path'
import { rawLayer as processDriver } from '@vidbee/downloader-core/Process.driver'
import { makeRawProcessPrimitiveLayer } from '@vidbee/downloader-core-legacy/Process.layer'
import { ProcessRequests } from '@vidbee/task-queue/ProcessControl.service'
import { backgroundChildSpawnOptions, lowerChildPriority } from '@vidbee/task-queue-legacy/process'
import { runLegacyPromise, runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Scheduler from 'effect/Scheduler'
import { KernelProcess, KernelRuntime } from '../DesktopKernel.service'
import { kernelCommandLayer } from '../KernelCommand.driver'
import type { KernelCommandRunner } from './Kernel.entry'
import { kernelError } from './KernelRuntime.entry'

let runtime: ManagedRuntime.ManagedRuntime<KernelProcess, never> | undefined
let processService: typeof KernelProcess.Service | undefined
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
    runLegacySync(commandRuntime(), effect, kernelError)
  },
  turn: Effect.callback<void>((resume) => {
    queueMicrotask(() => resume(Effect.void))
  }),
  after: (ms, effect) =>
    Effect.sync(() => {
      const timer = setTimeout(() => {
        runLegacySync(commandRuntime(), effect, kernelError)
      }, ms)
      return Effect.sync(() => clearTimeout(timer))
    })
})
const stockProcess = Layer.mergeAll(
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() =>
      Effect.die(new Error('Kernel commands use the raw process lifecycle'))
    )
  ),
  Layer.succeed(ProcessRequests, {
    pid: () => Effect.die(new Error('Kernel commands use the raw process lifecycle')),
    group: () => Effect.die(new Error('Kernel commands use the raw process lifecycle')),
    tree: () => Effect.die(new Error('Kernel commands use the raw process lifecycle'))
  })
)
const primitive = processDriver.pipe(
  Layer.provide(stockProcess),
  Layer.provide(
    makeRawProcessPrimitiveLayer(
      () => {
        if (runtime === undefined) {
          throw new Error('Kernel command runtime is not initialized')
        }
        return runtime
      },
      kernelError,
      {
        options: (_spec, defaults) => ({
          env: defaults.env,
          shell: false,
          windowsHide: true,
          ...backgroundChildSpawnOptions()
        }),
        acquired: (child) => lowerChildPriority(child.pid)
      }
    )
  )
)
const commandRuntime = (): ManagedRuntime.ManagedRuntime<KernelProcess, never> => {
  if (runtime === undefined) {
    runtime = ManagedRuntime.make(
      kernelCommandLayer.pipe(
        Layer.provide(Layer.merge(host, primitive)),
        Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
      )
    )
    processService = runtime.runSync(KernelProcess)
  }
  return runtime
}
export const kernelCommandProcess = (): typeof KernelProcess.Service => {
  commandRuntime()
  if (processService === undefined) {
    throw new Error('Kernel command process is not initialized')
  }
  return processService
}
export const runKernelCommand: KernelCommandRunner = (file, args, options) =>
  runLegacyPromise(commandRuntime(), kernelCommandProcess().run(file, args, options), kernelError)
