import type { DownloadRuntimeSettings } from '@vidbee/downloader-core'
import { buildGalleryDlRuntimeArgs } from '@vidbee/downloader-core-legacy'
import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { GalleryOwner } from '../BinaryRuntime.service'
import { makeGalleryDlManager } from '../gallery-dl-manager'
import { socialSessionManager } from '../social-session-manager'
import { binaryHost } from './BinaryHost.entry'
import { kernelError } from './KernelRuntime.entry'

const host = binaryHost({
  cookieArgs: (url) => socialSessionManager.cookieArgs(url),
  galleryArgs: (settings) => Effect.sync(() => buildGalleryDlRuntimeArgs(settings))
})
const runtime = ManagedRuntime.make(
  Layer.effect(GalleryOwner, makeGalleryDlManager()).pipe(
    Layer.provide(host),
    Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true))
  )
)
const owner = runtime.runSync(GalleryOwner)
class GalleryDlManager {
  private readonly native = owner
  getPath(): string {
    return runLegacySync(runtime, this.native.getPath, kernelError)
  }
  getRuntimeArgs(settings?: DownloadRuntimeSettings, url?: string): readonly string[] {
    // This original method does not depend on its receiver.
    return runLegacySync(runtime, owner.getRuntimeArgs(settings, url), kernelError)
  }
}
export const galleryDlManager = new GalleryDlManager()
