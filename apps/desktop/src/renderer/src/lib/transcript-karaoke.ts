import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as O from "effect/Option";
import * as Str from "effect/String";
/** Timedword.
 *
 * **Example** (Transcript karaoke)
 * ```ts
 * import type { TimedWord } from "./transcript-karaoke.js"
 * export type Value = TimedWord
 * ```
 * @category type-level
 * @since 0.0.0
 */
export interface TimedWord {
  endMs: number;
  startMs: number;
  text: string;
}

const TRANSCRIPT_TOKEN_PATTERN =
  /(\s+)|([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}][^\s\p{L}\p{N}\p{M}]*)|([\p{L}\p{N}\p{M}]+(?:['’-][\p{L}\p{N}\p{M}]+)*[^\s\p{L}\p{N}\p{M}]*)|(\S+)/gu;
const CJK_LIKE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u;
const PUNCT_ONLY = /^[^\s\p{L}\p{N}\p{M}]+$/u;
const SENTENCE_END = /[。！？!?…]["'"」』]*$/u;
/** Keep real ASR words; longer blobs are captions that wrap inside one karaoke button. */
const COARSE_WORD_CHARS = 8;

interface TranscriptToken {
  start: number;
  text: string;
  weight: number;
}

/**
 * Return the last non-whitespace character in a token, if any.
 */
const lastSpokenChar = (text: string): string => O.getOrElse(Str.at(Str.trimEnd(text), -1), () => "");

/**
 * Return the first non-whitespace character in a token, if any.
 */
const firstSpokenChar = (text: string): string => O.getOrElse(Str.at(Str.trimStart(text), 0), () => "");

/**
 * Latin words need a visible gap; CJK characters and attached punctuation do not.
 */
const needsGapBefore = (previous: string, current: string): boolean => {
  if (current.length === 0 || /^\s/.test(current) || /\s$/.test(previous)) {
    return false;
  }
  if (PUNCT_ONLY.test(Str.trim(current))) {
    return false;
  }
  const prevChar = lastSpokenChar(previous);
  const nextChar = firstSpokenChar(current);
  if (prevChar.length === 0 || nextChar.length === 0) {
    return false;
  }
  return !(CJK_LIKE.test(prevChar) && CJK_LIKE.test(nextChar));
};

/** True when this token closes a caption sentence and the next line should break.
 *
 * **Example** (Transcript karaoke)
 * ```ts
 * import { endsCaptionSentence } from "./transcript-karaoke.js"
 * export const value = endsCaptionSentence
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const endsCaptionSentence = (text: string): boolean => SENTENCE_END.test(Str.trimEnd(text));

/**
 * Keep a leading space on Latin words so adjacent karaoke buttons stay readable.
 */
const withTranscriptWordGaps = (words: TimedWord[]): TimedWord[] =>
  A.map(words, (word, index) => {
    if (index === 0) {
      return word;
    }
    const previous = words[index - 1]?.text ?? "";
    if (!needsGapBefore(previous, word.text)) {
      return word;
    }
    return { ...word, text: ` ${word.text}` };
  });

/**
 * Split transcript text into timed tokens when ASR words are missing.
 */
const tokenizeTranscript = (text: string): TranscriptToken[] => {
  TRANSCRIPT_TOKEN_PATTERN.lastIndex = 0;
  const tokens: TranscriptToken[] = [];
  let match = TRANSCRIPT_TOKEN_PATTERN.exec(text);
  while (match !== null) {
    const value = match[0];
    const whitespace = match[1] !== undefined;
    tokens.push({
      start: match.index,
      text: !whitespace && tokens.at(-1)?.weight === 0 ? ` ${value}` : value,
      weight: whitespace ? 0 : [...value].length,
    });
    match = TRANSCRIPT_TOKEN_PATTERN.exec(text);
  }
  return tokens;
};

/**
 * Re-tokenize a stored "word" that is actually a whole clause or caption line.
 *
 * Speaker merge and SenseVoice often persist one timestamp per 15s chunk. Karaoke
 * then wraps that blob in a `<button>`, and the UA `text-align: center` makes the
 * last line look centered.
 */
const expandCoarseWords = (words: TimedWord[]): TimedWord[] => {
  const expanded: TimedWord[] = [];
  for (const word of words) {
    const spoken = A.filter(tokenizeTranscript(word.text), (token) => token.weight > 0);
    const charCount = [...word.text].length;
    const coarse = spoken.length > 1 && (/\s/.test(word.text) || charCount >= COARSE_WORD_CHARS);
    if (!coarse) {
      expanded.push(word);
      continue;
    }
    const duration = Math.max(1, word.endMs - word.startMs);
    const totalWeight = A.reduce(spoken, 0, (sum, token) => sum + token.weight);
    let seen = 0;
    for (const token of spoken) {
      const startMs = word.startMs + (seen / totalWeight) * duration;
      seen += token.weight;
      const endMs = word.startMs + (seen / totalWeight) * duration;
      expanded.push({
        endMs: Math.max(startMs + 1, endMs),
        startMs,
        text: token.text,
      });
    }
  }
  return expanded;
};

/** Use ASR word timings, or interpolate tokens across the segment.
 *
 * **Example** (Transcript karaoke)
 * ```ts
 * import { wordsForSegment } from "./transcript-karaoke.js"
 * export const value = wordsForSegment
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const wordsForSegment = (segment: {
  endMs: number;
  startMs: number;
  text: string;
  words?: TimedWord[] | undefined;
}): TimedWord[] => {
  if (segment.words != null && segment.words.length > 0) {
    return withTranscriptWordGaps(expandCoarseWords(segment.words));
  }
  const tokens = tokenizeTranscript(segment.text);
  const spoken = A.filter(tokens, (token) => token.weight > 0);
  const totalWeight = A.reduce(spoken, 0, (sum, token) => sum + token.weight);
  if (totalWeight === 0) {
    return [];
  }
  const duration = Math.max(1, segment.endMs - segment.startMs);
  let seen = 0;
  const interpolated = A.map(spoken, (token) => {
    const startMs = segment.startMs + (seen / totalWeight) * duration;
    seen += token.weight;
    const endMs = segment.startMs + (seen / totalWeight) * duration;
    return {
      endMs: Math.max(startMs + 1, endMs),
      startMs,
      text: token.text,
    };
  });
  return withTranscriptWordGaps(interpolated);
};

/** Player seconds for a karaoke word, nudged inside the token.
 *
 * Seeking to `startMs / 1000` can round back onto the previous word because
 * karaoke ranges are half-open (`endMs` of N is `startMs` of N+1).
 *
 * **Example** (Transcript karaoke)
 * ```ts
 * import { seekSecondsForWord } from "./transcript-karaoke.js"
 * export const value = seekSecondsForWord
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const seekSecondsForWord = (word: TimedWord): number => {
  const innerMs = word.endMs > word.startMs + 1 ? word.startMs + 1 : word.startMs;
  return innerMs / 1000;
};

/** Pick the most recently started word at the playhead.
 *
 * Rounding avoids `ms / 1000 * 1000` landing just before a token start, which
 * would highlight the previous word after a click. Later overlapping starts win.
 *
 * **Example** (Transcript karaoke)
 * ```ts
 * import { activeWordIndex } from "./transcript-karaoke.js"
 * export const value = activeWordIndex
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const activeWordIndex: {
  (currentMs: number): (words: TimedWord[]) => number | null;
  (words: TimedWord[], currentMs: number): number | null;
} = dual(2, (words: TimedWord[], currentMs: number): number | null => {
  const t = Math.round(currentMs);
  let last = -1;
  for (const [index, word] of words.entries()) {
    if (word.startMs <= t) {
      last = index;
    }
  }
  return last >= 0 ? last : null;
});
