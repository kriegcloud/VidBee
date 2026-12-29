import {
  SPEECH_DENOISE_DELAY,
  SPEECH_DENOISE_PIECE,
  SPEECH_DENOISE_SAMPLE_RATE,
} from "@vidbee/transcription/SpeechDenoise.model";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { makeClearVoiceMix } from "../src/renderer/src/lib/ClearVoiceMix.model.js";
import type { ClearVoiceCleaner } from "../src/main/lib/ClearVoiceCleaner.service.js";
import type { ClearVoiceMix } from "../src/renderer/src/lib/ClearVoiceMix.model.js";
import type { ClearVoiceOutput } from "../src/shared/ClearVoice.model.js";

/** The sound thread works on this many samples at a time. */
export const QUANTUM = 128;
/** Samples that the sound comes later than the picture. */
export const DELAY = 4560;

/** Samples for a number of seconds, in whole pieces. */
export const seconds = (count: number): number =>
  Math.round((count * SPEECH_DENOISE_SAMPLE_RATE) / SPEECH_DENOISE_PIECE) * SPEECH_DENOISE_PIECE;

/** A quiet tone of 440 Hz. */
export const tone = (length: number): Float32Array =>
  Float32Array.from(
    { length },
    (_, index) => 0.25 * Math.sin((2 * Math.PI * 440 * index) / SPEECH_DENOISE_SAMPLE_RATE)
  );

/** Quiet noise that is the same in every run. */
export const noise = (length: number): Float32Array => {
  let seed = 1;
  return Float32Array.from({ length }, () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return 0.1 * (seed / 1_073_741_823.5 - 1);
  });
};

const power = (samples: Float32Array): number => samples.reduce((sum, sample) => sum + sample * sample, 0);

/** How loud a part of a sound was heard, in decibels against the sound itself. The part goes from second to second. */
export const levelOf = (part: {
  readonly from: number;
  readonly heard: Float32Array;
  readonly sound: Float32Array;
  readonly to: number;
}): number => {
  const from = seconds(part.from);
  const to = seconds(part.to);
  return 10 * Math.log10(power(part.heard.slice(from + DELAY, to + DELAY)) / power(part.sound.slice(from, to)));
};

/** A model that takes and gives sound at the same moments as the real one, and changes it with `alter`. */
export const makeFakeModel = (alter: (sample: number) => number) => {
  let kept: Array<number> = [];
  let isFirst = true;
  const forget = (): void => {
    kept = Array.from({ length: SPEECH_DENOISE_DELAY }, () => 0);
    isFirst = true;
  };
  forget();
  return {
    reset: Effect.sync(forget),
    run: (samples: Float32Array) =>
      Effect.sync(() => {
        kept.push(...samples);
        if (isFirst) {
          isFirst = false;
          return new Float32Array();
        }
        return Float32Array.from(kept.splice(0, SPEECH_DENOISE_PIECE), alter);
      }),
  };
};

export interface PlayedSound {
  readonly left: Float32Array;
  readonly mix: ClearVoiceMix;
  readonly right: Float32Array;
  /** The places of the pieces that were sent. */
  readonly sent: ReadonlyArray<number>;
}

/** Play a sound through the mixer and the cleaner. `late` says after how many quanta an answer arrives, or never. */
export const playThrough = Effect.fnUntraced(function* (input: {
  readonly before?: (block: number, mix: ClearVoiceMix) => void;
  readonly cleaner: ClearVoiceCleaner["Service"];
  readonly late?: (block: number) => number;
  readonly left: Float32Array;
  readonly right?: Float32Array;
  readonly strength?: number;
}) {
  const { before, cleaner, late = () => 1, left, right = left, strength = 30 } = input;
  const mix = makeClearVoiceMix(strength);
  const outLeft = new Float32Array(left.length);
  const outRight = new Float32Array(left.length);
  const sent: Array<number> = [];
  let coming: ReadonlyArray<{ readonly block: number; readonly output: ClearVoiceOutput }> = [];
  for (let block = 0; (block + 1) * QUANTUM <= left.length; block++) {
    before?.(block, mix);
    const [now, later] = A.partition(coming, (item) =>
      item.block <= block ? Result.succeed(item) : Result.fail(item)
    );
    for (const { output } of now) mix.take(output);
    coming = later;
    const from = block * QUANTUM;
    const to = from + QUANTUM;
    const piece = mix.process(
      left.subarray(from, to),
      right.subarray(from, to),
      outLeft.subarray(from, to),
      outRight.subarray(from, to)
    );
    if (piece === null) continue;
    sent.push(piece.at);
    const output = yield* cleaner.clean(piece);
    if (output !== null) coming = A.append(coming, { block: block + late(block), output });
  }
  const played: PlayedSound = { left: outLeft, mix, right: outRight, sent };
  return played;
});
