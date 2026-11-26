import { existsSync } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { isNativelyPlayableAudio } from '../../../shared/utils/native-playable'
import { setAppIconMenuState } from '../../lib/app-icon-menu'
import { ffmpegManager } from '../../lib/ffmpeg-manager'
import { layer as playerLayer } from '../../lib/Player.layer'
import { preparePlayableMedia } from '../../lib/playable-media'
import { getPlayerHost } from '../../lib/player-host'
import { scopedLoggers } from '../../utils/logger'

/** Bind native player preparation to the existing ffmpeg, preview and menu owners. */
export const playerSupplierLayer = playerLayer({
  generation: {
    advance: () => getPlayerHost().borrowRpcGeneration().advance(),
    current: () => getPlayerHost().borrowRpcGeneration().current()
  },
  cacheDir: () => path.join(app.getPath('userData'), 'html5-preview'),
  exists: existsSync,
  initialize: () => ffmpegManager.ensureInitialized(),
  getPath: () => ffmpegManager.getPath(),
  ffmpegPath: () => Promise.resolve(ffmpegManager.getPath()),
  prepare: (ffmpegPath, filePath, cacheDir) =>
    preparePlayableMedia(ffmpegPath, filePath, { cacheDir }),
  nativeAudio: isNativelyPlayableAudio,
  logInfo: (message, mode, playablePath) => scopedLoggers.player.info(message, mode, playablePath),
  logWarn: (message, filePath, error) => scopedLoggers.player.warn(message, filePath, error),
  syncIconMenu: setAppIconMenuState
})
