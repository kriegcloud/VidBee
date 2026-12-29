import * as O from "effect/Option";
import * as S from "effect/Schema";
import {
  applyPlaybackPositionDecision,
  isResumablePlaybackPosition,
  parsePlaybackPositions,
  playbackPositionWrite,
} from "./TranscriptPlaybackPosition.model.js";

/** Only a video that is longer than this goes on where it was left. A shorter one is meant to be seen whole. */
const longVideoSeconds = 300;

/** The length of the same file never changes by more than this, whatever Chromium rounds. */
const sameLengthSeconds = 1;

const encodePositions = S.encodeUnknownOption(S.fromJsonString(S.Unknown));

/**
 * Where a video was left, in seconds. It is null for a short video, for one that was seen to its end, and when another
 * file has taken the place of the video since. The length of the file tells that.
 *
 * **Example** (Nothing was stored yet)
 *
 * ```ts
 * import { videoPosition } from "./VideoPosition.model.js"
 * videoPosition({ duration: 600, path: "/clips/a.mp4", stored: null }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const videoPosition = (video: {
  readonly duration: number;
  readonly path: string;
  readonly stored: string | null;
}): number | null => {
  const { duration, path, stored } = video;
  const entry = parsePlaybackPositions(stored)[path];
  return entry !== undefined &&
    duration > longVideoSeconds &&
    Math.abs((entry.duration ?? 0) - duration) <= sameLengthSeconds &&
    isResumablePlaybackPosition(entry.seconds, duration)
    ? entry.seconds
    : null;
};

/**
 * The text to store after a video has moved on to `seconds`, or null when nothing is to be stored. The text holds the
 * videos that were watched last, up to a hundred. A video leaves it near its beginning and near its end.
 *
 * **Example** (A short video leaves no trace)
 *
 * ```ts
 * import { withVideoPosition } from "./VideoPosition.model.js"
 * withVideoPosition({ duration: 60, now: 0, path: "/clips/a.mp4", seconds: 30, stored: null }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const withVideoPosition = (video: {
  readonly duration: number;
  readonly now: number;
  readonly path: string;
  readonly seconds: number;
  readonly stored: string | null;
}): string | null => {
  const { duration, now, path, seconds, stored } = video;
  if (!(Number.isFinite(duration) && duration > longVideoSeconds)) return null;
  const before = parsePlaybackPositions(stored);
  const after = applyPlaybackPositionDecision(before, path, playbackPositionWrite(seconds, duration), now, duration);
  return after === before ? null : O.getOrNull(encodePositions(after));
};
