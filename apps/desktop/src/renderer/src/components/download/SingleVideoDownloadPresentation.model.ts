import * as Str from "effect/String";

const truthy = (value: unknown): boolean => Boolean(value);

const pad2 = (value: number): string => Str.padStart(2, "0")(String(value));

/**
 * Human-readable duration label for the single-video preview header.
 *
 * **Example** (Minutes and seconds)
 *
 * ```ts
 * import { singleVideoFormatDurationLabel } from "./SingleVideoDownloadPresentation.model.js"
 * singleVideoFormatDurationLabel(125) // => "2:05"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoFormatDurationLabel = (seconds?: number): string => {
  if (seconds === undefined || !truthy(seconds)) {
    return "00:00";
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(remainingSeconds)}`;
  }
  return `${minutes}:${pad2(remainingSeconds)}`;
};

/**
 * Short label for a codec id in format pickers.
 *
 * **Example** (H264 codec id)
 *
 * ```ts
 * import { singleVideoCodecShortName } from "./SingleVideoDownloadPresentation.model.js"
 * singleVideoCodecShortName("avc1.4D401E") // => "AVC1"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoCodecShortName = (codec?: string): string => {
  if (!truthy(codec) || codec === "none") {
    return "Unknown";
  }
  const head = Str.split(".")(codec ?? "")[0];
  return head === undefined ? "Unknown" : Str.toUpperCase(head);
};
