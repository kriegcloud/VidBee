import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as MutableHashMap from "effect/MutableHashMap";
import * as O from "effect/Option";
import * as Str from "effect/String";
import type { TranscriptSegmentView, TranscriptSpeakerView } from "../store/TranscriptLibrary.model.js";

/**
 *
 * **Example** (Describe a spoken interval)
 *
 * ```ts
 * import type { SpeakerRange } from "./transcript-speakers.js"
 * export const range: SpeakerRange = { startMs: 0, endMs: 300 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SpeakerRange {
  endMs: number;
  startMs: number;
}

/**
 *
 * **Example** (Read the time spent speaking)
 *
 * ```ts
 * import type { SpeakerTimelineRow } from "./transcript-speakers.js"
 * export const speakingMs: SpeakerTimelineRow["speakingMs"] = 100
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SpeakerTimelineRow {
  ranges: SpeakerRange[];
  share: number;
  sortIndex: number;
  speakerId: string;
  speakingMs: number;
}

/**
 *
 * **Example** (Read an avatar color)
 *
 * ```ts
 * import type { SpeakerColorClasses } from "./transcript-speakers.js"
 * export const color: SpeakerColorClasses["avatar"] = "bg-muted"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SpeakerColorClasses {
  avatar: string;
  bar: string;
  ring: string;
}

const MERGE_GAP_MS = 400;
const MIN_VISIBLE_RANGE_PERCENT = 0.4;

/**
 *
 * **Example** (Read the eight available colors)
 *
 * ```ts
 * import { SPEAKER_COLOR_PALETTE } from "./transcript-speakers.js"
 * SPEAKER_COLOR_PALETTE.length // => 8
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const SPEAKER_COLOR_PALETTE: SpeakerColorClasses[] = [
  {
    avatar: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    bar: "bg-sky-500",
    ring: "ring-sky-500/50",
  },
  {
    avatar: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    bar: "bg-emerald-500",
    ring: "ring-emerald-500/50",
  },
  {
    avatar: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
    bar: "bg-violet-500",
    ring: "ring-violet-500/50",
  },
  {
    avatar: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
    bar: "bg-amber-500",
    ring: "ring-amber-500/50",
  },
  {
    avatar: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
    bar: "bg-rose-500",
    ring: "ring-rose-500/50",
  },
  {
    avatar: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
    bar: "bg-cyan-500",
    ring: "ring-cyan-500/50",
  },
  {
    avatar: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
    bar: "bg-orange-500",
    ring: "ring-orange-500/50",
  },
  {
    avatar: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
    bar: "bg-indigo-500",
    ring: "ring-indigo-500/50",
  },
];

/**
 *
 * **Example** (Use the muted speaker color)
 *
 * ```ts
 * import { UNKNOWN_SPEAKER_COLOR } from "./transcript-speakers.js"
 * UNKNOWN_SPEAKER_COLOR.avatar // => "bg-muted text-muted-foreground"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const UNKNOWN_SPEAKER_COLOR: SpeakerColorClasses = {
  avatar: "bg-muted text-muted-foreground",
  bar: "bg-zinc-400",
  ring: "ring-zinc-400/50",
};

/**
 * Pick a stable color set for a speaker, or the muted fallback.
 *
 * **Example** (Use a muted unknown-speaker color)
 *
 * ```ts
 * import { speakerColor } from "./transcript-speakers.js"
 * speakerColor(null).bar // => "bg-zinc-400"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const speakerColor = (sortIndex: number | null): SpeakerColorClasses => {
  if (sortIndex == null) {
    return UNKNOWN_SPEAKER_COLOR;
  }
  const count = SPEAKER_COLOR_PALETTE.length;
  const index = ((sortIndex % count) + count) % count;
  return SPEAKER_COLOR_PALETTE[index] ?? UNKNOWN_SPEAKER_COLOR;
};

/**
 * Build a short avatar label from a speaker display name.
 *
 * **Example** (Abbreviate a speaker name)
 *
 * ```ts
 * import { speakerInitials } from "./transcript-speakers.js"
 * speakerInitials("Alice Kim") // => "AK"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const speakerInitials = (name: string): string => {
  const trimmed = Str.trim(name);
  if (trimmed === "") {
    return "?";
  }
  const parts = A.filter(Str.split(/\s+/)(trimmed), (part) => part !== "");
  if (parts.length >= 2) {
    const first = [...(parts[0] ?? "")][0] ?? "";
    const second = [...(parts[1] ?? "")][0] ?? "";
    return Str.toUpperCase(`${first}${second}`);
  }
  return Str.toUpperCase(A.join(A.take(A.fromIterable(trimmed), 2), ""));
};

/**
 * Merge overlapping or nearly adjacent speech ranges.
 *
 * **Example** (Combine adjacent speaker ranges)
 *
 * ```ts
 * import { mergeRanges } from "./transcript-speakers.js"
 * mergeRanges([{ startMs: 0, endMs: 50 }, { startMs: 100, endMs: 150 }]) // => [{ startMs: 0, endMs: 150 }]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeRanges = (ranges: SpeakerRange[]): SpeakerRange[] => {
  if (ranges.length === 0) {
    return [];
  }
  const sorted = A.sort(ranges, (left: SpeakerRange, right: SpeakerRange) => {
    const gap = left.startMs - right.startMs;
    return gap < 0 ? -1 : gap > 0 ? 1 : 0;
  });
  const first = sorted[0];
  if (first === undefined) {
    return [];
  }
  const merged: SpeakerRange[] = [{ endMs: first.endMs, startMs: first.startMs }];
  for (const range of A.drop(sorted, 1)) {
    const last = O.getOrUndefined(A.last(merged));
    if (last === undefined) {
      break;
    }
    if (range.startMs <= last.endMs + MERGE_GAP_MS) {
      last.endMs = Math.max(last.endMs, range.endMs);
    } else {
      merged[merged.length] = { endMs: range.endMs, startMs: range.startMs };
    }
  }
  return merged;
};

/**
 * Prefer the player duration, then fall back to the last caption end.
 *
 * **Example** (Fall back to the last caption)
 *
 * ```ts
 * import { resolveMediaDurationMs } from "./transcript-speakers.js"
 * resolveMediaDurationMs(0, [{ endMs: 350 }]) // => 350
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveMediaDurationMs: {
  (segments: Pick<TranscriptSegmentView, "endMs">[]): (playerDurationMs: number) => number;
  (playerDurationMs: number, segments: Pick<TranscriptSegmentView, "endMs">[]): number;
} = dual(2, (playerDurationMs: number, segments: Pick<TranscriptSegmentView, "endMs">[]): number => {
  if (Number.isFinite(playerDurationMs) && playerDurationMs > 0) {
    return playerDurationMs;
  }
  let maxEnd = 0;
  for (const segment of segments) {
    if (segment.endMs > maxEnd) {
      maxEnd = segment.endMs;
    }
  }
  return maxEnd;
});

/**
 * Build per-speaker talking-time stats and timeline ranges.
 *
 * **Example** (Read an empty conversation timeline)
 *
 * ```ts
 * import { buildSpeakerTimelines } from "./transcript-speakers.js"
 * buildSpeakerTimelines([], []) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildSpeakerTimelines: {
  (
    segments: Pick<TranscriptSegmentView, "endMs" | "speakerId" | "startMs">[]
  ): (speakers: Pick<TranscriptSpeakerView, "id" | "sortIndex">[]) => SpeakerTimelineRow[];
  (
    speakers: Pick<TranscriptSpeakerView, "id" | "sortIndex">[],
    segments: Pick<TranscriptSegmentView, "endMs" | "speakerId" | "startMs">[]
  ): SpeakerTimelineRow[];
} = dual(
  2,
  (
    speakers: Pick<TranscriptSpeakerView, "id" | "sortIndex">[],
    segments: Pick<TranscriptSegmentView, "endMs" | "speakerId" | "startMs">[]
  ): SpeakerTimelineRow[] => {
    const rangesById = MutableHashMap.empty<string, SpeakerRange[]>();
    for (const speaker of speakers) {
      MutableHashMap.set(rangesById, speaker.id, []);
    }

    let totalMs = 0;
    for (const segment of segments) {
      if (segment.speakerId === null || segment.speakerId === "") {
        continue;
      }
      const ranges = O.getOrUndefined(MutableHashMap.get(rangesById, segment.speakerId));
      if (ranges === undefined) {
        continue;
      }
      const startMs = Math.max(0, segment.startMs);
      const endMs = Math.max(startMs, segment.endMs);
      const duration = endMs - startMs;
      if (duration <= 0) {
        continue;
      }
      ranges[ranges.length] = { endMs, startMs };
      totalMs += duration;
    }

    return A.flatMap(speakers, (speaker) => {
      const rawRanges = O.getOrElse(MutableHashMap.get(rangesById, speaker.id), () => []);
      const speakingMs = A.reduce(rawRanges, 0, (sum, range) => sum + (range.endMs - range.startMs));
      if (speakingMs <= 0) {
        return [];
      }
      return [
        {
          ranges: mergeRanges(rawRanges),
          share: totalMs > 0 ? speakingMs / totalMs : 0,
          sortIndex: speaker.sortIndex,
          speakerId: speaker.id,
          speakingMs,
        },
      ];
    });
  }
);

/**
 * Convert a talking-time share to a whole-number percent.
 *
 * **Example** (Report one quarter of the time)
 *
 * ```ts
 * import { speakingSharePercent } from "./transcript-speakers.js"
 * speakingSharePercent(0.25) // => 25
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const speakingSharePercent = (share: number): number => {
  if (share <= 0) {
    return 0;
  }
  return Math.max(1, Math.round(share * 100));
};

/**
 * Position a speech burst on a 0-100 timeline track.
 *
 * **Example** (Place a speech burst halfway across the timeline)
 *
 * ```ts
 * import { rangePosition } from "./transcript-speakers.js"
 * rangePosition({ startMs: 500, endMs: 700 }, 1000) // => { left: "50%", width: "20%" }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const rangePosition: {
  (durationMs: number): (range: SpeakerRange) => { left: string; width: string };
  (range: SpeakerRange, durationMs: number): { left: string; width: string };
} = dual(2, (range: SpeakerRange, durationMs: number): { left: string; width: string } => {
  if (durationMs <= 0) {
    return { left: "0%", width: "0%" };
  }
  const left = Math.max(0, (range.startMs / durationMs) * 100);
  const width = Math.max(MIN_VISIBLE_RANGE_PERCENT, ((range.endMs - range.startMs) / durationMs) * 100);
  return {
    left: `${left}%`,
    width: `${Math.min(100 - left, width)}%`,
  };
});

/**
 * Clamp the playhead to the visible timeline.
 *
 * **Example** (Place a half-complete playhead)
 *
 * ```ts
 * import { playheadPercent } from "./transcript-speakers.js"
 * playheadPercent(500, 1000) // => 50
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playheadPercent: {
  (durationMs: number): (currentMs: number) => number;
  (currentMs: number, durationMs: number): number;
} = dual(2, (currentMs: number, durationMs: number): number => {
  if (durationMs <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (currentMs / durationMs) * 100));
});
