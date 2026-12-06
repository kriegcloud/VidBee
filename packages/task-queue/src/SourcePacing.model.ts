import * as S from "effect/Schema";

const Millis = S.Finite.check(S.isGreaterThanOrEqualTo(0));

/**
 * Adaptive pacing for one request at a time against a single source.
 *
 * A request waits for the current gap (jittered, never below the floor) after the
 * previous one. A rate-limit signal doubles the gap and pauses the source; every
 * success then shrinks the gap by a fixed step back toward the floor.
 */
export const PacingPolicy = S.Struct({
  /** Gap before the first adjustment. */
  baseGapMs: Millis,
  /** Each gap is scaled by a random factor in `1 ± jitterRatio`. */
  jitterRatio: S.Finite.check(S.isGreaterThanOrEqualTo(0), S.isLessThanOrEqualTo(1)),
  /** Lowest gap the source is paced at, after jitter. */
  floorGapMs: Millis,
  /** Highest gap a run of rate limits can grow to. */
  maxGapMs: Millis,
  /** Additive decrease of the gap after each success. */
  recoveryStepMs: Millis,
  /** First pause after a rate limit without Retry-After; later ones double. */
  initialPauseMs: Millis,
  /** Upper bound of a pause, including one asked for by Retry-After. */
  maxPauseMs: Millis,
  /** Rate-limited retries a caller may wait out within one attempt. */
  throttleRetries: S.Int.check(S.isGreaterThanOrEqualTo(0)),
});
export type PacingPolicy = typeof PacingPolicy.Type;

export const defaultPacingPolicy: PacingPolicy = {
  baseGapMs: 2500,
  jitterRatio: 0.4,
  floorGapMs: 1500,
  maxGapMs: 60_000,
  recoveryStepMs: 100,
  initialPauseMs: 30_000,
  maxPauseMs: 300_000,
  throttleRetries: 3,
};

/** What the caller observed from its request to the source. */
export const PacingSignal = S.Union([
  S.TaggedStruct("Success", {}),
  S.TaggedStruct("Throttled", { retryAfterMs: S.optional(Millis) }),
  /** The request finished without a verdict on the source's load (for example a local failure). */
  S.TaggedStruct("Neutral", {}),
]);
export type PacingSignal = typeof PacingSignal.Type;

export const PacingState = S.Struct({
  gapMs: Millis,
  /** Length of the last pause; zero once a request succeeds again. */
  pauseMs: Millis,
  /** Earliest start of the next request after the last gap. */
  nextAt: S.Finite,
  /** Earliest start of the next request after the last pause. */
  pausedUntil: S.Finite,
});
export type PacingState = typeof PacingState.Type;
