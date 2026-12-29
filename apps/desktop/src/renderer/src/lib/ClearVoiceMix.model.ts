import {
  SPEECH_DENOISE_PIECE as PIECE,
  SPEECH_DENOISE_SAMPLE_RATE as RATE,
  SPEECH_DENOISE_DELAY,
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
/** Pieces that the model still keeps when nothing new comes. */
const KEPT = SPEECH_DENOISE_DELAY / PIECE + 1;
/** The strength that is used while the model may have erased a voice. */
const CAUTIOUS = 12;
/** Without cleaned sound for this long, the cleaning does not work any more. */
const LOST = 3 * RATE;

/** The part of the original sound that stays for a strength in decibels. */
const share = (decibels: number): number => 10 ** (-decibels / 20);

/**
 * Mixes the original and the cleaned sound of one window.
 *
 * **Details**
 *
 * `process` takes the next samples of both channels, fills the two outputs, and returns a piece to send when one is
 * full. `take` gets the cleaned pieces, in any order and at any time. Where one is missing, the original plays, so there
 * is never a gap. `lost` says that none came for three seconds.
 *
 * @category models
 * @since 0.0.0
 */
export interface ClearVoiceMix {
  /** Play the original as long as this is true. */
  readonly compare: (held: boolean) => void;
  /** Somebody went to another place in the video. */
  readonly jump: () => void;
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
  let middle = new Float32Array(PIECE);
  let written = 0;
  let isSilent = true;
  let quiet = 0;
  let jumped = false;
  let held = false;
  let least = share(strength);
  let original = 1;
  let missing = 0;

  const isKnown = (piece: number): boolean => known[piece % PIECES] === piece;
  const keep = (piece: number, doubt: number, samples: Float32Array | null): void => {
    const from = (piece % PIECES) * PIECE;
    if (samples === null) cleaned.fill(0, from, from + PIECE);
    else cleaned.set(samples, from);
    doubts[piece % PIECES] = doubt;
    known[piece % PIECES] = piece;
  };

  /** The part of the original that should be heard at a place. */
  const wanted = (place: number): number => {
    const piece = Math.floor(place / PIECE);
    // The change has to be over before the cleaned sound ends.
    if (held || !isKnown(piece) || !isKnown(Math.floor((place + FADE) / PIECE))) return 1;
    const more = Math.max(least, share(CAUTIOUS));
    return least + (more - least) * (doubts[piece % PIECES] ?? 0);
  };

  /** Close the piece that is full now. */
  const finish = (): ClearVoiceInput | null => {
    const piece = written / PIECE - 1;
    quiet = isSilent ? quiet + 1 : 0;
    isSilent = true;
    if (quiet > QUIET) {
      // Cleaned silence is silence. The last pieces that were sent never come back without a next one.
      for (let back = Math.max(0, piece - KEPT); back <= piece; back++) keep(back, 0, null);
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
    lost: () => missing > LOST,
    process: (left, right, outLeft, outRight) => {
      let full: ClearVoiceInput | null = null;
      for (let index = 0; index < outLeft.length; index++) {
        const l = left?.[index] ?? 0;
        const r = right?.[index] ?? l;
        const mean = (l + r) / 2;
        lefts[written % SIZE] = l;
        rights[written % SIZE] = r;
        middle[written % PIECE] = mean;
        if (mean !== 0) isSilent = false;
        written += 1;
        if (written % PIECE === 0) full = finish() ?? full;

        const place = written - 1 - DELAY;
        if (place < 0) {
          outLeft[index] = 0;
          outRight[index] = 0;
          continue;
        }
        const goal = wanted(place);
        original = goal > original ? Math.min(goal, original + 1 / FADE) : Math.max(goal, original - 1 / FADE);
        missing = isKnown(Math.floor(place / PIECE)) ? 0 : missing + 1;
        const at = place % SIZE;
        const clean = (cleaned[at] ?? 0) * (1 - original);
        outLeft[index] = clean + (lefts[at] ?? 0) * original;
        outRight[index] = clean + (rights[at] ?? 0) * original;
      }
      return full;
    },
    strengthen: (decibels) => {
      least = share(decibels);
    },
    take: ({ at, doubt, samples }) => {
      const piece = at / PIECE;
      // A piece that comes too late would be read as a newer one.
      if (samples.length === PIECE && at > written - SIZE) keep(piece, doubt, samples);
    },
  };
};
