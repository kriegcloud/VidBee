import { assert, describe, it } from "@effect/vitest";
import { Array } from "effect";
import { makeCloseUpMix } from "../src/renderer/src/lib/CloseUpMix.model.js";
import { noise, QUANTUM, seconds, tone } from "./ClearVoiceFixture.model.js";
import type { CloseUpMix } from "../src/renderer/src/lib/CloseUpMix.model.js";

/** Samples that the sound comes later than the picture. */
const DELAY = 336;
/** The loudest sample that may come out, 1 dB below the most that a file can hold. */
const LIMIT = 10 ** (-1 / 20);

const amplitude = (decibels: number): number => 10 ** (decibels / 20);
const strengthOf = (samples: Float32Array): number =>
  10 * Math.log10(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
/** Noise of this many decibels. */
const hiss = (length: number, level: number): Float32Array => {
  const sound = noise(length);
  const gain = amplitude(level - strengthOf(sound));
  return sound.map((sample) => sample * gain);
};
/** Put a sound that swells and fades into another one, from this second on. */
const add = (scene: Float32Array, second: number, sound: Float32Array): void => {
  sound.forEach((sample, index) => {
    const at = seconds(second) + index;
    scene[at] = (scene[at] ?? 0) + sample * Math.sin((Math.PI * index) / sound.length) * Math.SQRT2;
  });
};
const play = (left: Float32Array, right = left, before?: (block: number, mix: CloseUpMix) => void) => {
  const mix = makeCloseUpMix();
  const heard = { left: new Float32Array(left.length), right: new Float32Array(left.length) };
  for (let from = 0; from + QUANTUM <= left.length; from += QUANTUM) {
    before?.(from, mix);
    const part = (sound: Float32Array) => sound.subarray(from, from + QUANTUM);
    mix.process(part(left), part(right), part(heard.left), part(heard.right));
  }
  return heard;
};
/** How much louder a part of a sound came out, in decibels. The part goes from second to second. */
const raised = (heard: Float32Array, sound: Float32Array, from: number, to: number): number =>
  strengthOf(heard.slice(seconds(from) + DELAY, seconds(to) + DELAY)) -
  strengthOf(sound.slice(seconds(from), seconds(to)));

/** A quiet room with a voice, three sips and two breaths. */
const scene = (room = -65): Float32Array => {
  const sound = hiss(seconds(10), room);
  add(sound, 1, tone(seconds(2)));
  for (const second of [4, 4.4, 4.8]) add(sound, second, hiss(seconds(0.12), -42));
  for (const second of [6, 8]) add(sound, second, hiss(seconds(1.2), -46));
  return sound;
};

describe("the mixer of Close-up", () => {
  it("makes breaths and sips louder, and neither a voice nor the room", () => {
    const sound = scene();
    const { left } = play(sound);
    for (const second of [4, 4.4, 4.8]) assert.isAbove(raised(left, sound, second, second + 0.12), 6);
    for (const second of [6, 8]) assert.closeTo(raised(left, sound, second, second + 1.2), 13, 2);
    assert.closeTo(raised(left, sound, 1, 3), 0, 0.5);
    for (const second of [0.2, 5.5, 7.6, 9.5]) assert.closeTo(raised(left, sound, second, second + 0.4), 0, 0.5);
  });

  it("does not raise the room right after a loud word", () => {
    const sound = hiss(seconds(6), -65);
    sound.set(tone(seconds(1)), seconds(2));
    const { left } = play(sound);
    for (let second = 3; second < 4; second += 0.05) assert.isBelow(raised(left, sound, second, second + 0.05), 0.5);
  });

  it("raises sips in a very quiet room too", () => {
    const sound = hiss(seconds(8), -80);
    for (let second = 1.1; second < 7; second += 1.3) add(sound, second, hiss(seconds(0.12), -42));
    const { left } = play(sound);
    for (let second = 1.1; second < 7; second += 1.3) assert.isAbove(raised(left, sound, second, second + 0.12), 6);
  });

  it("does the same when the player is turned down", () => {
    const loud = scene();
    const quiet = loud.map((sample) => sample * 0.1);
    const { left } = play(quiet, quiet, (from, mix) => {
      if (from === 0) mix.turn(0.1);
    });
    const expected = play(loud).left;
    for (const [from, to] of [
      [1, 3],
      [4, 4.12],
      [6, 7.2],
      [7.6, 8],
    ] as const)
      assert.closeTo(raised(left, quiet, from, to), raised(expected, loud, from, to), 0.01);
  });

  it("keeps the lift while somebody turns the player down", () => {
    const loud = scene();
    // In the middle of a breath and of the millisecond for which the mixer works out a gain.
    const place = seconds(6.6) + QUANTUM;
    const turned = loud.map((sample, index) => (index < place ? sample : sample * 0.1));
    const { left } = play(turned, turned, (from, mix) => {
      if (from === place) mix.turn(0.1);
    });
    const expected = play(loud).left;
    for (const from of [6.61, 6.62, 6.65, 6.7])
      assert.closeTo(raised(left, turned, from, from + 0.01), raised(expected, loud, from, from + 0.01), 0.01);
  });

  it("begins a word after a breath nearly as loud as it is", () => {
    const sound = hiss(seconds(4), -65);
    add(sound, 1, hiss(seconds(1.2), -46));
    sound.set(tone(seconds(1)), seconds(1.6));
    const { left } = play(sound);
    assert.isBelow(raised(left, sound, 1.6, 1.61), 6);
    assert.isBelow(raised(left, sound, 1.62, 1.63), 1);
  });

  it("moves nothing between the ears", () => {
    const sound = scene();
    // A breath close to the left ear, while the voice is in the middle.
    const other = sound.map((sample, index) => (index > seconds(5) ? sample * 0.4 : sample));
    const { left, right } = play(sound, other);
    for (let index = DELAY; index < left.length; index++)
      assert.closeTo(
        (left[index] ?? 0) * (other[index - DELAY] ?? 0),
        (right[index] ?? 0) * (sound[index - DELAY] ?? 0),
        1e-9
      );
  });

  it("raises a breath that is in one ear only", () => {
    const sound = scene();
    const room = hiss(sound.length, -65);
    assert.isAbove(raised(play(sound, room).left, sound, 6, 7.2), 10);
    assert.isAbove(raised(play(room, sound).right, sound, 6, 7.2), 10);
  });

  it("lets nothing above the limit when something loud follows a breath", () => {
    const sound = hiss(seconds(6), -65);
    add(sound, 2, hiss(seconds(1.2), -46));
    // Louder than a file can hold, as after the filter that lifts high tones.
    sound.set(
      tone(seconds(2)).map((sample) => sample * 5),
      seconds(2.6)
    );
    const { left } = play(sound);
    assert.isAbove(raised(left, sound, 2, 2.5), 8);
    assert.isAtMost(Math.max(...left.map(Math.abs)), LIMIT + 1e-6);
    // It is quieter and not cut off, so it still sounds like itself.
    const loud = left.slice(seconds(3.5), seconds(4.5));
    assert.closeTo(strengthOf(loud), 20 * Math.log10(LIMIT * Math.SQRT1_2), 0.1);
  });

  it("does not raise a sound that goes on all the time, such as rain", () => {
    const sound = hiss(seconds(4), -45);
    assert.closeTo(raised(play(sound).left, sound, 0, 3.9), 0, 0.5);
  });

  it("does not take a cut to black for a quiet room", () => {
    // The sound comes back near the end of a fifth of a second, and a pause of the player does the same.
    for (const end of [3.1, 3.18, 3.2]) {
      const sound = hiss(seconds(6), -55);
      sound.fill(0, seconds(2), seconds(end));
      const { left } = play(sound);
      assert.closeTo(raised(left, sound, end, 5.9), 0, 0.5);
      assert.isTrue(left.slice(seconds(2) + DELAY, seconds(end)).every((sample) => sample === 0));
    }
  });

  it("forgets the room after a jump", () => {
    const sound = hiss(seconds(4), -65);
    sound.set(hiss(seconds(2) - 60 * QUANTUM, -50), seconds(2) + 60 * QUANTUM);
    const jumpAt = (place: number) => (from: number, mix: CloseUpMix) => {
      if (from === place) mix.jump();
    };
    // Without a jump the louder room is raised for a while, as a sound in the first one would be.
    assert.isAbove(raised(play(sound).left, sound, 2.5, 3.9), 8);
    assert.closeTo(raised(play(sound, sound, jumpAt(seconds(2) + 60 * QUANTUM)).left, sound, 2.5, 3.9), 0, 0.5);
  });

  it("fades a steady room down again after a fade-in and after a cut to a louder one", () => {
    const room = hiss(seconds(8), -50);
    const fadeIn = room.map((sample, index) => sample * Math.min(1, index / seconds(1)));
    const cut = hiss(seconds(8), -65);
    cut.set(room.slice(seconds(1)), seconds(1));
    for (const sound of [fadeIn, cut]) {
      const { left } = play(sound);
      const pieces = Array.makeBy(25, (piece) => raised(left, sound, 2 + piece / 5, 2.2 + piece / 5));
      assert.isAbove(pieces[0] ?? 0, 10);
      assert.isAtLeast(
        Array.countBy(pieces, (gain) => gain > 2 && gain < 12),
        2
      );
      assert.closeTo(raised(left, sound, 4.4, 7.9), 0, 0.5);
    }
  });

  it("goes on raising a long sound that is not steady", () => {
    const sound = hiss(seconds(9), -68);
    const pouring = hiss(seconds(7), -46);
    pouring.forEach((sample, index) => {
      const place = seconds(1) + index;
      sound[place] = (sound[place] ?? 0) + sample * amplitude(4 * Math.sin((2 * Math.PI * index) / seconds(1.5)));
    });
    const { left } = play(sound);
    for (const second of [1, 3, 5, 6.9]) assert.isAbove(raised(left, sound, second, second + 1), 9);
  });

  it("raises a breath right after a long steady note", () => {
    const sound = hiss(seconds(6), -65);
    sound.set(tone(seconds(3)), seconds(1));
    add(sound, 4.05, hiss(seconds(0.6), -46));
    assert.isAbove(raised(play(sound).left, sound, 4.1, 4.6), 8);
  });
});
