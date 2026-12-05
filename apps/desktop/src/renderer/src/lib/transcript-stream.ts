import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import type { TranscriptSegmentView, TranscriptSpeakerView } from "../store/TranscriptLibrary.model.js";

/** Read the renderer tick interval.
 *
 * **Example** (Read the renderer tick interval)
 *
 * ```ts
 * import { STREAM_TICK_MS } from "./transcript-stream.js"
 * STREAM_TICK_MS // => 32
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const STREAM_TICK_MS = 32;
/** Read the base rate per tick.
 *
 * **Example** (Read the base rate per tick)
 *
 * ```ts
 * import { STREAM_CHARS_PER_TICK } from "./transcript-stream.js"
 * STREAM_CHARS_PER_TICK // => 3
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const STREAM_CHARS_PER_TICK = 3;
const CATCH_UP_CHARS = 120;

/** Track one partial cue.
 *
 * **Example** (Track one partial cue)
 *
 * ```ts
 * import type { PartialTranscriptRow } from "./transcript-stream.js"
 * export const cue: PartialTranscriptRow = { speakerKey: null, startMs: 0, endMs: 20, text: "hi", confidence: null }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface PartialTranscriptRow {
  confidence: number | null;
  endMs: number;
  speakerKey: string | null;
  startMs: number;
  text: string;
  words?: Array<{ text: string; startMs: number; endMs: number }> | undefined;
}

/**
 * Count Unicode code points so CJK transcripts stream one character at a time.
 * **Example** (Count a supplementary character once)
 *
 * ```ts
 * import { transcriptCharCount } from "./transcript-stream.js"
 * transcriptCharCount("🙂") // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptCharCount = (text: string): number => [...text].length;

/**
 * Slice transcript text by Unicode code points.
 * **Example** (Reveal the first character)
 *
 * ```ts
 * import { revealTranscriptText } from "./transcript-stream.js"
 * revealTranscriptText("你好", 1) // => "你"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const revealTranscriptText: {
  (text: string, revealedChars: number): string;
  (revealedChars: number): (text: string) => string;
} = dual(2, (text: string, revealedChars: number) => {
  if (revealedChars <= 0) {
    return "";
  }
  const chars = [...text];
  if (revealedChars >= chars.length) {
    return text;
  }
  return A.join(chars.slice(0, revealedChars), "");
});

/**
 * Advance the typewriter without falling too far behind a long chunk.
 * **Example** (Advance by the base tick rate)
 *
 * ```ts
 * import { nextRevealedLength } from "./transcript-stream.js"
 * nextRevealedLength(0, 8) // => 3
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const nextRevealedLength: {
  (current: number, target: number): number;
  (target: number): (current: number) => number;
} = dual(2, (current: number, target: number) => {
  if (target <= current) {
    return target;
  }
  const remaining = target - current;
  if (remaining > CATCH_UP_CHARS) {
    return current + Math.ceil(remaining / 4);
  }
  return current + Math.min(STREAM_CHARS_PER_TICK, remaining);
});

/**
 * Truncate a segment so only the already-revealed prefix is visible.
 * **Example** (Reveal a segment at the current tick)
 *
 * ```ts
 * import { revealSegment } from "./transcript-stream.js"
 * export const reveal = revealSegment
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const revealSegment: {
  (segment: TranscriptSegmentView, revealedChars: number): TranscriptSegmentView;
  (revealedChars: number): (segment: TranscriptSegmentView) => TranscriptSegmentView;
} = dual(2, (segment: TranscriptSegmentView, revealedChars: number) => {
  const text = revealTranscriptText(segment.text, revealedChars);
  if (text === segment.text) {
    return segment;
  }
  return {
    ...segment,
    text,
    words: undefined,
  };
});

/**
 * Map a worker/host partial payload into caption rows.
 * **Example** (Convert an empty partial payload)
 *
 * ```ts
 * import { toPartialSegmentViews } from "./transcript-stream.js"
 * toPartialSegmentViews([]) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toPartialSegmentViews = (rows: PartialTranscriptRow[]): TranscriptSegmentView[] =>
  A.map(rows, (segment, index) => ({
    id: `partial-${segment.startMs}-${segment.endMs}`,
    speakerId: segment.speakerKey,
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.text,
    words: segment.words,
    confidence: segment.confidence,
    sortIndex: index,
  }));

/**
 * Build a speaker label from an anonymous pipeline key such as `speaker-2`.
 * **Example** (Keep the worker speaker number)
 *
 * ```ts
 * import { speakerLabelFromKey } from "./transcript-stream.js"
 * speakerLabelFromKey("speaker-9", 0) // => "Speaker 9"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const speakerLabelFromKey: {
  (key: string, index: number): string;
  (index: number): (key: string) => string;
} = dual(2, (key: string, index: number) => {
  const match = /^speaker-(\d+)$/i.exec(key);
  if (match?.[1] !== undefined) {
    return `Speaker ${match[1]}`;
  }
  return `Speaker ${index + 1}`;
});

/**
 * Synthesize speaker rows from streaming partials before the final record lands.
 * **Example** (Do not synthesize an anonymous speaker)
 *
 * ```ts
 * import { speakersFromSegments } from "./transcript-stream.js"
 * speakersFromSegments([{ speakerId: null }]) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const speakersFromSegments = (segments: Pick<TranscriptSegmentView, "speakerId">[]): TranscriptSpeakerView[] => {
  const keys: string[] = [];
  let seen = HashSet.empty<string>();
  for (const segment of segments) {
    if (segment.speakerId === null || segment.speakerId === "" || HashSet.has(seen, segment.speakerId)) {
      continue;
    }
    seen = HashSet.add(seen, segment.speakerId);
    keys.push(segment.speakerId);
  }
  return A.map(keys, (key, index) => ({
    id: key,
    speakerKey: key,
    displayName: speakerLabelFromKey(key, index),
    sortIndex: index,
  }));
};
