import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as S from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { make } from "../src/SourcePacing.layer.js";
import { defaultPacingPolicy, PacingPolicy } from "../src/SourcePacing.model.js";

const steady = { ...defaultPacingPolicy, jitterRatio: 0 };

describe("SourcePacing", () => {
  it("the default policy satisfies its schema", () => {
    expect(S.is(PacingPolicy)(defaultPacingPolicy)).toBe(true);
    expect(S.is(PacingPolicy)({ ...defaultPacingPolicy, jitterRatio: 2 })).toBe(false);
  });

  it.effect("an unknown source has no wait and successes shrink the gap to the floor", () =>
    Effect.gen(function* () {
      const pacing = make(steady);
      const observed1 = yield* pacing.remaining("site");
      expect(observed1).toBe(0);
      const gaps: number[] = [];
      for (let index = 0; index < 12; index += 1) {
        const gap = yield* pacing.record("site", { _tag: "Success" });
        gaps.push(gap);
      }
      expect(gaps.slice(0, 3)).toEqual([2400, 2300, 2200]);
      expect(gaps.at(-1)).toBe(steady.floorGapMs);
      yield* TestClock.adjust(1000);
      const observed2 = yield* pacing.remaining("site");
      expect(observed2).toBe(500);
      const observed3 = yield* pacing.remaining("other");
      expect(observed3).toBe(0);
    })
  );

  it.effect("rate limits double the pause up to the cap and the gap up to its maximum", () =>
    Effect.gen(function* () {
      const pacing = make(steady);
      const pauses: number[] = [];
      for (let index = 0; index < 6; index += 1) {
        const pause = yield* pacing.record("site", { _tag: "Throttled" });
        pauses.push(pause);
      }
      expect(pauses).toEqual([30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
      const state = yield* pacing.inspect("site");
      expect(Option.map(state, (value) => value.gapMs)).toEqual(Option.some(60_000));
      // The first success ends the pause sequence; the next rate limit starts it again.
      yield* TestClock.adjust(300_000);
      yield* pacing.record("site", { _tag: "Success" });
      yield* TestClock.adjust(60_000);
      const observed4 = yield* pacing.record("site", { _tag: "Throttled" });
      // The pause restarts at 30 s, but the gap is still at its maximum and outlasts it.
      expect(observed4).toBe(60_000);
      const restarted = yield* pacing.inspect("site");
      expect(Option.map(restarted, (value) => value.pauseMs)).toEqual(Option.some(30_000));
    })
  );

  it.effect("Retry-After sets the pause, bounded by the cap", () =>
    Effect.gen(function* () {
      const pacing = make(steady);
      const observed5 = yield* pacing.record("site", { _tag: "Throttled", retryAfterMs: 7000 });
      expect(observed5).toBe(7000);
      yield* TestClock.adjust(7000);
      const observed6 = yield* pacing.record("site", { _tag: "Throttled", retryAfterMs: 3_600_000 });
      expect(observed6).toBe(300_000);
    })
  );

  it.effect("a short or zero Retry-After never lets the retry start inside the gap", () =>
    Effect.gen(function* () {
      const pacing = make(steady);
      const zero = yield* pacing.record("site", { _tag: "Throttled", retryAfterMs: 0 });
      expect(zero).toBe(5000);
      const other = make(steady);
      const short = yield* other.record("site", { _tag: "Throttled", retryAfterMs: 1000 });
      expect(short).toBe(5000);
    })
  );

  it.effect("a neutral outcome spaces the next request without changing the gap", () =>
    Effect.gen(function* () {
      const pacing = make(steady);
      const observed7 = yield* pacing.record("site", { _tag: "Neutral" });
      expect(observed7).toBe(2500);
      const observed8 = yield* pacing.record("site", { _tag: "Neutral" });
      expect(observed8).toBe(2500);
    })
  );

  it.effect("jitter stays within the ratio and never below the floor", () =>
    Effect.gen(function* () {
      const pacing = make(defaultPacingPolicy);
      for (let index = 0; index < 50; index += 1) {
        const gap = yield* pacing.record(`site-${index}`, { _tag: "Neutral" });
        expect(gap).toBeGreaterThanOrEqual(defaultPacingPolicy.floorGapMs);
        expect(gap).toBeLessThanOrEqual(2500 * 1.4);
      }
    }).pipe(Random.withSeed("pacing"))
  );
});
