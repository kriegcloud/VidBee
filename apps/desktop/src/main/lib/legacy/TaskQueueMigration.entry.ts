import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { makeJsonSyntax } from '../JsonSyntax.driver'
import { JsonSyntax } from '../JsonSyntax.service'
import { unwrapLegacy } from '../MediaFiles.driver'
import type { MigrationSourceHost } from '../MigrationSource.driver'
import { readMigrationSession } from '../MigrationSource.driver'
import type { MigrationHost } from '../TaskQueueMigration.layer'
import { taskQueueMigrationLayer } from '../TaskQueueMigration.layer'
import type { MigrateResult } from '../TaskQueueMigration.service'
import { TaskQueueMigration } from '../TaskQueueMigration.service'
import { parseNativeMigrationJson } from './JsonSyntaxHost.entry'

const runtime = ManagedRuntime.make(Layer.empty)
runtime.runSync(Effect.void)

/**
 * Binds the startup host once and retains the old synchronous, zero-argument
 * migration signature over the native orchestration. The application composition
 * supplies its filesystem, source reader and startup database acquisition.
 */
export const makeTaskQueueMigrationEntry = (host: MigrationHost) => {
  const migration = TaskQueueMigration.use((owner) => owner.migrate).pipe(
    Effect.provide(taskQueueMigrationLayer(host))
  )
  return {
    runDesktopTaskQueueMigration: (): MigrateResult =>
      runLegacySync(runtime, migration, (cause) => unwrapLegacy(Cause.squash(cause)))
  }
}

/** Binds the native source algorithm to synchronous startup I/O on the same warmed runtime. */
export const makeMigrationSourceReader = (host: MigrationSourceHost) => (path: string) =>
  runLegacySync(
    runtime,
    readMigrationSession(path, host).pipe(
      Effect.provideService(JsonSyntax, makeJsonSyntax(parseNativeMigrationJson))
    ),
    (cause) => unwrapLegacy(Cause.squash(cause))
  )
