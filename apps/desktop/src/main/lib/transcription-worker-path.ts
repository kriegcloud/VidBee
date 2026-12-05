import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { unwrapOriginal } from './OriginalFailure.errors'
import { layer } from './TranscriptionWorkerPath.layer'
import { TranscriptionWorkerPath } from './TranscriptionWorkerPath.service'

const workerPath = layer({ join, exists: existsSync })

export const resolveWorkerBundleEffect = (moduleDir: string, name = 'transcription-worker') =>
  TranscriptionWorkerPath.use((lookup) => lookup.resolve(moduleDir, name)).pipe(
    Effect.provide(workerPath)
  )

/** Resolve a native worker bundle from either the main entry or a shared chunk. */
export const resolveWorkerBundle = (moduleDir: string, name = 'transcription-worker'): string => {
  const result = Effect.runSyncExit(resolveWorkerBundleEffect(moduleDir, name))
  if (Exit.isFailure(result)) {
    throw unwrapOriginal(Cause.squash(result.cause))
  }
  return result.value
}

/** Resolve the transcription worker relative to its unchanged host module directory. */
export const resolveTranscriptionWorkerScript = (): string =>
  resolveWorkerBundle(dirname(fileURLToPath(import.meta.url)))
