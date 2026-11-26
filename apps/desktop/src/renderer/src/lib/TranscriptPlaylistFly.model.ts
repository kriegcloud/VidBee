import { dual } from "effect/Function";
import * as S from "effect/Schema";

// In-process geometry/cue metadata intentionally permits every JavaScript number.
// No runtime decoding is added: this declaration preserves the existing numeric contract.
const PlaybackNumber = S.declare((value: unknown): value is number => typeof value === "number");

const FlyBox = S.Struct({ height: PlaybackNumber, left: PlaybackNumber, top: PlaybackNumber, width: PlaybackNumber });
const FlyTransform = S.Struct({ scale: PlaybackNumber, translateX: PlaybackNumber, translateY: PlaybackNumber });

/**
 * Fly-to-playlist animation duration in milliseconds.
 *
 * **Example** (Duration)
 *
 * ```ts
 * import { PLAYLIST_FLY_DURATION_MS } from "./TranscriptPlaylistFly.model.js"
 * PLAYLIST_FLY_DURATION_MS // => 250
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYLIST_FLY_DURATION_MS = 250;

/**
 * CSS easing curve for the fly-to-playlist animation.
 *
 * **Example** (Easing token)
 *
 * ```ts
 * import { PLAYLIST_FLY_EASING } from "./TranscriptPlaylistFly.model.js"
 * PLAYLIST_FLY_EASING.startsWith("cubic-bezier") // => true
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYLIST_FLY_EASING = "cubic-bezier(0.77, 0, 0.175, 1)";

/**
 * Final scale relative to the destination button when the clone lands.
 *
 * **Example** (Land ratio)
 *
 * ```ts
 * import { PLAYLIST_FLY_LAND_RATIO } from "./TranscriptPlaylistFly.model.js"
 * PLAYLIST_FLY_LAND_RATIO // => 0.62
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYLIST_FLY_LAND_RATIO = 0.62;

/**
 * Query selector for the playback bar clip used when resolving fly targets.
 *
 * **Example** (Clip selector)
 *
 * ```ts
 * import { PLAYLIST_FLY_CLIP_SELECTOR } from "./TranscriptPlaylistFly.model.js"
 * PLAYLIST_FLY_CLIP_SELECTOR // => ".transcript-playback-bar-slot-clip"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYLIST_FLY_CLIP_SELECTOR = ".transcript-playback-bar-slot-clip";

/**
 * Screen-space rectangle for a fly animation endpoint.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaylistFlyBox = typeof FlyBox.Type;

/**
 * Scale and translation applied while a cover flies to the playlist button.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaylistFlyTransform = typeof FlyTransform.Type;

/**
 * Map a cover rect onto the playlist button so the clone shrinks into it.
 *
 * **Example** (Centered shrink)
 *
 * ```ts
 * import { playlistFlyTransform } from "./TranscriptPlaylistFly.model.js"
 * playlistFlyTransform({ left: 0, top: 0, width: 100, height: 50 }, { left: 80, top: 10, width: 40, height: 40 }).scale > 0 // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistFlyTransform: {
  (to: PlaylistFlyBox): (from: PlaylistFlyBox) => PlaylistFlyTransform;
  (from: PlaylistFlyBox, to: PlaylistFlyBox): PlaylistFlyTransform;
} = dual(2, (from: PlaylistFlyBox, to: PlaylistFlyBox): PlaylistFlyTransform => {
  const fromWidth = Math.max(from.width, 1);
  const fromHeight = Math.max(from.height, 1);
  const land = Math.min(to.width, to.height) * PLAYLIST_FLY_LAND_RATIO;
  return {
    scale: land / Math.min(fromWidth, fromHeight),
    translateX: to.left + to.width / 2 - (from.left + fromWidth / 2),
    translateY: to.top + to.height / 2 - (from.top + fromHeight / 2),
  };
});

/**
 * Resolve the playlist button's resting box, ignoring the bar's slide-in transform.
 *
 * **Example** (Use clip offset)
 *
 * ```ts
 * import { playlistFlyDestination } from "./TranscriptPlaylistFly.model.js"
 * const target = { left: 50, top: 20, width: 20, height: 20 }
 * playlistFlyDestination(target, { left: 40, top: 10, width: 200, height: 80 }, { left: 0, top: 0, width: 200, height: 80 }).left // => 10
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistFlyDestination: {
  (clipRect: PlaylistFlyBox | null, slotRect: PlaylistFlyBox | null): (targetRect: PlaylistFlyBox) => PlaylistFlyBox;
  (targetRect: PlaylistFlyBox, clipRect: PlaylistFlyBox | null, slotRect: PlaylistFlyBox | null): PlaylistFlyBox;
} = dual(
  3,
  (targetRect: PlaylistFlyBox, clipRect: PlaylistFlyBox | null, slotRect: PlaylistFlyBox | null): PlaylistFlyBox => {
    if (clipRect === null || slotRect === null || slotRect.height <= 0) {
      return targetRect;
    }
    return {
      height: targetRect.height,
      left: slotRect.left + (targetRect.left - clipRect.left),
      top: slotRect.top + (targetRect.top - clipRect.top),
      width: targetRect.width,
    };
  }
);

/**
 * True when a cover rect is large enough to fly from.
 *
 * **Example** (Reject zero width)
 *
 * ```ts
 * import { isPlaylistFlyBoxReady } from "./TranscriptPlaylistFly.model.js"
 * isPlaylistFlyBoxReady({ left: 0, top: 0, width: 0, height: 10 }) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isPlaylistFlyBoxReady = (box: PlaylistFlyBox | null): box is PlaylistFlyBox =>
  box !== null && box.width > 0 && box.height > 0;
