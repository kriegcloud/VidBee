import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { runFoundation, runFoundationPromise } from '../../legacy/foundation-runtime'
import { scopedLoggers } from '../../utils/logger'
import { VideoSubtitleExport } from '../DesktopTranscript.service'
import {
  broadcastProgress,
  installVideoSubtitleExportOperations,
  isNonEmptyFile,
  pickExportPath,
  probeDurationMs,
  removeIfExists,
  renameOrCopy,
  resolveFfmpegPath,
  runExportFfmpeg
} from '../export-video-subtitles'
import { buildHardSubtitleBurnArgs, buildSoftSubtitleMuxArgs } from '../export-video-subtitles-args'
import { originalFailure } from '../OriginalFailure.errors'
import { probeMediaCodecs, resolveFfprobePath, stagingOutputPath } from '../playable-media'
import { videoSubtitleExportLayer } from '../VideoSubtitleExport.layer'

const logger = scopedLoggers.engine
const COPY_AUDIO_CODECS = new Set(['aac', 'mp3'])

const carry = (original: unknown) =>
  originalFailure({
    original,
    operation: 'ExportVideo',
    legacyMessage: original instanceof Error ? original.message : String(original)
  })

const sync = <A>(run: () => A) => Effect.try({ try: run, catch: carry })
const promise = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: carry })

const nativeExport = videoSubtitleExportLayer({
  normalize: (file) => sync(() => path.normalize(file)),
  resolve: (file) => sync(() => path.resolve(file)),
  exists: (file) => sync(() => existsSync(file)),
  nonEmpty: (file) => sync(() => isNonEmptyFile(file)),
  ffmpeg: promise(() => resolveFfmpegPath()),
  probe: (ffmpeg, source) => promise(() => probeMediaCodecs(resolveFfprobePath(ffmpeg), source)),
  pick: (fileName, mode) => promise(() => pickExportPath(fileName, mode)),
  makeController: () => new AbortController(),
  combineSignals: (local, caller) => AbortSignal.any([local, caller]),
  subtitlePath: (mode) =>
    sync(() =>
      path.join(tmpdir(), `vidbee-export-${randomUUID()}${mode === 'hard' ? '.ass' : '.srt'}`)
    ),
  stagingPath: (file) => sync(() => stagingOutputPath(file)),
  write: (file, body) => sync(() => writeFileSync(file, body, 'utf8')),
  remove: (file) => sync(() => removeIfExists(file)),
  commit: (staging, output) => sync(() => renameOrCopy(staging, output)),
  duration: (ffmpeg, file) => promise(() => probeDurationMs(ffmpeg, file)),
  args: ({ mode, audio, ...input }) =>
    sync(() =>
      mode === 'soft'
        ? buildSoftSubtitleMuxArgs(input)
        : buildHardSubtitleBurnArgs({
            ...input,
            audio: audio && COPY_AUDIO_CODECS.has(audio) ? 'copy' : 'aac'
          })
    ),
  run: (ffmpeg, args, durationMs, signal) =>
    promise(() => runExportFfmpeg(ffmpeg, args, durationMs, signal)),
  progress: (value) => sync(() => broadcastProgress(value)),
  info: (message) =>
    sync(() => {
      logger.info(message)
    }),
  error: (message) =>
    sync(() => {
      logger.error(message)
    })
})

const retainedExport = Layer.effectDiscard(
  Effect.gen(function* () {
    const owner = yield* VideoSubtitleExport
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        installVideoSubtitleExportOperations({
          cancel: () => runFoundation(() => owner.cancelVideoSubtitleExport),
          run: (input, options) =>
            runFoundationPromise(() => owner.exportVideoWithSubtitles(input, options))
        })
      ),
      (remove) => Effect.sync(remove)
    )
  })
)

/** Share one export controller with the retained desktop entry points. */
export const videoSubtitleExportLive = retainedExport.pipe(Layer.provideMerge(nativeExport))
