import {
  SPEECH_DENOISE_PIECE as PIECE,
  SPEECH_DENOISE_SAMPLE_RATE as RATE,
} from "@vidbee/transcription/SpeechDenoise.model";
import type { ClearVoiceInput, ClearVoiceOutput } from "../../../shared/ClearVoice.model.js";

/** Samples that the sound comes later than the picture, always the same 95 ms. Cleaned sound arrives before that. */
const DELAY = 4560;
/** The pieces that are remembered, which is 0.64 s. */
const PIECES = 64;
const SIZE = PIECES * PIECE;
/** Samples for a full change between the original and the cleaned sound. Less than 5 ms would click. */
const FADE = 240;
/** Pieces of silence after which nothing is sent any more. The process then has nothing to do. */
const QUIET = 100;
/** The strength that is used while the model may have erased a voice. */
const CAUTIOUS = 12;
/** The model hears the middle of both sides. With less than this part of the power there, 15 dB down, it hears nothing. */
const MIDDLE = 10 ** (-15 / 10);
/** On a busy computer a cleaned piece can come too late. The original is back at its full level after this long. */
const RETURN = RATE / 2;
/** After this much sound without a cleaned one the cleaning does not work any more. */
const LOST = 3 * RATE;
/** Sound that was cleaned in time makes up for a fifth of its length without. */
const MAKES_UP = 1 / 5;

/** The part of the original sound that stays for a strength in decibels. */
const share = (decibels: number): number => 10 ** (-decibels / 20);

/**
 * Mixes the original and the cleaned sound of one window.
 *
 * **Details**
 *
 * `process` takes the next samples of both channels, fills the two outputs, and returns a piece to send when one is
 * full. `take` gets the cleaned pieces, in any order and at any time. Where one is missing, the original plays, so there
 * is never a gap. It begins as loud as the cleaned sound was, so a short hole in a pause does not let the noise through,
 * and is at its full level after half a second. `lost` says that none came for three seconds, or too often too late.
 *
 * @category models
 * @since 0.0.0
 */
export interface ClearVoiceMix {
  /** Play the original as long as this is true. */
  readonly compare: (held: boolean) => void;
  /** Somebody went to another place in the video. */
  readonly jump: () => void;
  /** Samples that were played without cleaned sound, all of them and the most in a row. */
  readonly late: () => { readonly all: number; readonly most: number };
  readonly lost: () => boolean;
  readonly process: (
    left: Float32Array | undefined,
    right: Float32Array | undefined,
    outLeft: Float32Array,
    outRight: Float32Array
  ) => ClearVoiceInput | null;
  /** Lower everything but the voice by this many decibels. */
  readonly strengthen: (decibels: number) => void;
  readonly take: (output: ClearVoiceOutput) => void;
}

/**
 * Make the mixer for one window. It runs in the sound thread and imports nothing at run time but numbers.
 *
 * **Example** (Mix silence)
 *
 * ```ts
 * import { makeClearVoiceMix } from "./ClearVoiceMix.model.js"
 * const silence = new Float32Array(128)
 * makeClearVoiceMix(30).process(silence, silence, silence, silence) // => null
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeClearVoiceMix = (strength: number): ClearVoiceMix => {
  // Rings. The place of a sample modulo their size says where it is.
  const lefts = new Float32Array(SIZE);
  const rights = new Float32Array(SIZE);
  const cleaned = new Float32Array(SIZE);
  /** The number of the piece whose cleaned sound is in the ring, and the doubt that came with it. */
  const known = new Float64Array(PIECES).fill(-1);
  const doubts = new Float64Array(PIECES);
  /** 1 for the pieces that the model cannot hear, for example because one side is upside down. */
  const unheard = new Float64Array(PIECES);
  let inMiddle = 0;
  let onSides = 0;
  let middle = new Float32Array(PIECE);
  let written = 0;
  let isSilent = true;
  let quiet = 0;
  let jumped = false;
  let held = false;
  let least = share(strength);
  let original = 1;
  let clean = 0;
  let missing = 0;
  let holes = 0;
  let all = 0;
  let most = 0;
  /** How much of the sound was left after the cleaning, a moment ago. */
  let kept = 1;

  const isKnown = (piece: number): boolean => known[piece % PIECES] === piece;
  const keep = (piece: number, doubt: number, samples: Float32Array | null): void => {
    const from = (piece % PIECES) * PIECE;
    if (samples === null) cleaned.fill(0, from, from + PIECE);
    else cleaned.set(samples, from);
    doubts[piece % PIECES] = doubt;
    known[piece % PIECES] = piece;
  };

  /** The part of the original that should be heard with the cleaned sound of a piece. */
  const partOf = (piece: number): number => {
    const more = Math.max(least, share(CAUTIOUS));
    return least + (more - least) * Math.max(doubts[piece % PIECES] ?? 0, unheard[piece % PIECES] ?? 0);
  };
  /** Compare a cleaned piece with both sides of the original, which is still in the ring. */
  const compareLevels = (piece: number): void => {
    let before = 0;
    let after = 0;
    for (let at = (piece % PIECES) * PIECE; at < ((piece % PIECES) + 1) * PIECE; at++) {
      before += ((lefts[at] ?? 0) ** 2 + (rights[at] ?? 0) ** 2) / 2;
      after += (cleaned[at] ?? 0) ** 2;
    }
    if (before > 0) kept += (Math.min(1, Math.max(partOf(piece), Math.sqrt(after / before))) - kept) / 4;
  };
  const step = (now: number, goal: number): number =>
    goal > now ? Math.min(goal, now + 1 / FADE) : Math.max(goal, now - 1 / FADE);

  /** Close the piece that is full now. */
  const finish = (): ClearVoiceInput | null => {
    const piece = written / PIECE - 1;
    unheard[piece % PIECES] = inMiddle < onSides * MIDDLE ? 1 : 0;
    inMiddle = 0;
    onSides = 0;
    quiet = isSilent ? quiet + 1 : 0;
    isSilent = true;
    if (quiet > QUIET) {
      // Cleaned silence is silence.
      keep(piece, 0, null);
      return null;
    }
    const full = { at: piece * PIECE, jumped, samples: middle };
    middle = new Float32Array(PIECE);
    jumped = false;
    return full;
  };

  return {
    compare: (now) => {
      held = now;
    },
    jump: () => {
      jumped = true;
    },
    late: () => ({ all, most }),
    lost: () => holes > LOST,
    process: (left, right, outLeft, outRight) => {
      let full: ClearVoiceInput | null = null;
      for (let index = 0; index < outLeft.length; index++) {
        const l = left?.[index] ?? 0;
        const r = right?.[index] ?? l;
        const mean = (l + r) / 2;
        lefts[written % SIZE] = l;
        rights[written % SIZE] = r;
        middle[written % PIECE] = mean;
        inMiddle += mean * mean;
        onSides += (l * l + r * r) / 2;
        if (mean !== 0) isSilent = false;
        written += 1;
        if (written % PIECE === 0) full = finish() ?? full;

        const place = written - 1 - DELAY;
        if (place < 0) {
          outLeft[index] = 0;
          outRight[index] = 0;
          continue;
        }
        const piece = Math.floor(place / PIECE);
        // The change has to be over before the cleaned sound ends.
        const isThere = isKnown(piece) && isKnown(Math.floor((place + FADE) / PIECE));
        missing = isThere ? 0 : missing + 1;
        holes = isThere ? Math.max(0, holes - MAKES_UP) : holes + 1;
        all += isThere ? 0 : 1;
        most = Math.max(most, missing);
        const alone = kept + (1 - kept) * Math.min(1, missing / RETURN) ** 2;
        const goal = held ? 1 : isThere ? partOf(piece) : alone;
        original = step(original, goal);
        clean = step(clean, isThere ? 1 - goal : 0);
        const at = place % SIZE;
        const voice = (cleaned[at] ?? 0) * clean;
        outLeft[index] = voice + (lefts[at] ?? 0) * original;
        outRight[index] = voice + (rights[at] ?? 0) * original;
      }
      return full;
    },
    strengthen: (decibels) => {
      least = share(decibels);
    },
    take: ({ at, doubt, samples }) => {
      // Its place in the ring belongs to a newer piece by now.
      if (at <= written - SIZE) return;
      keep(at / PIECE, doubt, samples);
      compareLevels(at / PIECE);
    },
  };
};
