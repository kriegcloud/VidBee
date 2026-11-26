import { existsSync, statSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { runLegacyPromise } from '@vidbee/task-queue-legacy/runtime'
import { enqueueTranscription } from '@vidbee/transcription-legacy'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as S from 'effect/Schema'
import { DownloadHistoryItem as HistoryObservation } from '../../../shared/Downloads.model'
import type { DownloadHistoryItem } from '../../../shared/types'
import { projectHistory } from '../DownloadProjection.program'
import type { ImportLocalMediaInput, ImportLocalMediaResult } from '../import-local-media'
import { makeLocalImport } from '../LocalImport.layer'
import { carry, tryHost, unwrapLegacy } from '../MediaFiles.driver'
import { resolveLegacySocialMediaFile } from '../social-media-file'

// The old declaration narrows metadata that the actual projector forwards
// unchanged. Validate the native observation, retaining the legacy typed view
// and the same result/metadata references at this compatibility boundary.
const LegacyHistoryObservation = S.declare<DownloadHistoryItem | null>(
  (value): value is DownloadHistoryItem | null => value === null || S.is(HistoryObservation)(value)
)
const observeHistory = S.decodeUnknownSync(LegacyHistoryObservation)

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
      projectHistory: (task) =>
        projectHistory(task, {
          basename,
          social: (row) => sync(() => resolveLegacySocialMediaFile(row))
        }).pipe(Effect.map(observeHistory))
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
