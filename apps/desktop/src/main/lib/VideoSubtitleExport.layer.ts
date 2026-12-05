import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { VideoSubtitleExport } from "./DesktopTranscript.service.js";
import type { ExportProgress } from "../../shared/Transcript.model.js";
import type { MainFailure } from "./DesktopTranscript.errors.js";

type Export = VideoSubtitleExport["Service"]["exportVideoWithSubtitles"];
type Input = Parameters<Export>[0];
type Options = Parameters<Export>[1];
type Result = Effect.Success<ReturnType<Export>>;
type Operation<A> = Effect.Effect<A, MainFailure>;

/** Host operations for one desktop export owner. The layer retains the active controller and owns export order.
 * @category type-level
 * @since 0.0.0
 */
export interface VideoSubtitleExportHost {
  readonly args: (input: {
    readonly mode: Input["mode"];
    readonly audio: string | null;
    readonly outputPath: string;
    readonly sourcePath: string;
    readonly subtitlePath: string;
  }) => Operation<string[]>;
  readonly combineSignals: (local: AbortSignal, caller: AbortSignal) => AbortSignal;
  readonly commit: (staging: string, output: string) => Operation<void>;
  readonly duration: (ffmpegPath: string, file: string) => Operation<number>;
  readonly error: (message: string) => Operation<void>;
  readonly exists: (path: string) => Operation<boolean>;
  readonly ffmpeg: Operation<string | null>;
  readonly info: (message: string) => Operation<void>;
  readonly makeController: () => AbortController;
  readonly nonEmpty: (path: string) => Operation<boolean>;
  readonly normalize: (path: string) => Operation<string>;
  readonly pick: (fileName: string, mode: Input["mode"]) => Operation<string | null>;
  readonly probe: (
    ffmpegPath: string,
    path: string
  ) => Operation<{ video: string | null; audio: string | null } | null>;
  readonly progress: (value: ExportProgress) => Operation<void>;
  readonly remove: (file: string) => Operation<void>;
  readonly resolve: (path: string) => Operation<string>;
  readonly run: (ffmpegPath: string, args: string[], durationMs: number, signal: AbortSignal) => Operation<void>;
  readonly stagingPath: (output: string) => Operation<string>;
  readonly subtitlePath: (mode: Input["mode"]) => Operation<string>;
  readonly write: (file: string, text: string) => Operation<void>;
}

/** Acquires the application-scoped export controller and uses the same owner for explicit and interactive exports.
 * **Example** (Supply the native host)
 * ```ts
 * import { videoSubtitleExportLayer } from "./VideoSubtitleExport.layer.js"
 * void videoSubtitleExportLayer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const videoSubtitleExportLayer = (host: VideoSubtitleExportHost) =>
  Layer.effect(VideoSubtitleExport)(
    Effect.sync(() => {
      let active: AbortController | null = null;
      const exportVideoWithSubtitles = Effect.fn("VideoSubtitleExport.export")(function* (
        input: Input,
        options?: Options
      ): Effect.fn.Return<Result, MainFailure> {
        const sourcePath = yield* host.normalize(Str.trim(input.sourcePath));
        if (Str.isEmpty(sourcePath) || !(yield* host.exists(sourcePath)) || !(yield* host.nonEmpty(sourcePath)))
          return { reason: "missing-source", status: "unavailable" };
        if (Str.isEmpty(Str.trim(input.subtitleText))) return { message: "subtitle track is empty", status: "failed" };
        const ffmpegPath = yield* host.ffmpeg;
        if (ffmpegPath === null || Str.isEmpty(ffmpegPath))
          return { message: "ffmpeg is not available", status: "failed" };
        const probe = yield* host.probe(ffmpegPath, sourcePath).pipe(Effect.orElseSucceed(() => null));
        if (probe?.video == null || Str.isEmpty(probe.video)) return { reason: "audio-only", status: "unavailable" };
        const outputPath = options?.outputPath ?? (yield* host.pick(input.defaultFileName, input.mode));
        if (outputPath === null || Str.isEmpty(outputPath)) return { status: "canceled" };
        if ((yield* host.resolve(outputPath)) === (yield* host.resolve(sourcePath)))
          return { message: "output path matches the source video", status: "failed" };
        if (options !== undefined && ((yield* host.exists(outputPath)) || active !== null))
          return {
            message: active === null ? "Output file already exists" : "Another video export is already running",
            status: "failed",
          };

        const controller = host.makeController();
        active?.abort();
        active = controller;
        const signal =
          options === undefined ? controller.signal : host.combineSignals(controller.signal, options.signal);
        const subtitlePath = yield* host.subtitlePath(input.mode);
        const stagingPath = yield* host.stagingPath(outputPath);
        yield* host.write(subtitlePath, input.subtitleText);
        yield* host.info(`export video ${input.mode} ${sourcePath} -> ${outputPath}`);

        const work = Effect.gen(function* (): Effect.fn.Return<Result, MainFailure> {
          const durationMs = yield* host.duration(ffmpegPath, sourcePath);
          const args = yield* host.args({
            mode: input.mode,
            audio: probe.audio,
            outputPath: stagingPath,
            sourcePath,
            subtitlePath,
          });
          yield* host.progress({ percent: durationMs > 0 ? 0 : null });
          yield* host.run(ffmpegPath, args, durationMs, signal);
          if (!(yield* host.nonEmpty(stagingPath)))
            return { message: "ffmpeg produced an empty file", status: "failed" };
          yield* host.commit(stagingPath, outputPath);
          yield* host.progress({ percent: 100 });
          return { path: outputPath, status: "saved" };
        });
        const handled = work.pipe(
          Effect.catch(
            Effect.fnUntraced(function* (error): Effect.fn.Return<Result, MainFailure> {
              yield* host.remove(stagingPath);
              if (signal.aborted) return { status: "canceled" };
              yield* host.error(`export video failed: ${error.legacyMessage}`);
              return { message: error.legacyMessage, status: "failed" };
            })
          )
        );
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const outcome = yield* Effect.exit(restore(handled));
            yield* host.remove(subtitlePath);
            yield* host.remove(stagingPath);
            if (active === controller) active = null;
            return yield* outcome;
          })
        );
      });
      return {
        exportVideoWithSubtitles,
        cancelVideoSubtitleExport: Effect.sync(() => {
          active?.abort();
        }),
      };
    })
  );
