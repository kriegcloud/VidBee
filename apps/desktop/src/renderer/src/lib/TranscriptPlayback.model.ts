import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DEFAULT_VIDEO_ASPECT_RATIO } from "./TranscriptPlayerFrame.model.js";

// Model all in-process numbers without adding runtime validation.
const PlaybackNumber = S.declare((value: unknown): value is number => typeof value === "number");

const PreviousInputSchema = S.Struct({ currentTime: PlaybackNumber, previousId: S.NullOr(S.String) });
const SeekTrackSchema = S.Struct({ left: PlaybackNumber, width: PlaybackNumber });
const CoverRatioInputSchema = S.Struct({
  imageRatio: S.NullOr(PlaybackNumber).pipe(S.optionalKey),
  isAudio: S.Boolean,
  videoRatio: S.NullOr(PlaybackNumber).pipe(S.optionalKey),
});
const StartedSessionSchema = S.Struct({ downloadId: S.String, started: S.Boolean });
const BarVisibilityInputSchema = S.Struct({
  downloadId: S.NullOr(S.String),
  pathname: S.String,
  playlistCount: PlaybackNumber,
  started: S.Boolean,
});
const BarLayoutInputSchema = S.Struct({ collapsed: S.Boolean, visible: S.Boolean });

/**
 * Expanded now-playing bar height in CSS pixels.
 *
 * **Example** (Bar height)
 *
 * ```ts
 * import { PLAYBACK_BAR_HEIGHT_PX } from "./TranscriptPlayback.model.js"
 * PLAYBACK_BAR_HEIGHT_PX // => 80
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_BAR_HEIGHT_PX = 80;

/**
 * Collapsed now-playing bar peek height in CSS pixels.
 *
 * **Example** (Peek height)
 *
 * ```ts
 * import { PLAYBACK_BAR_PEEK_PX } from "./TranscriptPlayback.model.js"
 * PLAYBACK_BAR_PEEK_PX // => 2
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_BAR_PEEK_PX = 2;

/**
 * Default width÷height ratio for audio cover art in the playback bar.
 *
 * **Example** (Square art)
 *
 * ```ts
 * import { DEFAULT_AUDIO_COVER_RATIO } from "./TranscriptPlayback.model.js"
 * DEFAULT_AUDIO_COVER_RATIO // => 1
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const DEFAULT_AUDIO_COVER_RATIO = 1;

/**
 * Shared Tailwind class string for round playback-bar control buttons.
 *
 * **Example** (Control class)
 *
 * ```ts
 * import { PLAYBACK_BAR_CONTROL_CLASS } from "./TranscriptPlayback.model.js"
 * PLAYBACK_BAR_CONTROL_CLASS.includes("rounded-full") // => true
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_BAR_CONTROL_CLASS = "size-10 shrink-0 rounded-full p-0 [&_svg]:size-5";

/**
 * Playback rates offered in the now-playing speed menu.
 *
 * **Example** (Includes normal speed)
 *
 * ```ts
 * import { PLAYBACK_RATES } from "./TranscriptPlayback.model.js"
 * PLAYBACK_RATES.includes(1) // => true
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/**
 * Default playback rate when the user has not chosen a speed.
 *
 * **Example** (Normal speed)
 *
 * ```ts
 * import { DEFAULT_PLAYBACK_RATE } from "./TranscriptPlayback.model.js"
 * DEFAULT_PLAYBACK_RATE // => 1
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const DEFAULT_PLAYBACK_RATE = 1;

/**
 * Seconds from the start where Previous restarts instead of skipping back.
 *
 * **Example** (Restart window)
 *
 * ```ts
 * import { PLAYBACK_PREVIOUS_RESTART_SECONDS } from "./TranscriptPlayback.model.js"
 * PLAYBACK_PREVIOUS_RESTART_SECONDS // => 3
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_PREVIOUS_RESTART_SECONDS = 3;

/**
 * Previous-button behavior at the start of a track.
 *
 * **Example** (Accept skip)
 *
 * ```ts
 * import { PlaybackPreviousCommand } from "./TranscriptPlayback.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * Result.isSuccess(S.decodeResult(PlaybackPreviousCommand)("skip")) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PlaybackPreviousCommand = LiteralKit(["seek-start", "skip"]);

/**
 * Encoded previous-button command stored on skip controls.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackPreviousCommand = typeof PlaybackPreviousCommand.Encoded;

const MIN_PLAYBACK_RATE = 0.25;
const MAX_PLAYBACK_RATE = 3;

const TRANSCRIPT_DETAIL_PATH = /^\/downloads\/[^/]+\/transcript$/;

const normalizePlaybackPathname = (pathname: string): string => {
  const trimmed = Str.replace(/\/+$/, "")(pathname);
  return trimmed.length === 0 ? "/" : trimmed;
};

/**
 * Choose whether Previous should restart the current item or skip backward.
 *
 * **Example** (Restart when far from start)
 *
 * ```ts
 * import { resolvePlaybackPreviousCommand } from "./TranscriptPlayback.model.js"
 * resolvePlaybackPreviousCommand({ currentTime: 4, previousId: "x" }) // => "seek-start"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolvePlaybackPreviousCommand = (input: typeof PreviousInputSchema.Type): PlaybackPreviousCommand => {
  if (input.currentTime > PLAYBACK_PREVIOUS_RESTART_SECONDS) {
    return "seek-start";
  }
  return input.previousId !== null && input.previousId.length > 0 ? "skip" : "seek-start";
};

/**
 * Keep a user-chosen playback rate inside the supported range.
 *
 * **Example** (Clamp high rate)
 *
 * ```ts
 * import { clampPlaybackRate } from "./TranscriptPlayback.model.js"
 * clampPlaybackRate(5) // => 3
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const clampPlaybackRate = (rate: number): number => {
  if (!(Number.isFinite(rate) && rate > 0)) {
    return DEFAULT_PLAYBACK_RATE;
  }
  return Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, rate));
};

/**
 * Format a rate for the playback-bar label without trailing zeros.
 *
 * **Example** (Trim zeros)
 *
 * ```ts
 * import { formatPlaybackRate } from "./TranscriptPlayback.model.js"
 * formatPlaybackRate(1.5) // => "1.5"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const formatPlaybackRate = (rate: number): string => String(Number(clampPlaybackRate(rate).toFixed(2)));

/**
 * True when the hash path is any transcript detail page.
 *
 * **Example** (Match detail route)
 *
 * ```ts
 * import { isTranscriptDetailPathname } from "./TranscriptPlayback.model.js"
 * isTranscriptDetailPathname("/downloads/id/transcript/") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isTranscriptDetailPathname = (pathname: string): boolean =>
  TRANSCRIPT_DETAIL_PATH.test(normalizePlaybackPathname(pathname));

/**
 * Match a transcript detail pathname to a download id.
 *
 * **Example** (Exact match)
 *
 * ```ts
 * import { isTranscriptDetailPath } from "./TranscriptPlayback.model.js"
 * isTranscriptDetailPath("/downloads/abc/transcript", "abc") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isTranscriptDetailPath: {
  (downloadId: string): (pathname: string) => boolean;
  (pathname: string, downloadId: string): boolean;
} = dual(2, (pathname: string, downloadId: string): boolean => {
  if (downloadId.length === 0) {
    return false;
  }
  return normalizePlaybackPathname(pathname) === `/downloads/${downloadId}/transcript`;
});

/**
 * Clamp currentTime/duration into a 0–100 fill percent for the mini seek bar.
 *
 * **Example** (Halfway)
 *
 * ```ts
 * import { playbackSeekPercent } from "./TranscriptPlayback.model.js"
 * playbackSeekPercent(50, 100) // => 50
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackSeekPercent: {
  (duration: number): (currentTime: number) => number;
  (currentTime: number, duration: number): number;
} = dual(2, (currentTime: number, duration: number): number => {
  if (!Number.isFinite(currentTime)) {
    return 0;
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (currentTime / duration) * 100));
});

const playbackSeekTimeFromClientXBody = (
  clientX: number,
  track: typeof SeekTrackSchema.Type,
  duration: number
): number => {
  if (!(Number.isFinite(clientX) && Number.isFinite(duration) && duration > 0)) {
    return 0;
  }
  if (!(Number.isFinite(track.width) && track.width > 0)) {
    return 0;
  }
  const ratio = Math.min(1, Math.max(0, (clientX - track.left) / track.width));
  return ratio * duration;
};

/**
 * Map a client X on the seek track to a time in seconds.
 *
 * **Example** (Middle click)
 *
 * ```ts
 * import { playbackSeekTimeFromClientX } from "./TranscriptPlayback.model.js"
 * playbackSeekTimeFromClientX(150, { left: 100, width: 100 }, 200) // => 100
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackSeekTimeFromClientX: {
  (track: typeof SeekTrackSchema.Type, duration: number): (clientX: number) => number;
  (clientX: number, track: typeof SeekTrackSchema.Type, duration: number): number;
} = dual(3, playbackSeekTimeFromClientXBody);

/**
 * Pick the now-playing cover width÷height for audio art, video, or a still image.
 *
 * **Example** (Audio fallback)
 *
 * ```ts
 * import { playbackBarCoverRatio } from "./TranscriptPlayback.model.js"
 * playbackBarCoverRatio({ isAudio: true, imageRatio: null, videoRatio: null }) // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackBarCoverRatio = (input: typeof CoverRatioInputSchema.Type): number => {
  const image =
    typeof input.imageRatio === "number" && Number.isFinite(input.imageRatio) && input.imageRatio > 0
      ? input.imageRatio
      : null;
  const video =
    typeof input.videoRatio === "number" && Number.isFinite(input.videoRatio) && input.videoRatio > 0
      ? input.videoRatio
      : null;
  if (input.isAudio) {
    return image ?? DEFAULT_AUDIO_COVER_RATIO;
  }
  return video ?? image ?? DEFAULT_VIDEO_ASPECT_RATIO;
};

/**
 * Keep a started session when opening a different transcript.
 *
 * **Example** (Keep while switching)
 *
 * ```ts
 * import { shouldKeepPlaybackSession } from "./TranscriptPlayback.model.js"
 * shouldKeepPlaybackSession({ downloadId: "a", started: true }, "b") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldKeepPlaybackSession: {
  (nextDownloadId: string): (current: typeof StartedSessionSchema.Type | null) => boolean;
  (current: typeof StartedSessionSchema.Type | null, nextDownloadId: string): boolean;
} = dual(2, (current: typeof StartedSessionSchema.Type | null, nextDownloadId: string): boolean => {
  if (current === null || current.started !== true) {
    return false;
  }
  return current.downloadId !== nextDownloadId;
});

/**
 * Show the now-playing bar only on Home and transcript detail pages after playback starts.
 *
 * **Example** (Hide off Home)
 *
 * ```ts
 * import { shouldShowPlaybackBar } from "./TranscriptPlayback.model.js"
 * shouldShowPlaybackBar({ downloadId: "a", pathname: "/settings", playlistCount: 1, started: true }) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldShowPlaybackBar = (input: typeof BarVisibilityInputSchema.Type): boolean =>
  Boolean(
    (normalizePlaybackPathname(input.pathname) === "/" || isTranscriptDetailPathname(input.pathname)) &&
      input.started === true &&
      input.downloadId !== null &&
      input.downloadId.length > 0 &&
      input.playlistCount > 0
  );

/**
 * Collapse the now-playing bar to the seek strip on any transcript detail page.
 *
 * **Example** (Collapse on detail)
 *
 * ```ts
 * import { shouldCollapsePlaybackBar } from "./TranscriptPlayback.model.js"
 * shouldCollapsePlaybackBar("/downloads/a/transcript") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldCollapsePlaybackBar = (pathname: string): boolean => isTranscriptDetailPathname(pathname);

/**
 * Layout height reserved for the now-playing bar.
 *
 * **Example** (Peek height)
 *
 * ```ts
 * import { playbackBarReservedHeightPx } from "./TranscriptPlayback.model.js"
 * playbackBarReservedHeightPx({ collapsed: true, visible: true }) // => 2
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackBarReservedHeightPx = (input: typeof BarLayoutInputSchema.Type): number => {
  if (!input.visible) {
    return 0;
  }
  return input.collapsed ? PLAYBACK_BAR_PEEK_PX : PLAYBACK_BAR_HEIGHT_PX;
};

/**
 * Mark a library row when it owns the started now-playing session.
 *
 * **Example** (Match started session)
 *
 * ```ts
 * import { isNowPlayingLibraryItem } from "./TranscriptPlayback.model.js"
 * isNowPlayingLibraryItem({ downloadId: "a", started: true }, "a") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isNowPlayingLibraryItem: {
  (downloadId: string): (session: typeof StartedSessionSchema.Type | null) => boolean;
  (session: typeof StartedSessionSchema.Type | null, downloadId: string): boolean;
} = dual(2, (session: typeof StartedSessionSchema.Type | null, downloadId: string): boolean => {
  if (session === null || session.started !== true || downloadId.length === 0) {
    return false;
  }
  return session.downloadId === downloadId;
});
