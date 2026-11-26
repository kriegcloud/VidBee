import { existsSync, statSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { runLegacyPromise } from '@vidbee/task-queue-legacy/runtime'
import { enqueueTranscription } from '@vidbee/transcription-legacy'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import type { ImportLocalMediaInput, ImportLocalMediaResult } from '../import-local-media'
import { makeLocalImport } from '../LocalImport.layer'
import { carry, tryHost, unwrapLegacy } from '../MediaFiles.driver'
import { projectTaskForRendererHistory } from '../projection'

const runtime = ManagedRuntime.make(Layer.empty)
runtime.runSync(Effect.void)
const sync = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => carry('localImport.compatibility', error) })

/**
 * Retained Promise entry over the native serial import owner. The caller lends
 * its queue and transcript store; the module retains one warmed runtime.
 */
export const importLocalMediaFiles = (
  input: ImportLocalMediaInput
): Promise<ImportLocalMediaResult> => {
  const owner = makeLocalImport({
    host: {
      resolve,
      basename,
      dirname,
      windows: process.platform === 'win32',
      exists: (path) => sync(() => existsSync(path)),
      size: (path) => sync(() => statSync(path).size),
      get: (id) => sync(() => input.queue.get(id)),
      list: (query) => sync(() => input.queue.list(query)),
      importCompleted: (request) =>
        tryHost('localImport.importCompleted', () => input.queue.importCompleted(request))
    },
    options: input,
    projection: {
      projectHistory: (task) => sync(() => projectTaskForRendererHistory(task))
    },
    transcript: {
      enqueueImported: (request) =>
        tryHost('localImport.enqueueTranscription', () =>
          enqueueTranscription({ queue: input.queue, store: input.store, ...request })
        ).pipe(Effect.asVoid)
    }
  })
  return runLegacyPromise(runtime, owner.importPaths(input.paths), (cause) =>
    unwrapLegacy(Cause.squash(cause))
  )
}
