import * as A from "effect/Array";
import { dual, pipe } from "effect/Function";
import * as S from "effect/Schema";
import * as Str from "effect/String";

const AudioCodec = S.Literals(["aac", "copy"]);
/** Audio encoding choice for subtitle exports.
 *
 * **Example** (Subtitle export)
 * ```ts
 * import type { VideoSubtitleAudioCodec } from "./export-video-subtitles-args.js"
 * export type Input = VideoSubtitleAudioCodec
 * ```
 * @category type-level
 * @since 0.0.0
 */
export type VideoSubtitleAudioCodec = typeof AudioCodec.Type;

const Args = S.Struct({
  audio: S.optionalKey(AudioCodec),
  outputPath: S.String,
  sourcePath: S.String,
  subtitlePath: S.String,
});
/** Input paths and audio encoding for ffmpeg subtitle exports.
 *
 * **Example** (Subtitle export)
 * ```ts
 * import type { BuildVideoSubtitleArgsInput } from "./export-video-subtitles-args.js"
 * export type Input = BuildVideoSubtitleArgsInput
 * ```
 * @category type-level
 * @since 0.0.0
 */
export type BuildVideoSubtitleArgsInput = typeof Args.Type;

const OUT_TIME = /out_time=(\d+):(\d+):(\d+(?:\.\d+)?)/;

/** Escape a filesystem path for ffmpeg `ass=` / `subtitles=` filters.
 *
 * **Example** (Subtitle export)
 * ```ts
 * import { escapeFfmpegSubtitlePath } from "./export-video-subtitles-args.js"
 * export const result = escapeFfmpegSubtitlePath("/tmp/subs.ass")
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const escapeFfmpegSubtitlePath = (filePath: string): string =>
  pipe(
    filePath,
    Str.replaceAll("\\", "/"),
    Str.replaceAll(":", "\\:"),
    Str.replaceAll("'", "\\'"),
    Str.replaceAll("[", "\\["),
    Str.replaceAll("]", "\\]"),
    Str.replaceAll(",", "\\,"),
    Str.replaceAll(";", "\\;")
  );

/** Parse `out_time=` lines from ffmpeg `-progress` output into milliseconds.
 *
 * **Example** (Subtitle export)
 * ```ts
 * import { parseFfmpegOutTimeMs } from "./export-video-subtitles-args.js"
 * export const result = parseFfmpegOutTimeMs("out_time=00:00:02.5")
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const parseFfmpegOutTimeMs = (chunk: string): number | null => {
  const match = OUT_TIME.exec(chunk);
  if (match === null) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!A.every([hours, minutes, seconds], Number.isFinite)) {
    return null;
  }
  return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
};

/** Convert elapsed time into a 0-100 percent, or null when duration is unknown.
 *
 * **Example** (Subtitle export)
 * ```ts
 * import { progressPercent } from "./export-video-subtitles-args.js"
 * export const result = progressPercent(15, 60)
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const progressPercent: {
  (durationMs: number): (elapsedMs: number) => number | null;
  (elapsedMs: number, durationMs: number): number | null;
} = dual(2, (elapsedMs: number, durationMs: number): number | null => {
  if (durationMs <= 0) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round((elapsedMs / durationMs) * 100)));
});

/** Build ffmpeg args that mux a subtitle track without re-encoding the picture.
 *
 * **Example** (Subtitle export)
 * ```ts
 * import { buildSoftSubtitleMuxArgs } from "./export-video-subtitles-args.js"
 * export const result = buildSoftSubtitleMuxArgs({ sourcePath: "in.mp4", subtitlePath: "sub.srt", outputPath: "out.mkv" })
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const buildSoftSubtitleMuxArgs = (input: BuildVideoSubtitleArgsInput): string[] => [
  "-hide_banner",
  "-nostats",
  "-progress",
  "pipe:1",
  "-y",
  "-i",
  input.sourcePath,
  "-i",
  input.subtitlePath,
  "-map",
  "0:v:0",
  "-map",
  "0:a?",
  "-map",
  "1:0",
  "-c:v",
  "copy",
  "-c:a",
  "copy",
  "-c:s",
  "srt",
  "-disposition:s:0",
  "default",
  "-metadata:s:s:0",
  "language=und",
  "-metadata:s:s:0",
  "title=VidBeep",
  "-f",
  "matroska",
  input.outputPath,
];

/** Build ffmpeg args that burn captions into the video frames.
 *
 * **Example** (Subtitle export)
 * ```ts
 * import { buildHardSubtitleBurnArgs } from "./export-video-subtitles-args.js"
 * export const result = buildHardSubtitleBurnArgs({ sourcePath: "in.mp4", subtitlePath: "sub.srt", outputPath: "out.mkv" })
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const buildHardSubtitleBurnArgs = (input: BuildVideoSubtitleArgsInput): string[] => {
  const args = [
    "-hide_banner",
    "-nostats",
    "-progress",
    "pipe:1",
    "-y",
    "-i",
    input.sourcePath,
    "-vf",
    `ass='${escapeFfmpegSubtitlePath(input.subtitlePath)}'`,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-sn",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
  ];
  if (input.audio === "aac") {
    args.push("-c:a", "aac", "-b:a", "160k", "-ac", "2");
  } else {
    args.push("-c:a", "copy");
  }
  args.push(input.outputPath);
  return args;
};
