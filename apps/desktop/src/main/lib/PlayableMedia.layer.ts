import * as Digest from "effect/crypto/Digest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { isNativelyPlayableAudio } from "../../shared/utils/native-playable.js";
import { carry, tryHost } from "./MediaFiles.driver.js";
import {
  canPlayOriginal,
  firstCodecs,
  holdsWholeSegment,
  isMatroska,
  makePreviewCache,
  namesCues,
  parsePlayableFacts,
  playableProbeArgs,
} from "./PlayableMedia.model.js";
import { PlayableMedia, PreparedMedia } from "./PlayableMedia.service.js";
import type { MainFailure } from "./MainFailure.errors.js";
import type { PreviewCacheHost } from "./PlayableMedia.model.js";

const previewCacheVersion = "preview-v5";
const mp4VideoCodecs = HashSet.fromIterable(["av1", "h264", "hevc", "h265"]);
const mp4AudioCodecs = HashSet.fromIterable(["aac", "mp3"]);
const webmVideoCodecs = HashSet.fromIterable(["av1", "vp8", "vp9"]);
const webmAudioCodecs = HashSet.fromIterable(["opus", "vorbis"]);
const copyContainers = HashSet.fromIterable([".m4a", ".mp3", ".mp4", ".webm"]);
const windowsUnsafe = HashSet.fromIterable(["av1", "h265", "hevc"]);
const imageCodecs = HashSet.fromIterable(["bmp", "gif", "jpeg", "jpg", "mjpeg", "png", "webp"]);
const stderrCapBytes = 64 * 1024;
const matroskaHeadBytes = 64 * 1024;

/**
 * One codec probe. Image codecs are already excluded by the caller.
 *
 * @category models
 * @since 0.0.0
 */
export interface MediaCodecProbe {
  readonly audio: string | null;
  readonly video: string | null;
  readonly videoPixFmt?: string | null;
}

/**
 * Child returned by the playable spawn host. Stderr is capped by the layer.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayableChild {
  readonly on: (event: "error" | "close", listener: (first: unknown, second?: unknown) => void) => void;
  readonly pid: number | undefined;
  readonly stderr: {
    readonly on: (event: "data", listener: (chunk: Uint8Array) => void) => void;
  };
}

/**
 * Spawn options the legacy preview child uses: ignore both inputs and detach off Windows.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayableSpawnOptions {
  readonly detached: boolean;
  readonly stdio: readonly ["ignore", "ignore", "pipe"];
}

/**
 * Filesystem and ffmpeg used to prepare a preview. The layer parses ffprobe and caps stderr.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayableIo {
  readonly backgroundChildSpawnOptions: () => { readonly detached: boolean };
  readonly execFile: (command: string, args: ReadonlyArray<string>) => Promise<{ readonly stdout: string }>;
  readonly exists: (filePath: string) => boolean;
  readonly lowerChildPriority: (pid: number | undefined) => void;
  readonly mkdir: (directory: string, options: { readonly recursive: true }) => void;
  readonly platform: NodeJS.Platform;
  readonly previews: PreviewCacheHost;
  readonly readHead: (filePath: string, bytes: number) => Uint8Array;
  readonly rename: (from: string, to: string) => void;
  readonly spawn: (command: string, args: ReadonlyArray<string>, options: PlayableSpawnOptions) => PlayableChild;
  readonly stat: (filePath: string) => { readonly mtimeMs: number; readonly size: number };
  readonly unlink: (filePath: string) => void;
}

interface PreparePlan {
  readonly audio?: "copy" | "aac" | "libopus";
  readonly container?: "mp4" | "webm";
  readonly mode: "original" | "remux" | "transcode";
  readonly outputPath: string;
  readonly video?: "copy" | "libx264";
}

const decodePrepared = (value: PreparedMedia): Effect.Effect<PreparedMedia, MainFailure> => {
  const decoded = S.decodeResult(PreparedMedia)(value);
  return Result.isSuccess(decoded) ? Effect.succeed(decoded.success) : Effect.fail(carry("prepare", decoded.failure));
};

const withExtension = (paths: Path.Path, filePath: string, extension: `.${string}`): string => {
  const current = paths.extname(filePath);
  return current.length > 0 ? `${Str.slice(0, -current.length)(filePath)}${extension}` : `${filePath}${extension}`;
};

const outputFormat = (paths: Path.Path, outputPath: string): string | null => {
  const extension = Str.toLowerCase(paths.extname(outputPath));
  if (extension === ".m4a" || extension === ".m4v" || extension === ".mp4") return "mp4";
  if (extension === ".webm") return "webm";
  if (extension === ".ts") return "mpegts";
  return null;
};

const isMp4Video = (codec: string | null, pixFmt: string | null, platform: NodeJS.Platform): boolean => {
  if (platform === "win32" && codec !== null && HashSet.has(windowsUnsafe, codec)) return false;
  if (codec === "h264" && pixFmt !== null && pixFmt !== "yuv420p") return false;
  return codec === null || HashSet.has(mp4VideoCodecs, codec);
};

const isWebmVideo = (codec: string | null, platform: NodeJS.Platform): boolean => {
  if (platform === "win32" && codec !== null && HashSet.has(windowsUnsafe, codec)) return false;
  return codec === null || HashSet.has(webmVideoCodecs, codec);
};

const planPlayable = (
  paths: Path.Path,
  filePath: string,
  probe: MediaCodecProbe,
  outputPath: string,
  platform: NodeJS.Platform
): PreparePlan => {
  const extension = Str.toLowerCase(paths.extname(filePath));
  const pixFmt = probe.videoPixFmt ?? null;
  const mp4Video = isMp4Video(probe.video, pixFmt, platform);
  const mp4Audio = probe.audio === null || HashSet.has(mp4AudioCodecs, probe.audio);
  const webmVideo = isWebmVideo(probe.video, platform);
  const webmAudio = probe.audio === null || HashSet.has(webmAudioCodecs, probe.audio);
  if (
    HashSet.has(copyContainers, extension) &&
    ((extension === ".webm" && webmVideo && webmAudio) || (extension !== ".webm" && mp4Video && mp4Audio))
  ) {
    return { mode: "original", outputPath: filePath };
  }
  if (mp4Video && mp4Audio) {
    return {
      audio: "copy",
      container: "mp4",
      mode: "remux",
      outputPath: withExtension(paths, outputPath, ".mp4"),
      video: "copy",
    };
  }
  if (webmVideo && webmAudio) {
    return {
      audio: "copy",
      container: "webm",
      mode: "remux",
      outputPath: withExtension(paths, outputPath, ".webm"),
      video: "copy",
    };
  }
  if (mp4Video && probe.video !== null) {
    return {
      audio: "aac",
      container: "mp4",
      mode: "remux",
      outputPath: withExtension(paths, outputPath, ".mp4"),
      video: "copy",
    };
  }
  if (webmVideo && probe.video !== null) {
    return {
      audio: "libopus",
      container: "webm",
      mode: "remux",
      outputPath: withExtension(paths, outputPath, ".webm"),
      video: "copy",
    };
  }
  return {
    audio: "aac",
    container: "mp4",
    mode: "transcode",
    outputPath: withExtension(paths, outputPath, ".mp4"),
    video: "libx264",
  };
};

const buildArgs = (
  paths: Path.Path,
  inputPath: string,
  outputPath: string,
  options: {
    readonly audio?: "copy" | "aac" | "libopus";
    readonly format?: string;
    readonly video?: "copy" | "libx264";
  }
): Array<string> => {
  const video = options.video ?? "libx264";
  const audio = options.audio ?? "aac";
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostats",
    "-fflags",
    "+genpts",
    "-y",
    "-i",
    inputPath,
    "-map",
    "0:v:0?",
    "-map",
    "0:a:0?",
    "-sn",
    "-dn",
  ];
  if (video === "copy") args.push("-c:v", "copy");
  else args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "20");
  if (audio === "copy") args.push("-c:a", "copy");
  else if (audio === "libopus") args.push("-c:a", "libopus", "-b:a", "96k", "-ac", "2");
  else args.push("-c:a", "aac", "-profile:a", "aac_low", "-ar", "44100", "-ac", "2", "-b:a", "160k");
  const format = options.format ?? outputFormat(paths, outputPath);
  if (format === "mp4") args.push("-movflags", "+faststart");
  if (format !== null && format !== undefined) args.push("-f", format);
  args.push(outputPath);
  return args;
};

const ffprobePathFor = (paths: Path.Path, ffmpegPath: string): string =>
  paths.join(paths.dirname(ffmpegPath), Str.replace("ffmpeg", "ffprobe")(paths.basename(ffmpegPath)));

const probeArgs = (filePath: string): ReadonlyArray<string> => [
  "-v",
  "error",
  "-show_entries",
  "stream=codec_name,codec_type,pix_fmt",
  "-of",
  "csv=p=0",
  filePath,
];

/**
 * First real video and audio codec from ffprobe csv. Image codecs are skipped.
 *
 * **Example** (An image codec does not hide the later video stream)
 *
 * ```ts
 * import { parseMediaCodecStdout } from "./PlayableMedia.layer.js"
 * parseMediaCodecStdout("mjpeg,video,yuvj420p\nh264,video,yuv420p\n").video === "h264"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parseMediaCodecStdout = (stdout: string): MediaCodecProbe => {
  let audio: string | null = null;
  let video: string | null = null;
  let videoPixFmt: string | null = null;
  for (const line of Str.split(/\r?\n/)(stdout)) {
    const parts = Str.split(",")(line);
    const codec = parts[0];
    const kind = parts[1];
    const pixFmt = parts[2];
    if (codec === undefined || kind === undefined || codec.length === 0 || kind.length === 0) continue;
    if (kind === "video" && video === null && !HashSet.has(imageCodecs, codec)) {
      video = codec;
      videoPixFmt = pixFmt !== undefined && pixFmt.length > 0 ? pixFmt : null;
    }
    if (kind === "audio" && audio === null) audio = codec;
  }
  return { audio, video, videoPixFmt };
};

const decodeStderr = (chunks: ReadonlyArray<Uint8Array>, total: number): string => {
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return Str.trim(new TextDecoder().decode(merged));
};

const stagingPath = (paths: Path.Path, outputPath: string): string => {
  const extension = paths.extname(outputPath);
  return extension.length > 0
    ? `${Str.slice(0, -extension.length)(outputPath)}.part${extension}`
    : `${outputPath}.part`;
};

/**
 * Playable media preparation. An empty preview and an ffmpeg exit keep the legacy strings.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./PlayableMedia.layer.js"
 * import * as Layer from "effect/Layer"
 * const io = {
 *   platform: "linux" as const,
 *   exists: () => false,
 *   mkdir: () => undefined,
 *   previews: {
 *     basename: (filePath: string) => filePath,
 *     isAbsolute: () => false,
 *     join: (directory: string, name: string) => `${directory}/${name}`,
 *     lstat: () => ({ isDirectory: () => false, isFile: () => false, mtimeMs: 1, size: 2 }),
 *     now: () => 1,
 *     readDirectory: () => [],
 *     unlink: () => undefined,
 *     utimes: () => undefined,
 *   },
 *   readHead: () => new Uint8Array(),
 *   rename: () => undefined,
 *   unlink: () => undefined,
 *   stat: () => ({ mtimeMs: 1, size: 2 }),
 *   backgroundChildSpawnOptions: () => ({ detached: true }),
 *   lowerChildPriority: () => undefined,
 *   execFile: () => Promise.resolve({ stdout: "h264,video,yuv420p\n" }),
 *   spawn: () => ({
 *     pid: 1,
 *     stderr: { on: () => undefined },
 *     on: () => undefined,
 *   }),
 * }
 * Layer.isLayer(layer(io)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
const make = Effect.fn("PlayableMedia.compose")(function* (io: PlayableIo) {
  const paths = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const cachePath = Effect.fn("PlayableMedia.cachePath")(function* (
    filePath: string,
    extension: string,
    cacheDir: string,
    stats: { readonly mtimeMs: number; readonly size: number }
  ): Effect.fn.Return<string, MainFailure> {
    const hashed = yield* digest.digestHex(
      Digest.sha1,
      new TextEncoder().encode(`${filePath}:${stats.mtimeMs}:${stats.size}:${previewCacheVersion}`)
    );
    return paths.join(cacheDir, `${hashed}.${extension}`);
  });
  const previews = makePreviewCache(io.previews);
  const inflight = MutableHashMap.empty<string, Deferred.Deferred<PreparedMedia, MainFailure>>();
  const usable = (filePath: string): boolean => {
    if (!io.exists(filePath)) return false;
    return io.stat(filePath).size > 0;
  };
  const remove = (filePath: string): void => {
    if (io.exists(filePath)) io.unlink(filePath);
  };
  const runFfmpeg = Effect.fn("PlayableMedia.run")(function* (
    ffmpegPath: string,
    args: ReadonlyArray<string>
  ): Effect.fn.Return<void, MainFailure> {
    yield* Effect.callback<void, MainFailure>((resume) => {
      let settled = false;
      const finish = (effect: Effect.Effect<void, MainFailure>): void => {
        if (settled) return;
        settled = true;
        resume(effect);
      };
      const child = io.spawn(ffmpegPath, args, {
        stdio: ["ignore", "ignore", "pipe"],
        ...io.backgroundChildSpawnOptions(),
      });
      io.lowerChildPriority(child.pid);
      const chunks: Array<Uint8Array> = [];
      let total = 0;
      child.stderr.on("data", (chunk) => {
        if (total >= stderrCapBytes) return;
        const next = total + chunk.length > stderrCapBytes ? chunk.subarray(0, stderrCapBytes - total) : chunk;
        chunks.push(next);
        total += next.length;
      });
      child.on("error", (error) => {
        carry("prepare", error).pipe(Effect.fail, finish);
      });
      child.on("close", (code, signal) => {
        const exitCode = typeof code === "number" ? code : null;
        const exitSignal = typeof signal === "string" ? signal : null;
        if (exitCode === 0) {
          finish(Effect.void);
          return;
        }
        const detail = decodeStderr(chunks, total);
        const named = exitSignal !== null && exitSignal.length > 0 ? `signal ${exitSignal}` : `code ${exitCode}`;
        carry("prepare", new Error(detail.length > 0 ? detail : `ffmpeg exited with ${named}`)).pipe(
          Effect.fail,
          finish
        );
      });
    });
  });
  const convert = Effect.fn("PlayableMedia.convert")(function* (
    ffmpegPath: string,
    inputPath: string,
    plan: PreparePlan,
    source: MediaCodecProbe
  ): Effect.fn.Return<void, MainFailure> {
    const partPath = stagingPath(paths, plan.outputPath);
    remove(partPath);
    const single = runFfmpeg(
      ffmpegPath,
      buildArgs(paths, inputPath, partPath, {
        audio: plan.audio ?? "aac",
        format: plan.container === "webm" ? "webm" : "mp4",
        video: plan.video ?? "libx264",
      })
    );
    const bridged = Effect.fn("PlayableMedia.convertByBridge")(function* (): Effect.fn.Return<void, MainFailure> {
      const bridge = `${partPath}.bridge.ts`;
      const first = yield* Effect.exit(
        runFfmpeg(
          ffmpegPath,
          buildArgs(paths, inputPath, bridge, {
            audio: plan.audio ?? "copy",
            format: "mpegts",
            video: plan.video ?? "copy",
          })
        )
      );
      if (Exit.isFailure(first)) {
        remove(bridge);
        return yield* Effect.failCause(first.cause);
      }
      const second = yield* Effect.exit(
        runFfmpeg(ffmpegPath, buildArgs(paths, bridge, partPath, { audio: "copy", format: "mp4", video: "copy" }))
      );
      remove(bridge);
      if (Exit.isFailure(second)) return yield* Effect.failCause(second.cause);
    });
    // ffmpeg exits with 0 even when the container dropped a stream.
    const complete = Effect.fn("PlayableMedia.assertCompleteCopy")(function* (): Effect.fn.Return<void, MainFailure> {
      if (!usable(partPath)) return yield* carry("prepare", new Error("ffmpeg produced an empty preview file"));
      const probedCopy = yield* tryHost("probe", () =>
        io.execFile(ffprobePathFor(paths, ffmpegPath), probeArgs(partPath))
      );
      const copy = parseMediaCodecStdout(probedCopy.stdout);
      if ((source.video !== null && copy.video === null) || (source.audio !== null && copy.audio === null)) {
        return yield* carry("prepare", new Error("ffmpeg produced an incomplete preview file"));
      }
    });
    const attempt = Effect.fn("PlayableMedia.convertOnce")(function* (): Effect.fn.Return<void, MainFailure> {
      if (plan.mode === "transcode") {
        yield* single;
        if (!usable(partPath)) return yield* carry("prepare", new Error("ffmpeg produced an empty preview file"));
      } else {
        const direct = yield* Effect.exit(Effect.andThen(single, complete()));
        if (Exit.isFailure(direct)) {
          if (plan.container !== "mp4") return yield* Effect.failCause(direct.cause);
          remove(partPath);
          yield* bridged();
          yield* complete();
        }
      }
      io.rename(partPath, plan.outputPath);
      previews.played(plan.outputPath);
      previews.trim(paths.dirname(plan.outputPath));
    });
    previews.making(plan.outputPath);
    const exit = yield* Effect.exit(attempt());
    previews.finished(plan.outputPath);
    if (Exit.isFailure(exit)) {
      remove(partPath);
      return yield* Effect.failCause(exit.cause);
    }
  });
  const prepareOnce = Effect.fn("PlayableMedia.prepareOnce")(function* (
    ffmpegPath: string,
    filePath: string,
    cacheDir: string
  ): Effect.fn.Return<PreparedMedia, MainFailure> {
    if (isNativelyPlayableAudio(filePath)) {
      return yield* decodePrepared({ mode: "original", playablePath: filePath });
    }
    const stats = io.stat(filePath);
    const probedFile = yield* tryHost("probe", () =>
      io.execFile(ffprobePathFor(paths, ffmpegPath), playableProbeArgs(filePath))
    );
    const facts = parsePlayableFacts(probedFile.stdout);
    const outputPath = yield* cachePath(filePath, "mp4", cacheDir, stats);
    const source = firstCodecs(facts);
    const plan = planPlayable(paths, filePath, source, outputPath, io.platform);
    const hasCues =
      isMatroska(facts) &&
      Result.getOrElse(
        Result.try(() => {
          const head = io.readHead(filePath, matroskaHeadBytes);
          return namesCues(head) && holdsWholeSegment({ fileBytes: stats.size, head });
        }),
        () => false
      );
    if (plan.mode === "original" || canPlayOriginal({ facts, hasCues, platform: io.platform }))
      return yield* decodePrepared({ mode: "original", playablePath: filePath });
    if (usable(plan.outputPath)) {
      previews.played(plan.outputPath);
      return yield* decodePrepared({ mode: plan.mode, playablePath: plan.outputPath });
    }
    io.mkdir(paths.dirname(plan.outputPath), { recursive: true });
    const converted = yield* Effect.exit(convert(ffmpegPath, filePath, plan, source));
    if (Exit.isSuccess(converted)) {
      if (!usable(plan.outputPath)) return yield* carry("prepare", new Error("ffmpeg produced an empty preview file"));
      return yield* decodePrepared({ mode: plan.mode, playablePath: plan.outputPath });
    }
    remove(plan.outputPath);
    if (plan.mode !== "remux") return yield* Effect.failCause(converted.cause);
    const fallbackBase = yield* cachePath(filePath, "mp4", cacheDir, stats);
    const fallbackOutput = withExtension(paths, fallbackBase, ".mp4");
    const fallback: PreparePlan = {
      audio: "aac",
      container: "mp4",
      mode: "transcode",
      outputPath: fallbackOutput,
      video: "libx264",
    };
    if (usable(fallback.outputPath)) {
      previews.played(fallback.outputPath);
      return yield* decodePrepared({ mode: "transcode", playablePath: fallback.outputPath });
    }
    io.mkdir(paths.dirname(fallback.outputPath), { recursive: true });
    const fallbackExit = yield* Effect.exit(convert(ffmpegPath, filePath, fallback, source));
    if (Exit.isSuccess(fallbackExit)) {
      if (!usable(fallback.outputPath)) {
        return yield* carry("prepare", new Error("ffmpeg produced an empty preview file"));
      }
      return yield* decodePrepared({ mode: "transcode", playablePath: fallback.outputPath });
    }
    remove(fallback.outputPath);
    return yield* Effect.failCause(converted.cause);
  });
  const prepare = Effect.fn("PlayableMedia.prepare")(function* (
    ffmpegPath: string,
    filePath: string,
    cacheDir: string
  ): Effect.fn.Return<PreparedMedia, MainFailure> {
    const stats = io.stat(filePath);
    const key = `${filePath}:${stats.mtimeMs}:${stats.size}`;
    const request = previews.request();
    const existing = MutableHashMap.get(inflight, key);
    if (Option.isSome(existing)) {
      const prepared = yield* Deferred.await(existing.value);
      previews.attached(request, prepared.playablePath);
      return prepared;
    }
    const deferred = yield* Deferred.make<PreparedMedia, MainFailure>();
    MutableHashMap.set(inflight, key, deferred);
    const exit = yield* Effect.exit(prepareOnce(ffmpegPath, filePath, cacheDir));
    MutableHashMap.remove(inflight, key);
    if (Exit.isSuccess(exit)) {
      previews.attached(request, exit.value.playablePath);
      yield* Deferred.succeed(deferred, exit.value);
      return exit.value;
    }
    yield* Deferred.failCause(deferred, exit.cause);
    return yield* Effect.failCause(exit.cause);
  });
  const probe = Effect.fn("PlayableMedia.probe")(function* (
    ffprobePath: string,
    filePath: string
  ): Effect.fn.Return<PreparedMedia, MainFailure> {
    const probedFile = yield* tryHost("probe", () => io.execFile(ffprobePath, probeArgs(filePath)));
    const probed = parseMediaCodecStdout(probedFile.stdout);
    return yield* decodePrepared({
      mode: probed.video === null && probed.audio === null ? "transcode" : "original",
      playablePath: filePath,
    });
  });
  return PlayableMedia.of({ prepare, probe });
});

/**
 * Playable media layer. Prepare receives the cache directory and keeps the legacy exit strings.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer, type PlayableIo } from "./PlayableMedia.layer.js"
 * import * as Layer from "effect/Layer"
 * declare const io: PlayableIo
 * Layer.isLayer(layer(io)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (io: PlayableIo) =>
  Layer.effect(PlayableMedia, make(io)).pipe(Layer.provide(Path.layer), Layer.provide(Digest.layerWebCrypto));
