import { join } from 'node:path'
import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import {
  createGithubMirrorFetch,
  preferChinaMirrors
} from '@vidbee/transcription-legacy/download-mirrors'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { app } from 'electron'
import { settingsManager } from '../../settings.compatibility'
import { scopedLoggers } from '../../utils/logger'
import { isVendoredYtDlpBuild, resolveBundledResourcesPath } from '../bundled-resources-path'
import { KernelHost } from '../DesktopKernel.service'
import { makeKernelHost } from '../KernelHost.layer'
import { readElectronLocaleHints } from '../system-locale'
import { kernelCommandProcess, runKernelCommand } from '../ytdlp-kernel-command'
import { YtDlpKernelService } from '../ytdlp-kernel-service'
import { ytdlpManager } from '../ytdlp-manager'
import { kernelError } from './KernelRuntime.entry'

let facade: YtDlpKernelService | undefined
/**
 * Return the packaged yt-dlp filename for the current platform.
 */
function getBundledYtDlpName(): string {
  if (process.platform === 'win32') {
    return 'yt-dlp.exe'
  }
  return process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp_linux'
}

/**
 * Return the packaged Node filename for the current platform.
 */
function getBundledNodeName(): string {
  return process.platform === 'win32' ? 'node.exe' : 'node'
}

const create = Effect.sync(() => {
  const ytDlpName = getBundledYtDlpName()
  const nodeName = getBundledNodeName()
  const resourcesPath = resolveBundledResourcesPath([ytDlpName, join('node', nodeName)])
  const current = new YtDlpKernelService(
    {
      activate: (paths) => ytdlpManager.activate(paths),
      bundledOnly: isVendoredYtDlpBuild(resourcesPath),
      bundledNodePath: join(resourcesPath, 'node', nodeName),
      bundledYtDlpPath: join(resourcesPath, ytDlpName),
      fetch: createGithubMirrorFetch(fetch, () =>
        preferChinaMirrors({
          ...readElectronLocaleHints(),
          mirror: settingsManager.get('downloadMirror')
        })
      ),
      kernelRoot: join(app.getPath('userData'), 'kernels', 'yt-dlp'),
      logger: {
        error: (message) => scopedLoggers.engine.error(message),
        info: (message) => scopedLoggers.engine.info(message),
        warn: (message) => scopedLoggers.engine.warn(message)
      },
      platform: process.platform,
      runCommand: runKernelCommand
    },
    kernelCommandProcess()
  )
  facade = current
  return {
    owner: current.nativeService(),
    releaseListeners: Effect.sync(() => {
      current.removeAllListeners()
    })
  }
})
let runtime: ManagedRuntime.ManagedRuntime<KernelHost, never> | undefined
let host: typeof KernelHost.Service | undefined
const kernelHostRuntime = () => {
  if (runtime === undefined || host === undefined) {
    runtime = ManagedRuntime.make(
      Layer.effect(KernelHost, makeKernelHost(create)).pipe(
        Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
      )
    )
    host = runtime.runSync(KernelHost)
  }
  return { runtime, host }
}
export function initializeYtDlpKernelService(): YtDlpKernelService {
  const current = kernelHostRuntime()
  runLegacySync(current.runtime, current.host.initialize, kernelError)
  if (facade === undefined) {
    throw new Error('yt-dlp kernel service is not initialized')
  }
  return facade
}
export function getYtDlpKernelService(): YtDlpKernelService {
  const current = kernelHostRuntime()
  runLegacySync(current.runtime, current.host.get, kernelError)
  if (facade === undefined) {
    throw new Error('yt-dlp kernel service is not initialized')
  }
  return facade
}
export function stopYtDlpKernelService(): void {
  facade?.stop()
}
