import { spawn } from 'node:child_process'
import {
  backgroundChildSpawnOptions,
  killProcessTree,
  lowerChildPriority
} from '@vidbee/task-queue-legacy/process'
import * as Layer from 'effect/Layer'
import { MetadataProcessHost } from '../MetadataProcessHost.service.js'

/**
 * Supplies yt-dlp metadata process execution from the legacy stack.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { metadataProcessHostLayer } from "./MetadataProcess.entry.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(metadataProcessHostLayer) === true;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const metadataProcessHostLayer = Layer.succeed(
  MetadataProcessHost,
  MetadataProcessHost.of({
    spawn: (executable, args) =>
      spawn(executable, [...args], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        ...backgroundChildSpawnOptions()
      }),
    lowerPriority: lowerChildPriority,
    kill: (pid) => killProcessTree(pid, 'SIGKILL')
  })
)
