import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import { defaultPacingPolicy } from "./SourcePacing.model.js";
import { SourcePacing } from "./SourcePacing.service.js";
import type { PacingPolicy, PacingSignal, PacingState } from "./SourcePacing.model.js";
import type { SourcePacingShape } from "./SourcePacing.service.js";

/** Build pacing state; time and jitter come from the Effect `Clock` and `Random` services. */
export const make = (policy: PacingPolicy = defaultPacingPolicy): SourcePacingShape => {
  const states = MutableHashMap.empty<string, PacingState>();
  const current = (key: string): PacingState =>
    Option.getOrElse(MutableHashMap.get(states, key), () => ({
      gapMs: policy.baseGapMs,
      pauseMs: 0,
      nextAt: 0,
      pausedUntil: 0,
    }));
  const jittered = Effect.fnUntraced(function* (gapMs: number) {
    const factor = 1 + policy.jitterRatio * (2 * (yield* Random.next) - 1);
    return Math.round(Math.max(policy.floorGapMs, gapMs * factor));
  });
  const remaining = Effect.fnUntraced(function* (key: string) {
    const now = yield* Clock.currentTimeMillis;
    const state = current(key);
    return Math.ceil(Math.max(0, Math.max(state.nextAt, state.pausedUntil) - now));
  });
  const record = Effect.fnUntraced(function* (key: string, signal: PacingSignal) {
    const now = yield* Clock.currentTimeMillis;
    const state = current(key);
    let next: PacingState;
    if (signal._tag === "Throttled") {
      const backoff = state.pauseMs === 0 ? policy.initialPauseMs : Math.min(policy.maxPauseMs, state.pauseMs * 2);
      const pause = Math.min(policy.maxPauseMs, signal.retryAfterMs ?? backoff);
      const gapMs = Math.min(policy.maxGapMs, Math.max(policy.floorGapMs, state.gapMs * 2));
      next = {
        gapMs,
        pauseMs: backoff,
        // A short or zero Retry-After must not let the retry start inside the gap.
        nextAt: Math.max(state.nextAt, now + (yield* jittered(gapMs))),
        pausedUntil: Math.max(state.pausedUntil, now + pause),
      };
    } else {
      const gapMs =
        signal._tag === "Success" ? Math.max(policy.floorGapMs, state.gapMs - policy.recoveryStepMs) : state.gapMs;
      next = {
        gapMs,
        pauseMs: signal._tag === "Success" ? 0 : state.pauseMs,
        nextAt: now + (yield* jittered(gapMs)),
        pausedUntil: state.pausedUntil,
      };
    }
    MutableHashMap.set(states, key, next);
    return Math.ceil(Math.max(0, Math.max(next.nextAt, next.pausedUntil) - now));
  });
  const inspect = (key: string) => Effect.sync(() => MutableHashMap.get(states, key));
  return SourcePacing.of({ policy, remaining, record, inspect });
};

export const layer = (policy: PacingPolicy = defaultPacingPolicy) => Layer.sync(SourcePacing, () => make(policy));
