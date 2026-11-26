/** needs oracle — fix1-mutations slice `runYtDlpMetadataCommand` text in this file. */
import { spawn } from 'node:child_process'
import {
  backgroundChildSpawnOptions,
  killProcessTree,
  lowerChildPriority
} from '@vidbee/task-queue-legacy/process'
import { captureMetadata } from './MetadataProcess.driver'

/** Capture complete JSON through the shared strict process owner. */
export const runYtDlpMetadataCommand = (
  executable: string,
  args: string[],
  signal?: AbortSignal
): Promise<string> =>
  new Promise((resolve, reject) => {
    captureMetadata(
      {
        spawn: (binary, argv) =>
          spawn(binary, argv, {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            ...backgroundChildSpawnOptions()
          }),
        lowerPriority: lowerChildPriority,
        kill: (pid) => killProcessTree(pid, 'SIGKILL')
      },
      executable,
      args,
      signal,
      resolve,
      (error) => {
        reject(error)
      }
    )
  })
