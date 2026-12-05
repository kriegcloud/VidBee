import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { resolveWorkerBundle as lookup } from './TranscriptionWorkerPath.driver'

/** Resolve a native worker bundle from either the main entry or a shared chunk. */
export const resolveWorkerBundle = (moduleDir: string, name = 'transcription-worker'): string =>
  lookup({ moduleDir, name }, { join, exists: existsSync })
