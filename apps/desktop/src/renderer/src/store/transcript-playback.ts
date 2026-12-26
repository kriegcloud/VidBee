import { DEFAULT_PLAYBACK_RATE, shouldKeepPlaybackSession } from "@renderer/lib/TranscriptPlayback.model.js";
import { activatePlaybackPlaylistItemAtom, playlistPlaybackProgressAtom } from "@renderer/store/transcript-playlist";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import { atom } from "jotai";
import type { Setter } from "jotai";

// In-process metadata permits all JavaScript numbers, including NaN and infinities.
// These schemas model types only; callers are neither decoded nor cloned.
const PlaybackNumber = S.declare((value: unknown): value is number => typeof value === "number");

const EnsurePlaybackSessionInputSchema = S.Struct({
  downloadId: S.String,
  filePath: S.NullOr(S.String),
  isAudio: S.Boolean,
  subtitle: S.NullOr(S.String),
  thumbnail: S.NullOr(S.String),
  title: S.String,
});
const TranscriptPlaybackSessionSchema = S.Struct({
  downloadId: S.String,
  filePath: S.NullOr(S.String),
  isAudio: S.Boolean,
  playWhenReady: S.Boolean,
  seekTo: S.NullOr(PlaybackNumber),
  started: S.Boolean,
  subtitle: S.NullOr(S.String),
  thumbnail: S.NullOr(S.String),
  title: S.String,
});
const TranscriptPlaybackClockSchema = S.Struct({
  currentTime: PlaybackNumber,
  duration: PlaybackNumber,
  playing: S.Boolean,
});
const TranscriptPlaybackPresentationSchema = S.Struct({
  currentSpeakerName: S.NullOr(S.String),
  currentSpeakerSortIndex: S.NullOr(PlaybackNumber),
});
const TranscriptPlaybackVolumeSchema = S.Struct({
  muted: S.Boolean,
  volume: PlaybackNumber,
});
const TakePlaybackSessionInputSchema = S.Struct({
  ...EnsurePlaybackSessionInputSchema.fields,
  seekTo: PlaybackNumber.pipe(S.NullOr, S.optionalKey),
});

const PlaybackSlotIdSchema = LiteralKit(["bar", "page"]);
const PlaybackSlotElement = S.declare((value: unknown): value is HTMLElement => {
  const elementConstructor = Reflect.get(globalThis, "HTMLElement");
  return typeof elementConstructor === "function" && value instanceof elementConstructor;
});
const PlaybackSlotsSchema = S.Struct({
  bar: PlaybackSlotElement.pipe(S.NullOr, S.mutableKey),
  page: PlaybackSlotElement.pipe(S.NullOr, S.mutableKey),
});

/**
 * DOM slot ids that may host the floating playback bar.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackSlotId = typeof PlaybackSlotIdSchema.Type;

/**
 * Active transcript playback session owned by the renderer store.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptPlaybackSession = typeof TranscriptPlaybackSessionSchema.Type;

/**
 * Published playback clock snapshot for subscribers.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptPlaybackClock = typeof TranscriptPlaybackClockSchema.Type;

/**
 * Speaker label shown during playback.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptPlaybackPresentation = typeof TranscriptPlaybackPresentationSchema.Type;

/**
 * Persisted volume and mute state for the global player.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptPlaybackVolume = typeof TranscriptPlaybackVolumeSchema.Type;

/**
 * Imperative media controls registered by the playback host.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptPlayerControls {
  readonly pause: () => void;
  readonly play: () => void;
  readonly seek: (seconds: number) => void;
  readonly setPlaybackRate: (rate: number) => void;
  readonly setVolume: (volume: number) => void;
  readonly toggle: () => void;
  readonly toggleMute: () => void;
}

/**
 * Input used when ensuring a playback session without taking control.
 *
 * @category models
 * @since 0.0.0
 */
export type EnsurePlaybackSessionInput = typeof EnsurePlaybackSessionInputSchema.Type;

/**
 * Input used when the user explicitly starts playback.
 *
 * @category models
 * @since 0.0.0
 */
export type TakePlaybackSessionInput = typeof TakePlaybackSessionInputSchema.Type;

/**
 * Default clock emitted before any media reports timing.
 *
 * **Example** (Zeroed clock)
 *
 * ```ts
 * import { EMPTY_PLAYBACK_CLOCK } from "./transcript-playback.js"
 * EMPTY_PLAYBACK_CLOCK.playing // => false
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const EMPTY_PLAYBACK_CLOCK: TranscriptPlaybackClock = {
  currentTime: 0,
  duration: 0,
  playing: false,
};

/**
 * Milliseconds between playback clock publishes while playing.
 *
 * **Example** (Publish interval)
 *
 * ```ts
 * import { PLAYBACK_CLOCK_PUBLISH_MS } from "./transcript-playback.js"
 * PLAYBACK_CLOCK_PUBLISH_MS // => 250
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_CLOCK_PUBLISH_MS = 250;

/**
 * Quantize a clock sample so sub-threshold ticks share one publish bucket.
 *
 * **Example** (Zero for invalid)
 *
 * ```ts
 * import { playbackClockPublishBucket } from "./transcript-playback.js"
 * playbackClockPublishBucket(-1) // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackClockPublishBucket = (seconds: number): number => {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.floor((seconds * 1000) / PLAYBACK_CLOCK_PUBLISH_MS);
};

/**
 * Decide whether subscribers should see this clock sample.
 *
 * **Example** (Publish on play flip)
 *
 * ```ts
 * import { shouldPublishPlaybackClock } from "./transcript-playback.js"
 * shouldPublishPlaybackClock({ currentTime: 0, duration: 10, playing: false }, { currentTime: 0, duration: 10, playing: true }) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldPublishPlaybackClock: {
  (next: TranscriptPlaybackClock): (previous: TranscriptPlaybackClock) => boolean;
  (previous: TranscriptPlaybackClock, next: TranscriptPlaybackClock): boolean;
} = dual(2, (previous: TranscriptPlaybackClock, next: TranscriptPlaybackClock): boolean => {
  if (previous.playing !== next.playing) {
    return true;
  }
  if (playbackClockPublishBucket(previous.duration) !== playbackClockPublishBucket(next.duration)) {
    return true;
  }
  return playbackClockPublishBucket(previous.currentTime) !== playbackClockPublishBucket(next.currentTime);
});

/**
 * Default speaker presentation before cues arrive.
 *
 * **Example** (Empty presentation)
 *
 * ```ts
 * import { EMPTY_PLAYBACK_PRESENTATION } from "./transcript-playback.js"
 * EMPTY_PLAYBACK_PRESENTATION.currentSpeakerName // => null
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const EMPTY_PLAYBACK_PRESENTATION: TranscriptPlaybackPresentation = {
  currentSpeakerName: null,
  currentSpeakerSortIndex: null,
};

/**
 * Default volume before the host registers controls.
 *
 * **Example** (Full volume)
 *
 * ```ts
 * import { DEFAULT_PLAYBACK_VOLUME } from "./transcript-playback.js"
 * DEFAULT_PLAYBACK_VOLUME.volume // => 1
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const DEFAULT_PLAYBACK_VOLUME: TranscriptPlaybackVolume = {
  muted: false,
  volume: 1,
};

/**
 * Re-export of the default playback rate for strict differentials.
 *
 * **Example** (Normal speed)
 *
 * ```ts
 * import { DEFAULT_PLAYBACK_RATE_STRICT } from "./transcript-playback.js"
 * DEFAULT_PLAYBACK_RATE_STRICT // => 1
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const DEFAULT_PLAYBACK_RATE_STRICT = DEFAULT_PLAYBACK_RATE;

/**
 * Refresh an existing session for the same download.
 *
 * **Example** (Keep cross-page session)
 *
 * ```ts
 * import { mergeEnsurePlaybackSession } from "./transcript-playback.js"
 * mergeEnsurePlaybackSession({ downloadId: "a", started: true, playWhenReady: false, seekTo: null, filePath: "/x", isAudio: false, subtitle: null, thumbnail: null, title: "t" }, { downloadId: "b", filePath: null, isAudio: false, subtitle: null, thumbnail: null, title: "t" })?.downloadId // => "a"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeEnsurePlaybackSession: {
  (input: EnsurePlaybackSessionInput): (current: TranscriptPlaybackSession | null) => TranscriptPlaybackSession | null;
  (current: TranscriptPlaybackSession | null, input: EnsurePlaybackSessionInput): TranscriptPlaybackSession | null;
} = dual(
  2,
  (current: TranscriptPlaybackSession | null, input: EnsurePlaybackSessionInput): TranscriptPlaybackSession | null => {
    if (current?.downloadId === input.downloadId) {
      return {
        ...current,
        filePath: input.filePath,
        isAudio: input.isAudio,
        subtitle: input.subtitle,
        thumbnail: input.thumbnail,
        title: input.title,
      };
    }
    if (shouldKeepPlaybackSession(current, input.downloadId)) {
      return current;
    }
    return { ...input, playWhenReady: false, seekTo: null, started: false };
  }
);

/**
 * Replace the current session because the user started playback.
 *
 * **Example** (Take sets started)
 *
 * ```ts
 * import { mergeTakePlaybackSession } from "./transcript-playback.js"
 * mergeTakePlaybackSession(null, { downloadId: "a", filePath: "/x", isAudio: false, subtitle: null, thumbnail: null, title: "t" }).started // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeTakePlaybackSession: {
  (input: TakePlaybackSessionInput): (current: TranscriptPlaybackSession | null) => TranscriptPlaybackSession;
  (current: TranscriptPlaybackSession | null, input: TakePlaybackSessionInput): TranscriptPlaybackSession;
} = dual(2, (current: TranscriptPlaybackSession | null, input: TakePlaybackSessionInput): TranscriptPlaybackSession => {
  const seekTo = input.seekTo ?? null;
  if (current?.downloadId === input.downloadId) {
    return {
      ...current,
      filePath: input.filePath,
      isAudio: input.isAudio,
      playWhenReady: true,
      seekTo,
      started: true,
      subtitle: input.subtitle,
      thumbnail: input.thumbnail,
      title: input.title,
    };
  }
  return { ...input, playWhenReady: true, seekTo, started: true };
});

/**
 * Clear one-shot autoplay flags after the host has applied them.
 *
 * **Example** (Consume playWhenReady)
 *
 * ```ts
 * import { consumePlaybackPlayWhenReady } from "./transcript-playback.js"
 * consumePlaybackPlayWhenReady({ downloadId: "a", playWhenReady: true, seekTo: 5, started: true, filePath: null, isAudio: false, subtitle: null, thumbnail: null, title: "t" })?.playWhenReady // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const consumePlaybackPlayWhenReady = (
  current: TranscriptPlaybackSession | null
): TranscriptPlaybackSession | null => {
  if (current === null || current.playWhenReady !== true) {
    return current;
  }
  return { ...current, playWhenReady: false, seekTo: null };
};

/**
 * Mark that the user has actually started playback.
 *
 * **Example** (Mark started)
 *
 * ```ts
 * import { markPlaybackStarted } from "./transcript-playback.js"
 * markPlaybackStarted({ downloadId: "a", started: false, playWhenReady: false, seekTo: null, filePath: null, isAudio: false, subtitle: null, thumbnail: null, title: "t" })?.started // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const markPlaybackStarted = (current: TranscriptPlaybackSession | null): TranscriptPlaybackSession | null => {
  if (current === null || current.started === true) {
    return current;
  }
  return { ...current, started: true };
};

/**
 * Drop a session that never started when its transcript page unmounts.
 *
 * **Example** (Release idle)
 *
 * ```ts
 * import { releaseIdlePlayback } from "./transcript-playback.js"
 * releaseIdlePlayback({ downloadId: "a", started: false, playWhenReady: false, seekTo: null, filePath: null, isAudio: false, subtitle: null, thumbnail: null, title: "t" }, "a") // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const releaseIdlePlayback: {
  (downloadId: string): (current: TranscriptPlaybackSession | null) => TranscriptPlaybackSession | null;
  (current: TranscriptPlaybackSession | null, downloadId: string): TranscriptPlaybackSession | null;
} = dual(2, (current: TranscriptPlaybackSession | null, downloadId: string): TranscriptPlaybackSession | null => {
  if (current === null || current.downloadId !== downloadId || current.started === true) {
    return current;
  }
  return null;
});

const resetPlaybackSurface = (set: Setter): void => {
  set(playbackClockAtom, EMPTY_PLAYBACK_CLOCK);
  set(playbackPresentationAtom, EMPTY_PLAYBACK_PRESENTATION);
  set(playbackControlsAtom, null);
  set(playbackFailedAtom, false);
};

/**
 * Active playback session or null when idle.
 *
 * **Example** (Session atom)
 *
 * ```ts
 * import { playbackSessionAtom } from "./transcript-playback.js"
 * // jotai get(playbackSessionAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackSessionAtom = atom<TranscriptPlaybackSession | null>(null);

/**
 * Published playback clock for list rows and the bar.
 *
 * **Example** (Clock atom)
 *
 * ```ts
 * import { playbackClockAtom } from "./transcript-playback.js"
 * // jotai get(playbackClockAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackClockAtom = atom<TranscriptPlaybackClock>(EMPTY_PLAYBACK_CLOCK);

/**
 * Play/pause only, so list rows do not rerender on every clock tick.
 *
 * **Example** (Playing flag)
 *
 * ```ts
 * import { playbackPlayingAtom } from "./transcript-playback.js"
 * // jotai get(playbackPlayingAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackPlayingAtom = atom((get) => get(playbackClockAtom).playing);

/**
 * Speaker presentation while media plays.
 *
 * **Example** (Presentation atom)
 *
 * ```ts
 * import { playbackPresentationAtom } from "./transcript-playback.js"
 * // jotai get(playbackPresentationAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackPresentationAtom = atom<TranscriptPlaybackPresentation>(EMPTY_PLAYBACK_PRESENTATION);

/**
 * Global volume and mute for the playback host.
 *
 * **Example** (Volume atom)
 *
 * ```ts
 * import { playbackVolumeAtom } from "./transcript-playback.js"
 * // jotai get(playbackVolumeAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackVolumeAtom = atom<TranscriptPlaybackVolume>(DEFAULT_PLAYBACK_VOLUME);

/**
 * User-selected playback rate.
 *
 * **Example** (Rate atom)
 *
 * ```ts
 * import { playbackRateAtom } from "./transcript-playback.js"
 * // jotai get(playbackRateAtom) // => 1
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackRateAtom = atom(DEFAULT_PLAYBACK_RATE);

/**
 * Last known aspect ratio for layout reservation.
 *
 * **Example** (Aspect atom)
 *
 * ```ts
 * import { playbackAspectRatioAtom } from "./transcript-playback.js"
 * // jotai get(playbackAspectRatioAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackAspectRatioAtom = atom<number | null>(null);

/**
 * Imperative controls registered by Video.js.
 *
 * **Example** (Controls atom)
 *
 * ```ts
 * import { playbackControlsAtom } from "./transcript-playback.js"
 * // jotai get(playbackControlsAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackControlsAtom = atom<TranscriptPlayerControls | null>(null);

/**
 * Whether the current item cannot be played, for example because its file is missing.
 *
 * **Example** (Read the failure)
 *
 * ```ts
 * import { playbackFailedAtom } from "@renderer/store/transcript-playback";
 *
 * console.log(playbackFailedAtom.init); // false
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const playbackFailedAtom = atom(false);

/**
 * DOM targets used when re-homing the player between bar and page.
 *
 * **Example** (Slots atom)
 *
 * ```ts
 * import { playbackSlotsAtom } from "./transcript-playback.js"
 * // jotai get(playbackSlotsAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackSlotsAtom = atom<typeof PlaybackSlotsSchema.Type>({
  bar: null,
  page: null,
});

/**
 * Create or refresh the now-playing session without resetting an in-flight one.
 *
 * **Example** (Ensure session)
 *
 * ```ts
 * import { ensurePlaybackSessionAtom } from "./transcript-playback.js"
 * // jotai set(ensurePlaybackSessionAtom, { downloadId: "a", filePath: null, isAudio: false, subtitle: null, thumbnail: null, title: "t" })
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const ensurePlaybackSessionAtom = atom(null, (get, set, input: EnsurePlaybackSessionInput) => {
  const current = get(playbackSessionAtom);
  const next = mergeEnsurePlaybackSession(current, input);
  if (next === current) {
    return;
  }
  if (current?.downloadId === input.downloadId) {
    set(playbackSessionAtom, next);
    return;
  }
  set(playbackSessionAtom, next);
  resetPlaybackSurface(set);
});

/**
 * Replace the current session because the user started this transcript.
 *
 * **Example** (Take session)
 *
 * ```ts
 * import { takePlaybackSessionAtom } from "./transcript-playback.js"
 * // jotai set(takePlaybackSessionAtom, { downloadId: "a", filePath: "/x", isAudio: false, subtitle: null, thumbnail: null, title: "t" })
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const takePlaybackSessionAtom = atom(null, (get, set, input: TakePlaybackSessionInput) => {
  set(activatePlaybackPlaylistItemAtom, input.downloadId);
  const current = get(playbackSessionAtom);
  const next = mergeTakePlaybackSession(current, input);
  if (current?.downloadId === input.downloadId) {
    set(playbackSessionAtom, next);
    return;
  }
  set(playbackSessionAtom, next);
  resetPlaybackSurface(set);
});

/**
 * Clear one-shot autoplay flags after the host has applied them.
 *
 * **Example** (Consume autoplay)
 *
 * ```ts
 * import { consumePlaybackPlayWhenReadyAtom } from "./transcript-playback.js"
 * // jotai set(consumePlaybackPlayWhenReadyAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const consumePlaybackPlayWhenReadyAtom = atom(null, (get, set) => {
  const current = get(playbackSessionAtom);
  const next = consumePlaybackPlayWhenReady(current);
  if (next === current) {
    return;
  }
  set(playbackSessionAtom, next);
});

/**
 * Mark that the user has actually started playback so the bar may appear later.
 *
 * **Example** (Mark started atom)
 *
 * ```ts
 * import { markPlaybackStartedAtom } from "./transcript-playback.js"
 * // jotai set(markPlaybackStartedAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const markPlaybackStartedAtom = atom(null, (get, set) => {
  const current = get(playbackSessionAtom);
  if (current === null || current.started === true) {
    return;
  }
  set(activatePlaybackPlaylistItemAtom, current.downloadId);
  const next = markPlaybackStarted(current);
  set(playbackSessionAtom, next);
});

/**
 * Recreate a started, paused session after relaunch so the bar can return.
 *
 * **Example** (Restore session)
 *
 * ```ts
 * import { restorePlaybackSessionAtom } from "./transcript-playback.js"
 * // jotai set(restorePlaybackSessionAtom, { downloadId: "a", filePath: null, isAudio: false, subtitle: null, thumbnail: null, title: "t" })
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const restorePlaybackSessionAtom = atom(null, (get, set, input: EnsurePlaybackSessionInput) => {
  const current = get(playbackSessionAtom);
  if (current?.started === true) {
    return;
  }
  set(activatePlaybackPlaylistItemAtom, input.downloadId);
  const progress = get(playlistPlaybackProgressAtom)[input.downloadId];
  set(playbackSessionAtom, { ...input, playWhenReady: false, seekTo: null, started: true });
  set(playbackClockAtom, {
    currentTime: progress?.currentTime ?? 0,
    duration: progress?.duration ?? 0,
    playing: false,
  });
  set(playbackPresentationAtom, EMPTY_PLAYBACK_PRESENTATION);
  set(playbackControlsAtom, null);
});

/**
 * Drop a session that never started when its transcript page unmounts.
 *
 * **Example** (Release idle atom)
 *
 * ```ts
 * import { releaseIdlePlaybackAtom } from "./transcript-playback.js"
 * // jotai set(releaseIdlePlaybackAtom, "download-id")
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const releaseIdlePlaybackAtom = atom(null, (get, set, downloadId: string) => {
  const current = get(playbackSessionAtom);
  const next = releaseIdlePlayback(current, downloadId);
  if (next === current) {
    return;
  }
  set(playbackSessionAtom, next);
  if (next === null) {
    resetPlaybackSurface(set);
  }
});

/**
 * Keep a clip that has ended loaded on its own transcript page, as if it was not started yet.
 *
 * **Details**
 *
 * The page shows the player for as long as it is open. Playing the clip again starts the session again, and
 * leaving the page drops it.
 *
 * **Example** (Rest session)
 *
 * ```ts
 * import { restPlaybackSessionAtom } from "./transcript-playback.js"
 * // jotai set(restPlaybackSessionAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const restPlaybackSessionAtom = atom(null, (get, set) => {
  const current = get(playbackSessionAtom);
  if (current === null) {
    return;
  }
  set(playbackSessionAtom, { ...current, playWhenReady: false, seekTo: null, started: false });
});

/**
 * Stop playback and dispose the global player.
 *
 * **Example** (Close session)
 *
 * ```ts
 * import { closePlaybackSessionAtom } from "./transcript-playback.js"
 * // jotai set(closePlaybackSessionAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const closePlaybackSessionAtom = atom(null, (_get, set) => {
  set(playbackSessionAtom, null);
  set(playbackClockAtom, EMPTY_PLAYBACK_CLOCK);
  set(playbackPresentationAtom, EMPTY_PLAYBACK_PRESENTATION);
  set(playbackAspectRatioAtom, null);
  set(playbackControlsAtom, null);
  set(playbackFailedAtom, false);
});

/**
 * Register a rehome target. Clearing only applies when the same node unmounts.
 *
 * **Example** (Set slot)
 *
 * ```ts
 * import { setPlaybackSlotAtom } from "./transcript-playback.js"
 * // jotai set(setPlaybackSlotAtom, { slot: "bar", el: element })
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const setPlaybackSlotAtom = atom(
  null,
  (get, set, update: { el: HTMLElement | null; expected?: HTMLElement | null; slot: PlaybackSlotId }) => {
    const prev = get(playbackSlotsAtom);
    if (update.el === null) {
      if (update.expected !== undefined && update.expected !== null && prev[update.slot] !== update.expected) {
        return;
      }
      if (prev[update.slot] === null) {
        return;
      }
      set(playbackSlotsAtom, { ...prev, [update.slot]: null });
      return;
    }
    if (prev[update.slot] === update.el) {
      return;
    }
    set(playbackSlotsAtom, { ...prev, [update.slot]: update.el });
  }
);
