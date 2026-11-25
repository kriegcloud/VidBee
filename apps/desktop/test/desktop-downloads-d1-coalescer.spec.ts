import { strict as assert } from "node:assert/strict";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { makeKeyedCoalescer } from "../src/main/lib/KeyedCoalescer.layer.js";

type Step =
  | { readonly kind: "push"; readonly key: string; readonly value: number }
  | { readonly kind: "flush"; readonly key: string }
  | { readonly kind: "clear"; readonly key: string }
  | { readonly kind: "advance"; readonly millis: number };

const timeline: readonly Step[] = [
  { kind: "push", key: "a", value: 1 },
  { kind: "push", key: "a", value: 2 },
  { kind: "advance", millis: 100 },
  { kind: "push", key: "a", value: 3 },
  { kind: "advance", millis: 200 },
  { kind: "flush", key: "a" },
  { kind: "push", key: "b", value: 9 },
  { kind: "advance", millis: 250 },
  { kind: "clear", key: "b" },
  { kind: "push", key: "b", value: 10 },
  { kind: "advance", millis: 250 },
];

/** Golden timeline from legacy `createKeyedCoalescer` at `f28d553c` with fake timers. */
const goldenTimeline = [
  { at: 300, key: "a", value: 3 },
  { at: 550, key: "b", value: 9 },
  { at: 800, key: "b", value: 10 },
] as const;

const runStrictBody = Effect.fn("runStrict")(function* (steps: readonly Step[], intervalMs: number) {
  const emissions: Array<{ at: number; key: string; value: unknown }> = [];
  let at = 0;
  const coalescer = yield* makeKeyedCoalescer<number>({
    intervalMs,
    merge: (_pending, next) => next,
    emit: (key, value) => {
      emissions.push({ at, key, value });
    },
  });
  for (const step of steps) {
    if (step.kind === "advance") {
      at += step.millis;
      yield* TestClock.adjust(`${step.millis} millis`);
    } else if (step.kind === "push") {
      coalescer.push(step.key, step.value);
    } else if (step.kind === "flush") {
      coalescer.flush(step.key);
    } else {
      coalescer.clear(step.key);
    }
    yield* Effect.yieldNow;
  }
  return emissions;
});

const runStrict = (steps: readonly Step[], intervalMs: number) => runStrictBody(steps, intervalMs).pipe(Effect.scoped);

it.effect("strict KeyedCoalescer timeline matches legacy f28d553c golden", () =>
  Effect.gen(function* () {
    const strict = yield* runStrict(timeline, 250);
    assert.deepEqual(strict, goldenTimeline);
  })
);