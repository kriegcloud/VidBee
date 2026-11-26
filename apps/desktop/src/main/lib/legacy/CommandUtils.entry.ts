import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import {
  argumentError,
  argumentsRuntime
} from '../../../../../../packages/downloader-core-legacy/src/arguments-runtime.js'
import { makeCommandUtils } from '../CommandUtils.layer.js'
import type { CommandRuntime } from '../CommandUtils.model.js'

/**
 * Execute the strict calculations on the existing shared argument runtime.
 *
 * **Example** (Create the compatibility surface)
 *
 * ```ts
 * import { commandUtils } from './CommandUtils.entry.js';
 * commandUtils({ getJsRuntimeArgs: () => [] });
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const commandUtils = (runtime: CommandRuntime) => {
  const native = makeCommandUtils(runtime)
  return {
    ...native,
    resolveFfmpegLocation: (path: string) =>
      runLegacySync(argumentsRuntime, native.resolveFfmpegLocation(path), argumentError),
    buildVideoInfoArgs: (...args: Parameters<typeof native.buildVideoInfoArgs>) =>
      runLegacySync(argumentsRuntime, native.buildVideoInfoArgs(...args), argumentError),
    buildCaptionExtractArgs: (...args: Parameters<typeof native.buildCaptionExtractArgs>) =>
      runLegacySync(argumentsRuntime, native.buildCaptionExtractArgs(...args), argumentError),
    buildPlaylistInfoArgs: (...args: Parameters<typeof native.buildPlaylistInfoArgs>) =>
      runLegacySync(argumentsRuntime, native.buildPlaylistInfoArgs(...args), argumentError)
  }
}
