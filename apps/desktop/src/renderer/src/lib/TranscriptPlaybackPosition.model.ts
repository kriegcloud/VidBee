import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as MutableHashMap from "effect/MutableHashMap";
import * as O from "effect/Option";
import * as R from "effect/Record";
import * as S from "effect/Schema";

// In-process metadata permits all JavaScript numbers, including NaN and infinities.
// These schemas model types only; callers are neither decoded nor cloned.
const PlaybackNumber = S.declare((value: unknown): value is number => typeof value === "number");

const PlaybackPositionDataSchema = S.Struct({
  duration: S.optionalKey(PlaybackNumber),
  seconds: PlaybackNumber,
  updatedAt: PlaybackNumber,
});
const PlaybackPositionsDataSchema = S.Record(S.String, PlaybackPositionDataSchema);
const ResumeSeekPlanSchema = LiteralKit(["done", "seek", "skip", "wait"]);

/**
 * Storage key for per-download resume points.
 *
 * **Example** (Stable key)
 *
 * ```ts
 * import { PLAYBACK_POSITION_STORAGE_KEY } from "./TranscriptPlaybackPosition.model.js"
 * PLAYBACK_POSITION_STORAGE_KEY // => "vidbee.transcript.playback-position"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_POSITION_STORAGE_KEY = "vidbee.transcript.playback-position";

/**
 * Minimum seconds away from the start before a resume seek is allowed.
 *
 * **Example** (Policy floor)
 *
 * ```ts
 * import { MIN_RESUME_SECONDS } from "./TranscriptPlaybackPosition.model.js"
 * MIN_RESUME_SECONDS // => 5
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const MIN_RESUME_SECONDS = 5;

/**
 * Seconds from the end where stored progress is cleared instead of resumed.
 *
 * **Example** (End margin)
 *
 * ```ts
 * import { END_MARGIN_SECONDS } from "./TranscriptPlaybackPosition.model.js"
 * END_MARGIN_SECONDS // => 5
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const END_MARGIN_SECONDS = 5;

/**
 * Throttle interval for persisting playback position while the clock moves.
 *
 * **Example** (Save cadence)
 *
 * ```ts
 * import { PLAYBACK_POSITION_SAVE_INTERVAL_MS } from "./TranscriptPlaybackPosition.model.js"
 * PLAYBACK_POSITION_SAVE_INTERVAL_MS // => 1000
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const PLAYBACK_POSITION_SAVE_INTERVAL_MS = 1000;

/**
 * Tolerance used when deciding whether a resume seek already landed.
 *
 * **Example** (Stuck epsilon)
 *
 * ```ts
 * import { RESUME_STUCK_EPSILON_SECONDS } from "./TranscriptPlaybackPosition.model.js"
 * RESUME_STUCK_EPSILON_SECONDS // => 1.25
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const RESUME_STUCK_EPSILON_SECONDS = 1.25;

/**
 * Maximum number of download ids kept in the playback-position map.
 *
 * **Example** (Capacity cap)
 *
 * ```ts
 * import { MAX_STORED_PLAYBACK_POSITIONS } from "./TranscriptPlaybackPosition.model.js"
 * MAX_STORED_PLAYBACK_POSITIONS // => 100
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const MAX_STORED_PLAYBACK_POSITIONS = 100;

/**
 * One remembered playback position.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackPositionEntry = typeof PlaybackPositionDataSchema.Type;

/**
 * Map of download id to the last remembered playback position.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackPositions = typeof PlaybackPositionsDataSchema.Type;

/**
 * Decisions for storing a clock sample.
 *
 * **Example** (Accept save)
 *
 * ```ts
 * import { PlaybackPositionAction } from "./TranscriptPlaybackPosition.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * Result.isSuccess(S.decodeResult(PlaybackPositionAction)("save")) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PlaybackPositionAction = LiteralKit(["clear", "keep", "save"]);

/**
 * Payload-bearing decisions for storing a clock sample.
 *
 * **Example** (Save a sample)
 *
 * ```ts
 * import { PlaybackPositionWriteSchema } from "./TranscriptPlaybackPosition.model.js"
 * PlaybackPositionWriteSchema.make({ action: "save", seconds: 12 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PlaybackPositionWriteSchema = S.Union([
  S.Struct({ action: S.Literal(PlaybackPositionAction.Enum.clear) }),
  S.Struct({ action: S.Literal(PlaybackPositionAction.Enum.keep) }),
  S.Struct({ action: S.Literal(PlaybackPositionAction.Enum.save), seconds: S.Finite }),
]);

/**
 * Outcome of evaluating one clock sample against resume policy.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackPositionWrite = typeof PlaybackPositionWriteSchema.Type;

/**
 * Resume seek plan while Video.js warms up.
 *
 * @category models
 * @since 0.0.0
 */
export type ResumeSeekPlan = typeof ResumeSeekPlanSchema.Type;

const finitePositive = (value: number): boolean => Number.isFinite(value) && value > 0;

const PlaybackPositionEntrySchema = S.Struct({
  duration: S.optional(S.Finite),
  seconds: S.Finite,
  updatedAt: S.Finite,
});

const PlaybackPositionsPersistenceSchema = S.Record(S.String, PlaybackPositionEntrySchema);

const playbackPositionsPersistenceJson = PlaybackPositionsPersistenceSchema.pipe(S.toCodecJson, S.fromJsonString);

/**
 * True when a stored clock is far enough from the start and end to resume.
 *
 * **Example** (Too close to the end)
 *
 * ```ts
 * import { isResumablePlaybackPosition } from "./TranscriptPlaybackPosition.model.js"
 * isResumablePlaybackPosition(96, 100) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isResumablePlaybackPosition: {
  (duration: number): (seconds: number) => boolean;
  (seconds: number, duration: number): boolean;
} = dual(2, (seconds: number, duration: number): boolean => {
  if (!Number.isFinite(seconds) || seconds < MIN_RESUME_SECONDS) {
    return false;
  }
  if (finitePositive(duration) && seconds >= duration - END_MARGIN_SECONDS) {
    return false;
  }
  return true;
});

/**
 * Decide whether a clock sample should replace, clear, or leave stored progress.
 *
 * **Example** (Clear near the end)
 *
 * ```ts
 * import { playbackPositionWrite } from "./TranscriptPlaybackPosition.model.js"
 * playbackPositionWrite(98, 100).action // => "clear"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackPositionWrite: {
  (duration: number): (currentTime: number) => PlaybackPositionWrite;
  (currentTime: number, duration: number): PlaybackPositionWrite;
} = dual(2, (currentTime: number, duration: number): PlaybackPositionWrite => {
  if (!Number.isFinite(currentTime) || currentTime < 0) {
    return { action: "keep" };
  }
  if (!finitePositive(duration)) {
    return currentTime >= MIN_RESUME_SECONDS ? { action: "save", seconds: currentTime } : { action: "keep" };
  }
  if (currentTime < MIN_RESUME_SECONDS || currentTime >= duration - END_MARGIN_SECONDS) {
    return { action: "clear" };
  }
  return { action: "save", seconds: currentTime };
});

const recordFromEntries = (entries: ReadonlyArray<readonly [string, PlaybackPositionEntry]>): PlaybackPositions => {
  const next: Record<string, PlaybackPositionEntry> = {};
  for (const [id, entry] of entries) {
    next[id] = entry;
  }
  return next;
};

/**
 * Keep at most `max` positions, dropping the oldest `updatedAt` first.
 *
 * **Example** (Drop the oldest row)
 *
 * ```ts
 * import { prunePlaybackPositions } from "./TranscriptPlaybackPosition.model.js"
 * const next = prunePlaybackPositions({ a: { seconds: 1, updatedAt: 1 }, b: { seconds: 2, updatedAt: 2 } }, 1)
 * Object.keys(next) // => ["b"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const prunePlaybackPositions: {
  (max: number): (positions: PlaybackPositions) => PlaybackPositions;
  (positions: PlaybackPositions, max: number): PlaybackPositions;
} = dual(2, (positions: PlaybackPositions, max: number): PlaybackPositions => {
  const entries = R.toEntries(positions);
  if (entries.length <= max) {
    return positions;
  }
  const ordered = [...entries].sort((left, right) => (left[1]?.updatedAt ?? 0) - (right[1]?.updatedAt ?? 0));
  return recordFromEntries(ordered.slice(ordered.length - max));
});

const isPlaybackPositionRow = (
  value: unknown
): value is { duration?: unknown; seconds?: unknown; updatedAt?: unknown } =>
  value !== null && typeof value === "object" && !A.isArray(value);

const isPositionMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !A.isArray(value);

/**
 * Parse a stored playback-position map, ignoring corrupt or partial rows.
 *
 * **Example** (Ignore bad seconds)
 *
 * ```ts
 * import { parsePlaybackPositions } from "./TranscriptPlaybackPosition.model.js"
 * Object.keys(parsePlaybackPositions('{"x":{"seconds":"nope","updatedAt":1}}')) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parsePlaybackPositions = (raw: string | null): PlaybackPositions => {
  if (raw === null || raw.length === 0) {
    return {};
  }
  const decoded = S.decodeOption(S.fromJsonString(S.Unknown))(raw);
  if (O.isNone(decoded) || !isPositionMap(decoded.value)) {
    return {};
  }
  const next: Record<string, PlaybackPositionEntry> = {};
  for (const id of R.keys(decoded.value)) {
    const value: unknown = Reflect.get(decoded.value, id);
    if (id.length === 0 || value === null || value === undefined || !isPlaybackPositionRow(value)) {
      continue;
    }
    const row = value;
    if (typeof row.seconds !== "number" || !Number.isFinite(row.seconds) || row.seconds < 0) {
      continue;
    }
    const updatedAt = typeof row.updatedAt === "number" && Number.isFinite(row.updatedAt) ? row.updatedAt : 0;
    const duration =
      typeof row.duration === "number" && Number.isFinite(row.duration) && row.duration > 0 ? row.duration : undefined;
    if (duration !== undefined) {
      next[id] = { duration, seconds: row.seconds, updatedAt };
    } else {
      next[id] = { seconds: row.seconds, updatedAt };
    }
  }
  return next;
};

/**
 * Decide whether the player should wait, skip, seek, or treat resume as finished.
 *
 * **Example** (Seek when the clock lags)
 *
 * ```ts
 * import { planResumeSeek } from "./TranscriptPlaybackPosition.model.js"
 * planResumeSeek(30, 0, 120, undefined) // => "seek"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const planResumeSeek: {
  (currentTime: number, duration: number, stuckEpsilon: number | undefined): (startAt: number) => ResumeSeekPlan;
  (startAt: number, currentTime: number, duration: number, stuckEpsilon: number | undefined): ResumeSeekPlan;
} = dual(
  4,
  (
    startAt: number,
    currentTime: number,
    duration: number,
    stuckEpsilon = RESUME_STUCK_EPSILON_SECONDS
  ): ResumeSeekPlan => {
    if (!(duration > 0)) {
      return "wait";
    }
    if (!isResumablePlaybackPosition(startAt, duration)) {
      return "skip";
    }
    if (Math.abs(currentTime - startAt) <= stuckEpsilon) {
      return "done";
    }
    return "seek";
  }
);

/**
 * Read a resume point from a positions map.
 *
 * **Example** (Reject zero)
 *
 * ```ts
 * import { readPlaybackPositionFromMap } from "./TranscriptPlaybackPosition.model.js"
 * readPlaybackPositionFromMap({ id: { seconds: 0, updatedAt: 1 } }, "id") // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readPlaybackPositionFromMap: {
  (downloadId: string): (positions: PlaybackPositions) => number | null;
  (positions: PlaybackPositions, downloadId: string): number | null;
} = dual(2, (positions: PlaybackPositions, downloadId: string): number | null => {
  if (downloadId.length === 0) {
    return null;
  }
  const seconds = positions[downloadId]?.seconds;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
});

/**
 * Merge one row into a positions map and prune overflow.
 *
 * **Example** (Upsert one download)
 *
 * ```ts
 * import { upsertPlaybackPosition } from "./TranscriptPlaybackPosition.model.js"
 * upsertPlaybackPosition({}, "a", 12, 3, 90).a?.seconds // => 12
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const upsertPlaybackPosition: {
  (
    downloadId: string,
    seconds: number,
    now: number,
    duration?: number
  ): (positions: PlaybackPositions) => PlaybackPositions;
  (
    positions: PlaybackPositions,
    downloadId: string,
    seconds: number,
    now: number,
    duration?: number
  ): PlaybackPositions;
} = dual(
  (args) => typeof args[0] === "object",
  (
    positions: PlaybackPositions,
    downloadId: string,
    seconds: number,
    now: number,
    duration?: number
  ): PlaybackPositions => {
    if (downloadId.length === 0 || !Number.isFinite(seconds) || seconds < 0) {
      return positions;
    }
    const entry: PlaybackPositionEntry =
      duration !== undefined && Number.isFinite(duration) && duration > 0
        ? { duration, seconds, updatedAt: now }
        : { seconds, updatedAt: now };
    return prunePlaybackPositions({ ...positions, [downloadId]: entry }, MAX_STORED_PLAYBACK_POSITIONS);
  }
);

/**
 * Remove one download id from a positions map when present.
 *
 * **Example** (Drop a missing id harmlessly)
 *
 * ```ts
 * import { withoutPlaybackPosition } from "./TranscriptPlaybackPosition.model.js"
 * Object.keys(withoutPlaybackPosition({ a: { seconds: 1, updatedAt: 1 } }, "b")) // => ["a"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const withoutPlaybackPosition: {
  (downloadId: string): (positions: PlaybackPositions) => PlaybackPositions;
  (positions: PlaybackPositions, downloadId: string): PlaybackPositions;
} = dual(2, (positions: PlaybackPositions, downloadId: string): PlaybackPositions => {
  if (downloadId.length === 0 || !(downloadId in positions)) {
    return positions;
  }
  const next = { ...positions };
  delete next[downloadId];
  return next;
});

const positionsToMutableMap = (
  positions: PlaybackPositions
): MutableHashMap.MutableHashMap<string, PlaybackPositionEntry> => {
  const map = MutableHashMap.empty<string, PlaybackPositionEntry>();
  for (const [id, entry] of R.toEntries(positions)) {
    MutableHashMap.set(map, id, entry);
  }
  return map;
};

const mutableMapToPositions = (
  map: MutableHashMap.MutableHashMap<string, PlaybackPositionEntry>
): PlaybackPositions => {
  const next: Record<string, PlaybackPositionEntry> = {};
  for (const [id, entry] of map) {
    next[id] = entry;
  }
  return next;
};

/**
 * Apply a clock write decision to an in-memory positions map.
 *
 * **Example** (Clear on skip)
 *
 * ```ts
 * import { applyPlaybackPositionDecision } from "./TranscriptPlaybackPosition.model.js"
 * import { playbackPositionWrite } from "./TranscriptPlaybackPosition.model.js"
 * const write = playbackPositionWrite(1, 100)
 * Object.keys(applyPlaybackPositionDecision({}, "a", write, 1, 100)).length // => 0 when write.action === "keep"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const applyPlaybackPositionDecision: {
  (
    downloadId: string,
    decision: PlaybackPositionWrite,
    now: number,
    duration: number
  ): (positions: PlaybackPositions) => PlaybackPositions;
  (
    positions: PlaybackPositions,
    downloadId: string,
    decision: PlaybackPositionWrite,
    now: number,
    duration: number
  ): PlaybackPositions;
} = dual(5, (positions, downloadId, decision, now, duration) => {
  if (decision.action === "keep") {
    return positions;
  }
  if (decision.action === "clear") {
    return withoutPlaybackPosition(positions, downloadId);
  }
  return upsertPlaybackPosition(positions, downloadId, decision.seconds, now, duration);
});

/**
 * Walk positions through HashMap to prove internal parity under Effect collections.
 *
 * **Example** (Round trip)
 *
 * ```ts
 * import { positionsHashMapParity } from "./TranscriptPlaybackPosition.model.js"
 * // yields { a: { seconds: 1, updatedAt: 1 } } through the internal HashMap walk
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const positionsHashMapParity = (positions: PlaybackPositions): Effect.Effect<PlaybackPositions> =>
  Effect.sync(() => mutableMapToPositions(positionsToMutableMap(positions)));

const readStorageItem = (key: string): string | null => {
  try {
    if (typeof localStorage === "undefined") {
      return null;
    }
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorageItem = (key: string, value: string): void => {
  try {
    if (typeof localStorage === "undefined") {
      return;
    }
    localStorage.setItem(key, value);
  } catch {
    return;
  }
};

/**
 * Load resume points from local storage.
 *
 * **Example** (Empty map)
 *
 * ```ts
 * import { loadPlaybackPositions } from "./TranscriptPlaybackPosition.model.js"
 * loadPlaybackPositions() // => {}
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function loadPlaybackPositions(): PlaybackPositions {
  return parsePlaybackPositions(readStorageItem(PLAYBACK_POSITION_STORAGE_KEY));
}

const savePlaybackPositions = (positions: PlaybackPositions): void => {
  const encoded = S.encodeOption(playbackPositionsPersistenceJson)(positions);
  if (O.isSome(encoded)) {
    writeStorageItem(PLAYBACK_POSITION_STORAGE_KEY, encoded.value);
  }
};

const savePlaybackPositionBody = (downloadId: string, seconds: number, now: number, duration?: number): void => {
  if (downloadId.length === 0 || !Number.isFinite(seconds) || seconds < 0) {
    return;
  }
  const entry: PlaybackPositionEntry =
    duration !== undefined && Number.isFinite(duration) && duration > 0
      ? { duration, seconds, updatedAt: now }
      : { seconds, updatedAt: now };
  savePlaybackPositions(
    prunePlaybackPositions(
      {
        ...loadPlaybackPositions(),
        [downloadId]: entry,
      },
      MAX_STORED_PLAYBACK_POSITIONS
    )
  );
};

/**
 * Persist one resume point after validating the clock sample.
 *
 * **Example** (Writes through storage)
 *
 * ```ts
 * import { savePlaybackPosition } from "./TranscriptPlaybackPosition.model.js"
 * savePlaybackPosition("id", 42, Date.now()) // => void
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const savePlaybackPosition: {
  (seconds: number, now: number, duration?: number): (downloadId: string) => void;
  (downloadId: string, seconds: number, now: number, duration?: number): void;
} = dual(
  (args) => typeof args[0] === "string",
  (downloadId: string, seconds: number, now: number, duration?: number): void => {
    savePlaybackPositionBody(downloadId, seconds, now, duration);
  }
);

/**
 * Read one resume point from the in-memory store.
 *
 * **Example** (Missing id)
 *
 * ```ts
 * import { readPlaybackPosition } from "./TranscriptPlaybackPosition.model.js"
 * readPlaybackPosition("") // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function readPlaybackPosition(downloadId: string): number | null {
  if (downloadId.length === 0) {
    return null;
  }
  const seconds = loadPlaybackPositions()[downloadId]?.seconds;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/**
 * Remove one resume point from storage.
 *
 * **Example** (No-op for empty id)
 *
 * ```ts
 * import { clearPlaybackPosition } from "./TranscriptPlaybackPosition.model.js"
 * clearPlaybackPosition("") // => void
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function clearPlaybackPosition(downloadId: string): void {
  if (downloadId.length === 0) {
    return;
  }
  const positions = loadPlaybackPositions();
  if (!(downloadId in positions)) {
    return;
  }
  const next = { ...positions };
  delete next[downloadId];
  savePlaybackPositions(next);
}

const applyPlaybackPositionWriteBody = (
  downloadId: string,
  currentTime: number,
  duration: number,
  now: number
): void => {
  const decision = playbackPositionWrite(currentTime, duration);
  if (decision.action === "keep") {
    return;
  }
  if (decision.action === "clear") {
    clearPlaybackPosition(downloadId);
    return;
  }
  savePlaybackPositionBody(downloadId, decision.seconds, now, duration);
};

/**
 * Apply `playbackPositionWrite` directly against local storage.
 *
 * **Example** (Apply write policy)
 *
 * ```ts
 * import { applyPlaybackPositionWrite } from "./TranscriptPlaybackPosition.model.js"
 * applyPlaybackPositionWrite("id", 50, 120, Date.now()) // => void
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const applyPlaybackPositionWrite: {
  (currentTime: number, duration: number, now: number): (downloadId: string) => void;
  (downloadId: string, currentTime: number, duration: number, now: number): void;
} = dual(4, (downloadId: string, currentTime: number, duration: number, now: number): void => {
  applyPlaybackPositionWriteBody(downloadId, currentTime, duration, now);
});
