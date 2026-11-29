import { commandUtils } from './legacy/CommandUtils.entry'
import { ytdlpManager } from './ytdlp-manager'

const commands = commandUtils({ getJsRuntimeArgs: () => ytdlpManager.getJsRuntimeArgs() })
export const {
  formatYtDlpCommand,
  toSharedSettings,
  resolveFfmpegLocation,
  appendJsRuntimeArgs,
  appendYouTubeSafeExtractorArgs,
  buildVideoInfoArgs,
  buildCaptionExtractArgs,
  buildPlaylistInfoArgs
} = commands
