import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DownloadRuntimeSettings } from '@vidbee/downloader-core'
import { buildGalleryDlRuntimeArgs } from '@vidbee/downloader-core-legacy'
import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { scopedLoggers } from '../../utils/logger'
import { resolveBundledResourcesPath } from '../bundled-resources-path'
import { GalleryOwner } from '../DesktopBinaries.service'
import { makeGalleryDlManager } from '../Gallery.service'
import { socialSessionManager } from '../social-session-manager'
import { binaryHost } from './BinaryHost.entry'
import { kernelError } from './KernelRuntime.entry'

const host = binaryHost({
  cookieArgs: (url) => socialSessionManager.cookieArgs(url),
  galleryArgs: (settings) => Effect.sync(() => buildGalleryDlRuntimeArgs(settings))
})
let runtime: ManagedRuntime.ManagedRuntime<GalleryOwner, never> | undefined
let owner: typeof GalleryOwner.Service | undefined
const ensureGallery = () => {
  if (runtime === undefined || owner === undefined) {
    runtime = ManagedRuntime.make(
      Layer.effect(GalleryOwner, makeGalleryDlManager()).pipe(
        Layer.provide(host),
        Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
      )
    )
    owner = runtime.runSync(GalleryOwner)
  }
  return { runtime, owner }
}
class GalleryDlManager {
  getPath(): string {
    // The private resolver stays on the prototype for the frozen name list.
    void this.resolvePath
    const current = ensureGallery()
    return runLegacySync(current.runtime, current.owner.getPath, kernelError)
  }
  getRuntimeArgs(settings?: DownloadRuntimeSettings, url?: string): readonly string[] {
    // This original method does not depend on its receiver.
    const current = ensureGallery()
    return runLegacySync(current.runtime, current.owner.getRuntimeArgs(settings, url), kernelError)
  }
  private getBundledName(): string {
    if (process.platform === 'win32') {
      return 'gallery-dl.exe'
    }
    if (process.platform === 'darwin') {
      return 'gallery-dl_macos'
    }
    return 'gallery-dl_linux'
  }
  private resolvePath(): string {
    const override = process.env.GALLERY_DL_PATH?.trim()
    if (override) {
      if (!fs.existsSync(override)) {
        throw new Error(`GALLERY_DL_PATH does not exist: ${override}`)
      }
      return override
    }
    const bundledName = this.getBundledName()
    const resourcesPath = resolveBundledResourcesPath([bundledName])
    const bundledPath = path.join(resourcesPath, bundledName)
    if (fs.existsSync(bundledPath)) {
      if (os.platform() !== 'win32') {
        try {
          fs.chmodSync(bundledPath, 0o755)
        } catch (error) {
          scopedLoggers.engine.warn('Failed to set gallery-dl executable permission:', error)
        }
      }
      return bundledPath
    }
    try {
      const lookupCommand = process.platform === 'win32' ? 'where' : 'which'
      const candidates = execFileSync(lookupCommand, ['gallery-dl'], {
        stdio: ['ignore', 'pipe', 'ignore']
      })
        .toString()
        .split(/\r?\n/)
        .map((candidate) => candidate.trim())
        .filter(Boolean)
      const resolved = candidates.find((candidate) => fs.existsSync(candidate))
      if (resolved) {
        return resolved
      }
    } catch {
      // Fall through to the actionable error below.
    }
    throw new Error(
      `gallery-dl binary not found. Set GALLERY_DL_PATH or package ${bundledName} in resources.`
    )
  }
}
export const galleryDlManager = new GalleryDlManager()
