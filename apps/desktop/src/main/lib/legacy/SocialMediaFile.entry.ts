import { existsSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { Task } from '@vidbee/task-queue/Task.model'
import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { electronLog as log } from '../../logging/ElectronLog.driver'
import { unwrapLegacy } from '../MediaFiles.driver'
import { readSocialManifest } from '../SocialManifest.driver'
import { makeSocialMediaSelection } from '../SocialMediaSelection.model'
import { sourceFilesLayer } from '../SourceFiles.layer'
import { SourceFiles } from '../SourceFiles.service'

const resolve = makeSocialMediaSelection({
  exists: existsSync,
  read: (manifest, prefix) => readSocialManifest(manifest, { prefix, exists: existsSync }),
  warn: (message, error) => log.warn(message, error)
})

const runtime = ManagedRuntime.make(
  sourceFilesLayer({
    exists: existsSync,
    size: (path) => statSync(path).size,
    extension: extname,
    join,
    social: resolve
  })
)

/** Synchronous compatibility lookup over the single social selection/cache owner. */
export const resolveLegacySocialMediaFile = (task: Readonly<Task>): string | null =>
  runLegacySync(runtime, resolve(task), (cause) => unwrapLegacy(Cause.squash(cause)))

/** Synchronous source lookup bound to the same filesystem and social cache owner. */
export const resolveTaskSourceFile = (task: Readonly<Task>): string | null =>
  runLegacySync(
    runtime,
    SourceFiles.use((files) => files.resolve(task)),
    (cause) => unwrapLegacy(Cause.squash(cause))
  )
