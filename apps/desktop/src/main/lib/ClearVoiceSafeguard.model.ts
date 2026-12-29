import { SPEECH_DENOISE_SAMPLE_RATE } from "@vidbee/transcription/SpeechDenoise.model";
import * as A from "effect/Array";

/** A filter of the second order. */
interface Filter {
  readonly a1: number;
  readonly a2: number;
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
}

const angles = (frequency: number, quality: number) => {
  const angle = (2 * Math.PI * frequency) / SPEECH_DENOISE_SAMPLE_RATE;
  return { cos: Math.cos(angle), slope: Math.sin(angle) / (2 * quality) };
};

/** The formulas of the Audio EQ Cookbook, https://www.w3.org/TR/audio-eq-cookbook/. */
const highShelf = (frequency: number, gain: number, quality: number): Filter => {
  const { cos, slope } = angles(frequency, quality);
  const amount = 10 ** (gain / 40);
  const root = 2 * Math.sqrt(amount) * slope;
  const a0 = amount + 1 - (amount - 1) * cos + root;
  return {
    a1: (2 * (amount - 1 - (amount + 1) * cos)) / a0,
    a2: (amount + 1 - (amount - 1) * cos - root) / a0,
    b0: (amount * (amount + 1 + (amount - 1) * cos + root)) / a0,
    b1: (-2 * amount * (amount - 1 + (amount + 1) * cos)) / a0,
    b2: (amount * (amount + 1 + (amount - 1) * cos - root)) / a0,
  };
};

const highPass = (frequency: number, quality: number): Filter => {
  const { cos, slope } = angles(frequency, quality);
  const a0 = 1 + slope;
  return {
    a1: (-2 * cos) / a0,
    a2: (1 - slope) / a0,
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
  };
};

/** The ear hears a little more above 1.5 kHz, and no rumble. The same weighting measures the loudness of a film. */
const hearing = [highShelf(1500, 4, 0.7), highPass(38, 0.5)];

/** Measures the loudness of one sound, piece by piece. */
const makeEar = (): ((samples: Float32Array) => number) => {
  const memory = A.map(hearing, () => ({ x1: 0, x2: 0, y1: 0, y2: 0 }));
  return (samples) => {
    let sum = 0;
    for (const sample of samples) {
      let value = sample;
      for (let index = 0; index < hearing.length; index++) {
        const filter = hearing[index];
        const past = memory[index];
        if (filter === undefined || past === undefined) continue;
        const next =
          filter.b0 * value + filter.b1 * past.x1 + filter.b2 * past.x2 - filter.a1 * past.y1 - filter.a2 * past.y2;
        past.x2 = past.x1;
        past.x1 = value;
        past.y2 = past.y1;
        past.y1 = next;
        value = next;
      }
      sum += value * value;
    }
    return sum / Math.max(1, samples.length);
  };
};

/** The rule compares this many pieces, which is 2 s. */
const remembered = 200;
/** It says nothing before it heard this many, which is half a second. */
const enough = 50;
/** Below a loss of 15 dB the model may have erased a voice. Above one of 12 dB it has not. */
const lost = 10 ** (-15 / 10);
const kept = 10 ** (-12 / 10);
/** The doubt comes and goes within 0.3 s. */
const step = 1 / 30;

/**
 * Judges whether the model erased a voice.
 *
 * **Details**
 *
 * `hear` takes the same moment before and after the cleaning, piece by piece, and answers the doubt from 0 to 1.
 * `forget` drops what was heard, because after a jump it belongs to another place.
 *
 * @category models
 * @since 0.0.0
 */
export interface ClearVoiceSafeguard {
  readonly forget: () => void;
  readonly hear: (original: Float32Array, cleaned: Float32Array) => number;
}

/**
 * Compare the loudness of the last two seconds before and after the cleaning.
 *
 * **Example** (Judge silence)
 *
 * ```ts
 * import { makeClearVoiceSafeguard } from "./ClearVoiceSafeguard.model.js"
 * const silence = new Float32Array(480)
 * makeClearVoiceSafeguard().hear(silence, silence) // => 0
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeClearVoiceSafeguard = (): ClearVoiceSafeguard => {
  const hearOriginal = makeEar();
  const hearCleaned = makeEar();
  const before = new Float64Array(remembered);
  const after = new Float64Array(remembered);
  let heard = 0;
  let doubting = false;
  let doubt = 0;
  const sum = (values: Float64Array): number => {
    let total = 0;
    for (const value of values) total += value;
    return total;
  };
  return {
    forget: () => {
      before.fill(0);
      after.fill(0);
      heard = 0;
    },
    hear: (original, cleaned) => {
      before[heard % remembered] = hearOriginal(original);
      after[heard % remembered] = hearCleaned(cleaned);
      heard += 1;
      if (heard >= enough) {
        const was = sum(before);
        const is = sum(after);
        if (is < was * lost) doubting = true;
        else if (is > was * kept || was === 0) doubting = false;
      }
      doubt = doubting ? Math.min(1, doubt + step) : Math.max(0, doubt - step);
      return doubt;
    },
  };
};
