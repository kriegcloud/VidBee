import { assert, describe, it } from "@effect/vitest";
import { SPEECH_DENOISE_PIECE } from "@vidbee/transcription/SpeechDenoise.model";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { makeClearVoiceSafeguard } from "../src/main/lib/ClearVoiceSafeguard.model.js";
import { DELAY, levelOf, makeFakeModel, playThrough, QUANTUM, seconds, tone } from "./ClearVoiceFixture.model.js";
import type { ClearVoiceCleaner } from "../src/main/lib/ClearVoiceCleaner.service.js";

/** Answers every piece at the right time with a sound that is `gain` times as loud, without any doubt. */
const cleaner = (gain: number): ClearVoiceCleaner["Service"] => {
  const model = makeFakeModel((sample) => sample * gain);
  let start = 0;
  let next = -1;
  return {
    clean: Effect.fnUntraced(function* ({ at, samples }) {
      if (at !== next) {
        yield* model.reset;
        start = at;
      }
      next = at + samples.length;
      const cleaned = yield* model.run(samples);
      const place = at - 5 * SPEECH_DENOISE_PIECE;
      return place < start ? null : { at: place, doubt: 0, samples: cleaned };
    }),
  };
};
const quanta = (count: number): number => Math.round(seconds(count) / QUANTUM);
const never = Number.POSITIVE_INFINITY;

/** The biggest step from one sample to the next. A gap or a click in a tone makes a bigger one than the tone. */
const biggestStep = (heard: Float32Array): number => {
  let most = 0;
  for (let index = DELAY + 1; index < heard.length; index++)
    most = Math.max(most, Math.abs((heard[index] ?? 0) - (heard[index - 1] ?? 0)));
  return most;
};

describe("the mixer of Clear voice", () => {
  it.effect("plays the original without a gap while cleaned sound is missing", () =>
    Effect.gen(function* () {
      const sound = tone(seconds(4));
      const { left, mix } = yield* playThrough({
        cleaner: cleaner(0),
        late: (block) => (block > quanta(1) && block < quanta(2) ? never : 1),
        left: sound,
      });
      assert.closeTo(levelOf({ from: 0.2, heard: left, sound, to: 0.8 }), -30, 0.1);
      // Nobody hears a short hole. After half a second the sound is back.
      assert.isBelow(levelOf({ from: 1, heard: left, sound, to: 1.1 }), -20);
      assert.closeTo(levelOf({ from: 1.5, heard: left, sound, to: 1.9 }), 0, 0.01);
      assert.closeTo(levelOf({ from: 2.2, heard: left, sound, to: 3.8 }), -30, 0.1);
      assert.isBelow(biggestStep(left), biggestStep(sound) * 1.2);
      assert.isFalse(mix.lost());
      const { all, most } = mix.late();
      assert.strictEqual(all, most);
      assert.closeTo(most, seconds(1), 2 * SPEECH_DENOISE_PIECE);
    })
  );

  it.effect.each([0, -6])("goes on as loud as before while cleaned sound is missing (%s dB)", (level) =>
    Effect.gen(function* () {
      const sound = tone(seconds(2));
      const { left } = yield* playThrough({
        cleaner: cleaner(10 ** (level / 20)),
        late: (block) => (block % 100 < 30 ? never : 1),
        left: sound,
      });
      for (let from = 0.1; from < 1.8; from += 0.05)
        assert.closeTo(levelOf({ from, heard: left, sound, to: from + 0.05 }), level, 1);
      assert.isBelow(biggestStep(left), biggestStep(sound) * 1.2);
    })
  );

  it.effect("plays the original while somebody compares, and follows the strength", () =>
    Effect.gen(function* () {
      const sound = tone(seconds(4));
      const { left } = yield* playThrough({
        before: (block, mix) => {
          if (block === quanta(1)) mix.compare(true);
          if (block === quanta(2)) mix.compare(false);
          if (block === quanta(3)) mix.strengthen(6);
        },
        cleaner: cleaner(0),
        left: sound,
      });
      assert.closeTo(levelOf({ from: 1.1, heard: left, sound, to: 1.8 }), 0, 0.01);
      assert.closeTo(levelOf({ from: 2.1, heard: left, sound, to: 2.8 }), -30, 0.1);
      assert.closeTo(levelOf({ from: 3.1, heard: left, sound, to: 3.8 }), -6, 0.1);
    })
  );

  it.effect("is careful with a sound that the model cannot hear, because one side is upside down", () =>
    Effect.gen(function* () {
      const sound = tone(seconds(3));
      for (const part of [1, 0.9]) {
        const { left, right } = yield* playThrough({
          cleaner: cleaner(1),
          // Nor when cleaned sound comes too late.
          late: (block) => (block > quanta(0.3) && block < quanta(0.35) ? never : 1),
          left: sound,
          right: sound.map((sample) => -sample * part),
        });
        // After a second nothing is sent any more, and the last answers never come.
        for (let from = 0.1; from < 2.8; from += 0.05)
          assert.closeTo(levelOf({ from, heard: left, sound, to: from + 0.05 }), -12, 1.5);
        assert.isTrue(left.every((sample, index) => sample * (right[index] ?? 0) <= 0));
      }
    })
  );

  it.effect("tells the cleaner about a jump once", () =>
    Effect.gen(function* () {
      const sound = tone(seconds(2));
      const { sent } = yield* playThrough({
        before: (block, mix) => {
          if (block === quanta(1)) mix.jump();
        },
        cleaner: cleaner(0),
        left: sound,
      });
      assert.deepStrictEqual(
        A.map(
          A.filter(sent, ({ jumped }) => jumped),
          ({ at }) => at
        ),
        [seconds(1)]
      );
    })
  );

  it.effect("plays on without a gap or a click after a jump", () =>
    Effect.gen(function* () {
      const sound = tone(seconds(3));
      const { left, mix } = yield* playThrough({
        before: (block, { jump }) => {
          if (block % quanta(0.5) === 0) jump();
        },
        cleaner: cleaner(10 ** (-6 / 20)),
        left: sound,
      });
      for (let from = 0.1; from < 2.8; from += 0.01)
        assert.closeTo(levelOf({ from, heard: left, sound, to: from + 0.01 }), -6, 0.3);
      assert.isBelow(biggestStep(left), biggestStep(sound));
      assert.strictEqual(mix.late().all, 0);
    })
  );

  it.effect("does not play an old voice in a silence, because its cleaned sound came very late", () =>
    Effect.gen(function* () {
      const sound = new Float32Array(seconds(5));
      sound.set(tone(seconds(2)));
      for (const stall of [1.4, 1.5, 1.6, 2]) {
        // The process stops for a while and then makes up for it, one piece in 2 ms.
        const { left } = yield* playThrough({
          cleaner: cleaner(1),
          late: (block) =>
            block < quanta(1.7) || block > quanta(1.7 + stall)
              ? 1
              : quanta(1.7 + stall) - block + Math.ceil((block - quanta(1.7)) / 5),
          left: sound,
        });
        assert.isTrue(left.slice(seconds(2.2)).every((sample) => sample === 0));
      }
    })
  );

  it.effect("sends nothing during a long silence and cleans at once after it", () =>
    Effect.gen(function* () {
      const silence = seconds(3);
      const sound = new Float32Array(seconds(6));
      sound.set(tone(seconds(1)));
      sound.set(tone(seconds(2)), seconds(1) + silence);
      const { left, mix, sent } = yield* playThrough({ cleaner: cleaner(0), left: sound });
      const places = A.map(sent, ({ at }) => at);
      assert.deepStrictEqual(
        A.filter(places, (at) => at >= seconds(2.05) && at < seconds(4)),
        []
      );
      assert.isTrue(places.includes(seconds(4)));
      assert.closeTo(levelOf({ from: 0.9, heard: left, sound, to: 1 }), -30, 0.1);
      assert.closeTo(levelOf({ from: 4, heard: left, sound, to: 5.8 }), -30, 0.1);
      assert.isTrue(left.slice(seconds(1.2), seconds(4)).every((sample) => sample === 0));
      assert.isFalse(mix.lost());
    })
  );

  it.effect("notices when no cleaned sound comes any more", () =>
    Effect.gen(function* () {
      const play = (length: number) =>
        playThrough({ cleaner: cleaner(0), late: () => never, left: tone(seconds(length)) });
      const soon = yield* play(2.9);
      assert.isFalse(soon.mix.lost());
      const { left, mix } = yield* play(3.3);
      assert.isTrue(mix.lost());
      assert.closeTo(levelOf({ from: 0, heard: left, sound: tone(seconds(3.3)), to: 3 }), 0, 0.001);
    })
  );

  it.effect("gives up when cleaned sound is late half of the time, but not for one piece in ten", () =>
    Effect.gen(function* () {
      const play = (missing: number) =>
        playThrough({
          cleaner: cleaner(0),
          late: (block) => (block % 40 < missing ? never : 1),
          left: tone(seconds(40)),
        });
      const often = (yield* play(20)).mix;
      const sometimes = (yield* play(3)).mix;
      assert.isTrue(often.lost());
      assert.isAbove(sometimes.late().all, seconds(3));
      assert.isFalse(sometimes.lost());
    })
  );

  it("does not doubt silence", () => {
    const { hear } = makeClearVoiceSafeguard();
    const silence = new Float32Array(SPEECH_DENOISE_PIECE);
    for (let index = 0; index < 300; index++) assert.strictEqual(hear(silence, silence), 0);
  });
});
