import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { VideoSubtitleExport } from "../../src/main/lib/DesktopTranscript.service.js";
import { originalFailure } from "../../src/main/lib/OriginalFailure.errors.js";
import { videoSubtitleExportLayer } from "../../src/main/lib/VideoSubtitleExport.layer.js";
import type { VideoSubtitleExportHost } from "../../src/main/lib/VideoSubtitleExport.layer.js";

const input = {
  mode: "soft",
  sourcePath: " movie.mkv ",
  defaultFileName: "captioned.mkv",
  subtitleText: "Cue",
} as const;
const fixture = (trace: string[], override: Partial<VideoSubtitleExportHost> = {}): VideoSubtitleExportHost => ({
  normalize: Effect.succeed,
  resolve: Effect.succeed,
  exists: (file) => Effect.succeed(file === "movie.mkv"),
  nonEmpty: () => Effect.succeed(true),
  ffmpeg: Effect.succeed("ffmpeg"),
  probe: () => Effect.succeed({ video: "h264", audio: "aac" }),
  pick: () => Effect.die("Explicit export must not open a chooser"),
  makeController: () => new AbortController(),
  combineSignals: (local, caller) => AbortSignal.any([local, caller]),
  subtitlePath: () => Effect.succeed("cue.srt"),
  stagingPath: () => Effect.succeed("staging"),
  write: (path) =>
    Effect.sync(() => {
      trace.push(`write:${path}`);
    }),
  remove: (path) =>
    Effect.sync(() => {
      trace.push(`remove:${path}`);
    }),
  commit: (_staging, output) =>
    Effect.sync(() => {
      trace.push(`commit:${output}`);
    }),
  duration: () => Effect.succeed(1200),
  args: () => Effect.succeed([]),
  run: () => Effect.void,
  progress: ({ percent }) =>
    Effect.sync(() => {
      trace.push(`progress:${String(percent)}`);
    }),
  info: () => Effect.void,
  error: () => Effect.void,
  ...override,
});

it.effect("saves an explicit output without a chooser and preserves publication and cleanup order", () =>
  Effect.gen(function* () {
    const trace: string[] = [];
    const context = yield* Layer.build(videoSubtitleExportLayer(fixture(trace)));
    const { exportVideoWithSubtitles } = Context.get(context, VideoSubtitleExport);
    const signal = yield* Effect.abortSignal;
    const result = yield* exportVideoWithSubtitles(input, {
      outputPath: "captioned.mkv",
      signal,
    });
    expect(result).toEqual({ status: "saved", path: "captioned.mkv" });
    expect(trace).toEqual([
      "write:cue.srt",
      "progress:0",
      "commit:captioned.mkv",
      "progress:100",
      "remove:cue.srt",
      "remove:staging",
    ]);
  })
);

it.effect("lets final cleanup replace an ffmpeg failure and leaves an existing explicit output untouched", () =>
  Effect.gen(function* () {
    const trace: string[] = [];
    const ffmpeg = new Error("ffmpeg broke");
    const cleanup = new Error("cannot remove subtitles");
    const carry = (original: Error) =>
      originalFailure({ operation: "ExportVideo", original, legacyMessage: original.message });
    const context = yield* Layer.build(
      videoSubtitleExportLayer(
        fixture(trace, {
          exists: (path) => Effect.succeed(path !== "captioned.mkv"),
          run: () => Effect.fail(carry(ffmpeg)),
          remove: (path) =>
            path === "cue.srt"
              ? Effect.fail(carry(cleanup))
              : Effect.sync(() => {
                  trace.push(`remove:${path}`);
                }),
        })
      )
    );
    const { exportVideoWithSubtitles } = Context.get(context, VideoSubtitleExport);
    const signal = yield* Effect.abortSignal;
    const result = yield* exportVideoWithSubtitles(input, { outputPath: "existing.mkv", signal });
    expect(result).toEqual({
      status: "failed",
      message: "Output file already exists",
    });
    const error = yield* exportVideoWithSubtitles(input, { outputPath: "captioned.mkv", signal }).pipe(Effect.flip);
    expect(error.original).toBe(cleanup);
    expect(trace).toEqual(["write:cue.srt", "progress:0", "remove:staging"]);
  })
);

it.effect("cleaning up a replaced interactive export preserves the new controller for cancellation", () =>
  Effect.gen(function* () {
    const firstStarted = Deferred.makeUnsafe<AbortSignal>();
    const secondStarted = Deferred.makeUnsafe<AbortSignal>();
    const firstClose = Deferred.makeUnsafe<void>();
    const secondClose = Deferred.makeUnsafe<void>();
    const original = new Error("ffmpeg stopped");
    const failure = originalFailure({ operation: "ExportVideo", original, legacyMessage: original.message });
    let number = 0;
    const context = yield* Layer.build(
      videoSubtitleExportLayer(
        fixture([], {
          pick: () => Effect.sync(() => `captioned-${number + 1}.mkv`),
          run: Effect.fnUntraced(function* (_ffmpeg: string, _args: string[], _duration: number, signal: AbortSignal) {
            number++;
            const first = number === 1;
            yield* Deferred.succeed(first ? firstStarted : secondStarted, signal);
            yield* Deferred.await(first ? firstClose : secondClose);
            return yield* failure;
          }),
        })
      )
    );
    const owner = Context.get(context, VideoSubtitleExport);
    const first = yield* owner.exportVideoWithSubtitles(input).pipe(Effect.forkScoped);
    const oldController = yield* Deferred.await(firstStarted);
    const second = yield* owner.exportVideoWithSubtitles(input).pipe(Effect.forkScoped);
    const active = yield* Deferred.await(secondStarted);
    expect(oldController.aborted).toBe(true);
    expect(active.aborted).toBe(false);
    yield* Deferred.succeed(firstClose, undefined);
    const oldResult = yield* Fiber.join(first);
    expect(oldResult.status).toBe("canceled");
    yield* owner.cancelVideoSubtitleExport;
    expect(active.aborted).toBe(true);
    yield* Deferred.succeed(secondClose, undefined);
    const newResult = yield* Fiber.join(second);
    expect(newResult.status).toBe("canceled");
  })
);
