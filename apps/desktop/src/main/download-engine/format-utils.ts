import * as A from "effect/Array";
import { dual, pipe } from "effect/Function";
import * as O from "effect/Option";
import * as Order from "effect/Order";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import type { AppSettings, DownloadOptions, OneClickQualityPreset, VideoFormat } from "../../shared/types/index.js";

const qualityPresetToVideoHeight: Record<OneClickQualityPreset, number | null> = {
  best: null,
  good: 1080,
  normal: 720,
  bad: 480,
  worst: 360,
};

const qualityPresetToAudioAbr: Record<OneClickQualityPreset, number | null> = {
  best: 320,
  good: 256,
  normal: 192,
  bad: 128,
  worst: 96,
};

const compareVideoFormat = (a: VideoFormat, b: VideoFormat): number => {
  const heightDiff = (b.height ?? 0) - (a.height ?? 0);
  if (heightDiff !== 0) {
    return heightDiff;
  }
  const fpsDiff = (b.fps ?? 0) - (a.fps ?? 0);
  if (fpsDiff !== 0) {
    return fpsDiff;
  }
  return (b.tbr ?? 0) - (a.tbr ?? 0);
};

const compareAudioFormat = (a: VideoFormat, b: VideoFormat): number => {
  const bitrateDiff = (b.tbr ?? 0) - (a.tbr ?? 0);
  if (bitrateDiff !== 0) {
    return bitrateDiff;
  }
  const sizeA = a.filesize ?? a.filesize_approx ?? 0;
  const sizeB = b.filesize ?? b.filesize_approx ?? 0;
  if (sizeB !== sizeA) {
    return sizeB - sizeA;
  }
  return 0;
};

const videoFormatOrder = Order.make<VideoFormat>((left, right) => {
  const difference = compareVideoFormat(left, right);
  return difference < 0 ? -1 : difference > 0 ? 1 : 0;
});

const audioFormatOrder = Order.make<VideoFormat>((left, right) => {
  const difference = compareAudioFormat(left, right);
  return difference < 0 ? -1 : difference > 0 ? 1 : 0;
});

const selectVideoFormatForPreset = (formats: VideoFormat[], preset: OneClickQualityPreset): VideoFormat | undefined => {
  if (formats.length === 0) {
    return undefined;
  }

  const sorted = A.sort(formats, videoFormatOrder);

  if (preset === "worst") {
    return sorted.at(-1) ?? sorted[0];
  }

  const heightLimit = qualityPresetToVideoHeight[preset];
  if (heightLimit === null || heightLimit === undefined) {
    return sorted[0];
  }

  const withinLimit = O.getOrUndefined(
    A.findFirst(sorted, (format) => {
      const height = format.height ?? 0;
      return height > 0 && height <= heightLimit;
    })
  );

  return withinLimit ?? sorted[0];
};

const selectAudioFormatForPreset = (formats: VideoFormat[], preset: OneClickQualityPreset): VideoFormat | undefined => {
  if (formats.length === 0) {
    return undefined;
  }

  const sorted = A.sort(formats, audioFormatOrder);

  if (preset === "worst") {
    return sorted.at(-1) ?? sorted[0];
  }

  const abrLimit = qualityPresetToAudioAbr[preset];
  if (abrLimit === null || abrLimit === undefined) {
    return sorted[0];
  }

  const withinLimit = O.getOrUndefined(
    A.findFirst(sorted, (format) => {
      const bitrate = format.tbr ?? 0;
      return bitrate > 0 && bitrate <= abrLimit;
    })
  );

  return withinLimit ?? sorted[0];
};

const firstPlusSegment = (option: string): string => Str.trim(Str.split("+")(option)[0]);

const findFormatBySelector = (formats: VideoFormat[], selector?: string): VideoFormat | undefined => {
  if (selector === undefined || !P.isTruthy(selector)) {
    return undefined;
  }

  const candidateIds = A.filter(A.map(Str.split("/")(selector), firstPlusSegment), (option) => option.length > 0);

  for (const candidateId of candidateIds) {
    const match = O.getOrUndefined(A.findFirst(formats, (format) => format.format_id === candidateId));
    if (match !== undefined) {
      return match;
    }
  }

  return undefined;
};

const isVideoFormat = (format: VideoFormat): boolean =>
  format.video_ext !== "none" && P.isTruthy(format.vcodec) && format.vcodec !== "none";

const isAudioFormat = (format: VideoFormat): boolean =>
  P.isTruthy(format.acodec) &&
  format.acodec !== "none" &&
  (!P.isTruthy(format.video_ext) || format.video_ext === "none");

const findFormatByIdCandidatesBody = (
  formats: VideoFormat[],
  rawFormatId: string | undefined
): VideoFormat | undefined => {
  if (rawFormatId === undefined || !P.isTruthy(rawFormatId)) {
    return undefined;
  }

  const parts = A.filter(
    A.map(Str.split("+")(rawFormatId), (part) => Str.trim(part)),
    (part) => part.length > 0
  );

  for (const part of parts) {
    const match = O.getOrUndefined(A.findFirst(formats, (format) => format.format_id === part));
    if (match !== undefined) {
      return match;
    }
  }

  return undefined;
};

/**
 * Locate a format from a yt-dlp `+` joined format id list.
 *
 * **Example** (Split audio/video ids)
 *
 * ```ts
 * import { findFormatByIdCandidates } from "./format-utils.js";
 * findFormatByIdCandidates(
 *   [{ format_id: "140", ext: "m4a" }],
 *   "137+140"
 * );
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const findFormatByIdCandidates: {
  (formats: VideoFormat[], rawFormatId: string | undefined): VideoFormat | undefined;
  (rawFormatId: string | undefined): (formats: VideoFormat[]) => VideoFormat | undefined;
} = dual(2, findFormatByIdCandidatesBody);

/**
 * Parse human-readable byte sizes into integers.
 *
 * **Example** (Megabytes)
 *
 * ```ts
 * import { parseSizeToBytes } from "./format-utils.js";
 * parseSizeToBytes("12.5 MiB");
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parseSizeToBytes = (value?: string): number | undefined => {
  if (value === undefined || !P.isTruthy(value)) {
    return undefined;
  }

  const cleaned = pipe(value, Str.trim, Str.replace(/^~\s*/, ""));
  if (Str.isEmpty(cleaned)) {
    return undefined;
  }

  const match = O.getOrUndefined(Str.match(/^([\d.,]+)\s*([KMGTP]?i?B)$/i)(cleaned));
  if (match === undefined) {
    return undefined;
  }

  const amountText = match[1];
  const unitText = match[2];
  if (amountText === undefined || unitText === undefined) {
    return undefined;
  }

  const amount = Number(pipe(amountText, Str.replace(/,/g, "")));
  if (Number.isNaN(amount)) {
    return undefined;
  }

  const unit = Str.toUpperCase(unitText);
  const multipliers: Record<string, number> = {
    B: 1,
    KB: 1000,
    KIB: 1024,
    MB: 1_000_000,
    MIB: 1_048_576,
    GB: 1_000_000_000,
    GIB: 1_073_741_824,
    TB: 1_000_000_000_000,
    TIB: 1_099_511_627_776,
  };

  const multiplier = multipliers[unit];
  if (multiplier === undefined) {
    return undefined;
  }

  return Math.round(amount * multiplier);
};

const resolveSelectedFormatBody = (
  formats: VideoFormat[],
  options: DownloadOptions,
  settings: AppSettings
): VideoFormat | undefined => {
  const directMatch = findFormatBySelector(formats, options.format);
  if (directMatch !== undefined) {
    return directMatch;
  }

  const preset = settings.oneClickQuality ?? "best";

  if (options.type === "video") {
    const videoFormats = A.filter(formats, isVideoFormat);
    return selectVideoFormatForPreset(videoFormats, preset);
  }

  if (options.type === "audio") {
    const audioFormats = A.filter(formats, isAudioFormat);
    return selectAudioFormatForPreset(audioFormats, preset);
  }

  return undefined;
};

/**
 * Pick the effective video or audio format for one-click download settings.
 *
 * **Example** (Video preset)
 *
 * ```ts
 * import { resolveSelectedFormat } from "./format-utils.js";
 * import type { AppSettings } from "../../shared/types/index.js";
 * resolveSelectedFormat([], { url: "https://example.test", type: "video", format: "best" }, {
 *   oneClickQuality: "good",
 * } as AppSettings);
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveSelectedFormat: {
  (formats: VideoFormat[], options: DownloadOptions, settings: AppSettings): VideoFormat | undefined;
  (options: DownloadOptions, settings: AppSettings): (formats: VideoFormat[]) => VideoFormat | undefined;
} = dual(3, resolveSelectedFormatBody);
