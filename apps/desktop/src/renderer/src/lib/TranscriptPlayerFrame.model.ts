import type { CSSProperties } from "react";

/**
 * Default 16:9 player aspect ratio.
 *
 * **Example** (Constant)
 *
 * ```ts
 * import { DEFAULT_VIDEO_ASPECT_RATIO } from "./TranscriptPlayerFrame.model.js"
 * DEFAULT_VIDEO_ASPECT_RATIO > 1 // => true
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const DEFAULT_VIDEO_ASPECT_RATIO = 16 / 9;

/**
 * Read a media element's intrinsic width÷height, or null before metadata is ready.
 *
 * **Example** (Return null without metadata)
 *
 * ```ts
 * import { readVideoAspectRatio } from "./TranscriptPlayerFrame.model.js"
 * readVideoAspectRatio({ videoWidth: 0, videoHeight: 720 }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readVideoAspectRatio = (media: unknown): number | null => {
  if (media === null || media === undefined || typeof media !== "object") {
    return null;
  }
  const node = {
    get videoWidth(): unknown {
      return Reflect.get(media, "videoWidth");
    },
    get videoHeight(): unknown {
      return Reflect.get(media, "videoHeight");
    },
  };
  const width = typeof node.videoWidth === "number" ? node.videoWidth : 0;
  const height = typeof node.videoHeight === "number" ? node.videoHeight : 0;
  if (width <= 0 || height <= 0) {
    return null;
  }
  return width / height;
};

/**
 * Read an image element's intrinsic width÷height, or null before it has loaded.
 *
 * **Example** (Use natural dimensions)
 *
 * ```ts
 * import { readImageAspectRatio } from "./TranscriptPlayerFrame.model.js"
 * readImageAspectRatio({ naturalWidth: 1920, naturalHeight: 1080 }) // => 16/9
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readImageAspectRatio = (image: unknown): number | null => {
  if (image === null || image === undefined || typeof image !== "object") {
    return null;
  }
  const node = {
    get naturalWidth(): unknown {
      return Reflect.get(image, "naturalWidth");
    },
    get naturalHeight(): unknown {
      return Reflect.get(image, "naturalHeight");
    },
  };
  const width = typeof node.naturalWidth === "number" ? node.naturalWidth : 0;
  const height = typeof node.naturalHeight === "number" ? node.naturalHeight : 0;
  if (width <= 0 || height <= 0) {
    return null;
  }
  return width / height;
};

/**
 * Apply a width÷height ratio to the transcript video window via CSS custom property.
 *
 * **Example** (Fallback to default)
 *
 * ```ts
 * import { transcriptPlayerAspectStyle } from "./TranscriptPlayerFrame.model.js"
 * transcriptPlayerAspectStyle(Number.NaN)["--transcript-video-aspect"] // => "1.777..."
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptPlayerAspectStyle = (ratio: number): CSSProperties & { "--transcript-video-aspect": string } => {
  const aspect = Number.isFinite(ratio) && ratio > 0 ? ratio : DEFAULT_VIDEO_ASPECT_RATIO;
  return {
    "--transcript-video-aspect": String(aspect),
  };
};
