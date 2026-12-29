import { Sherpa } from "@vidbee/transcription/Sherpa.service";
import { SPEECH_DENOISE_DELAY, speechDenoiseConfig } from "@vidbee/transcription/SpeechDenoise.model";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ClearVoiceCleaner } from "./ClearVoiceCleaner.service.js";
import { makeClearVoiceSafeguard } from "./ClearVoiceSafeguard.model.js";
import type { TranscriptionError } from "@vidbee/transcription/Transcription.errors";
import type { ClearVoiceInput } from "../../shared/ClearVoice.model.js";

/**
 * Loads the model from a file and cleans one sound with it.
 *
 * **Example** (Build the cleaner)
 *
 * ```ts
 * import { layer } from "./ClearVoiceCleaner.layer.js"
 * void layer("/models/dpdfnet2_48khz_hr.onnx")
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (model: string): Layer.Layer<ClearVoiceCleaner, TranscriptionError, Sherpa> =>
  Layer.effect(
    ClearVoiceCleaner,
    Effect.gen(function* () {
      const sherpa = yield* Sherpa;
      const denoiser = yield* sherpa.denoiser(speechDenoiseConfig(model));
      let safeguard = makeClearVoiceSafeguard();
      /** Where the sound after the last jump begins. What comes out until then is from the place before. */
      let jump = Number.POSITIVE_INFINITY;
      /** Where the sound began, and where its next piece has to be. */
      let start = 0;
      let next = Number.NaN;
      /** The place of the next cleaned sample. */
      let ready = 0;
      /** The pieces whose cleaned sound did not come out yet, the oldest first. */
      let waiting: Array<Float32Array> = [];

      const clean = Effect.fnUntraced(function* ({ at, jumped, samples }: ClearVoiceInput) {
        if (at !== next) {
          yield* denoiser.reset;
          start = at;
          ready = at - SPEECH_DENOISE_DELAY;
          waiting = [];
        }
        if (jumped) jump = at;
        next = at + samples.length;
        waiting.push(samples);
        const cleaned = yield* denoiser.run(samples);
        const place = ready;
        ready += cleaned.length;
        // The first pieces that come out are from before the sound began.
        if (cleaned.length === 0 || place < start) return null;
        if (place >= jump) {
          safeguard = makeClearVoiceSafeguard();
          jump = Number.POSITIVE_INFINITY;
        }
        const original = waiting.shift();
        return original === undefined
          ? null
          : { at: place, doubt: safeguard.hear(original, cleaned), samples: cleaned };
      });
      return ClearVoiceCleaner.of({ clean });
    })
  );
