import { assert, describe, it } from "@effect/vitest";
import { SherpaLive, SherpaNativeLoader } from "@vidbee/transcription/Sherpa.driver";
import { Sherpa } from "@vidbee/transcription/Sherpa.service";
import { SPEECH_DENOISE_PIECE } from "@vidbee/transcription/SpeechDenoise.model";
import { ModelUnavailable } from "@vidbee/transcription/Transcription.errors";
import { TranscriptionTimeLive } from "@vidbee/transcription/TranscriptionTime.layer";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { serveClearVoice } from "../src/main/lib/ClearVoice.program.js";
import { layer } from "../src/main/lib/ClearVoiceCleaner.layer.js";
import { ClearVoiceCleaner } from "../src/main/lib/ClearVoiceCleaner.service.js";
import {
  DELAY,
  levelOf,
  makeFakeModel,
  noise,
  playThrough,
  QUANTUM,
  seconds,
  tone,
} from "./ClearVoiceFixture.model.js";
import type { ClearVoiceHost } from "../src/main/lib/ClearVoice.program.js";
import type { ClearVoiceStatus } from "../src/shared/ClearVoice.model.js";

const unused = ModelUnavailable.make({ legacyMessage: "unused", operation: "test" });
/** The cleaner with a model that changes every sample with `alter`. */
const cleanerWith = (alter: (sample: number) => number) => {
  const operations = {
    denoiser: () => Effect.succeed(makeFakeModel(alter)),
    diarizer: () => Effect.fail(unused),
    embedding: () => Effect.fail(unused),
    embeddingAvailable: Effect.fail(unused),
    punctuationAvailable: Effect.fail(unused),
    punctuator: () => Effect.fail(unused),
    recognizer: () => Effect.fail(unused),
    vad: () => Effect.fail(unused),
  };
  return Layer.build(
    Layer.provide(layer("model.onnx"), Layer.succeed(Sherpa, { ...operations, session: Effect.fail(unused) }))
  ).pipe(Effect.map(Context.get(ClearVoiceCleaner)));
};

const piece = (at: number) => ({ at, jumped: false, samples: tone(SPEECH_DENOISE_PIECE) });

describe("the cleaning of Clear voice", () => {
  it.effect("says which moment a cleaned piece belongs to", () =>
    Effect.gen(function* () {
      const cleaner = yield* cleanerWith((sample) => sample);
      const places: Array<number | null> = [];
      for (let index = 0; index < 7; index++) {
        const output = yield* cleaner.clean(piece(index * SPEECH_DENOISE_PIECE));
        places.push(output?.at ?? null);
      }
      assert.deepStrictEqual(places, [null, null, null, null, null, 0, SPEECH_DENOISE_PIECE]);
    })
  );

  it.effect("begins a new sound after a gap", () =>
    Effect.gen(function* () {
      const cleaner = yield* cleanerWith((sample) => sample);
      for (let index = 0; index < 9; index++) yield* cleaner.clean(piece(index * SPEECH_DENOISE_PIECE));
      const start = seconds(5);
      const places: Array<number | null> = [];
      for (let index = 0; index < 7; index++) {
        const output = yield* cleaner.clean(piece(start + index * SPEECH_DENOISE_PIECE));
        places.push(output?.at ?? null);
      }
      assert.deepStrictEqual(places, [null, null, null, null, null, start, start + SPEECH_DENOISE_PIECE]);
    })
  );

  it.effect("doubts a model that leaves nearly nothing, and trusts it again", () =>
    Effect.gen(function* () {
      let gain = 1;
      const cleaner = yield* cleanerWith((sample) => sample * gain);
      let place = 0;
      const hear = Effect.fnUntraced(function* (count: number) {
        let doubt = 0;
        for (let index = 0; index < count; index++) {
          const output = yield* cleaner.clean(piece(place));
          place += SPEECH_DENOISE_PIECE;
          doubt = output?.doubt ?? 0;
        }
        return doubt;
      });
      const trusted = yield* hear(300);
      gain = 0.01;
      // The voice is gone for nearly two seconds before the rule is sure, and the change takes 0.3 s.
      const early = yield* hear(150);
      const doubted = yield* hear(90);
      gain = 0.5;
      const again = yield* hear(90);
      assert.deepStrictEqual([trusted, early, doubted, again], [0, 0, 1, 0]);
      // After a jump half a second is enough.
      gain = 0.01;
      yield* cleaner.clean({ ...piece(place), jumped: true });
      place += SPEECH_DENOISE_PIECE;
      const afterJump = yield* hear(100);
      assert.strictEqual(afterJump, 1);
    })
  );
});

describe("the sound that comes out", () => {
  it.effect("is the same sound 95 ms later when there is nothing to clean", () =>
    Effect.gen(function* () {
      const cleaner = yield* cleanerWith((sample) => sample);
      const sound = tone(seconds(2));
      const { left, right } = yield* playThrough({ cleaner, left: sound });
      const difference = sound
        .subarray(0, sound.length - DELAY - QUANTUM)
        .reduce(
          (most, sample, index) =>
            Math.max(
              most,
              Math.abs((left[index + DELAY] ?? 0) - sample),
              Math.abs((right[index + DELAY] ?? 0) - sample)
            ),
          0
        );
      assert.isBelow(difference, 1e-6);
      assert.isBelow(DELAY / 48_000, 0.1);
    })
  );

  it.effect("lowers what the model removes by the chosen strength, and never an erased voice by more than 15 dB", () =>
    Effect.gen(function* () {
      const sound = noise(seconds(6));
      const play = Effect.fnUntraced(function* (strength: number) {
        const cleaner = yield* cleanerWith(() => 0);
        return yield* playThrough({ cleaner, left: sound, strength });
      });
      const strong = yield* play(30);
      // At the start the rule is sure after half a second.
      assert.closeTo(levelOf({ from: 0.1, heard: strong.left, sound, to: 0.4 }), -30, 0.5);
      assert.closeTo(levelOf({ from: 1, heard: strong.left, sound, to: 5 }), -12, 0.1);
      const weak = yield* play(6);
      assert.closeTo(levelOf({ from: 1, heard: weak.left, sound, to: 5 }), -6, 0.1);
    })
  );
});

describe("one window with Clear voice", () => {
  /** An application that notes what it does. `told` is what the window heard. */
  const makeHost = (parts: Partial<ClearVoiceHost<string>>) => {
    const told: Array<string> = [];
    const host: ClearVoiceHost<string> = {
      model: (onProgress) => Effect.as(onProgress(5, 10), "/model.onnx"),
      start: (model) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            told.push(`start ${model}`);
            return { ended: Effect.never, sound: "port" };
          }),
          () => Effect.sync(() => told.push("stop"))
        ),
      tell: (status: ClearVoiceStatus, sound) =>
        Effect.sync(() => {
          told.push(status._tag === "Failed" ? status.problem : `${status._tag} ${sound ?? "no sound"}`);
        }),
      ...parts,
    };
    return { host, told };
  };

  it.effect("gets the model, then a process, and the process ends with the window", () =>
    Effect.gen(function* () {
      const { host, told } = makeHost({});
      const serving = yield* Effect.forkChild(serveClearVoice(host), { startImmediately: true });
      yield* Effect.yieldNow;
      assert.deepStrictEqual(told, ["Fetching no sound", "start /model.onnx", "Connected port"]);
      yield* Fiber.interrupt(serving);
      assert.deepStrictEqual(told.slice(3), ["stop"]);
    })
  );

  it.effect("tells why it ended", () =>
    Effect.gen(function* () {
      const failing = Effect.fail(unused);
      const download = makeHost({ model: () => failing });
      yield* serveClearVoice(download.host);
      assert.deepStrictEqual(download.told, ["download"]);

      const start = makeHost({ start: () => failing });
      yield* serveClearVoice(start.host);
      assert.deepStrictEqual(start.told, ["Fetching no sound", "start"]);

      const ended = yield* Deferred.make<void>();
      const stopped = makeHost({ start: () => Effect.succeed({ ended: Deferred.await(ended), sound: "port" }) });
      const serving = yield* Effect.forkChild(serveClearVoice(stopped.host), { startImmediately: true });
      yield* Deferred.succeed(ended, undefined);
      yield* Fiber.join(serving);
      assert.deepStrictEqual(stopped.told, ["Fetching no sound", "Connected port", "stopped"]);
    })
  );
});

describe("the real model", () => {
  // It is too big for the repository. `scripts/clear-voice/prove.mjs` fetches it and runs this test with it.
  it.live("lowers noise by about 12 dB when nobody speaks for long", (test) =>
    Effect.gen(function* () {
      const model = yield* Config.option(Config.NonEmptyString("VIDBEE_CLEAR_VOICE_MODEL"));
      if (Option.isNone(model)) return test.skip("VIDBEE_CLEAR_VOICE_MODEL names no model");
      const sherpa = Layer.provide(SherpaLive, Layer.merge(SherpaNativeLoader, TranscriptionTimeLive));
      const cleaner = yield* Effect.map(
        Layer.build(Layer.provide(layer(model.value), sherpa)),
        Context.get(ClearVoiceCleaner)
      );
      const sound = noise(seconds(8));
      const { left } = yield* playThrough({ cleaner, left: sound });
      const lowered = levelOf({ from: 3, heard: left, sound, to: 7 });
      assert.isBelow(lowered, -10);
      assert.isAbove(lowered, -15);
    })
  );
});
