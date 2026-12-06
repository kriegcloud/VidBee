import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type { PacingPolicy, PacingSignal, PacingState } from "./SourcePacing.model.js";

/**
 * Per-source request pacing. Callers serialize their own requests per source (for
 * example through `SourceAdmission` or a queue group of one); pacing decides how
 * long each request waits and adapts that wait to rate-limit signals.
 */
export interface SourcePacingShape {
  readonly inspect: (key: string) => Effect.Effect<Option.Option<PacingState>>;
  readonly policy: PacingPolicy;
  /** Record the outcome of a request; returns the milliseconds until the next one may start. */
  readonly record: (key: string, signal: PacingSignal) => Effect.Effect<number>;
  /** Milliseconds the caller must still wait before its next request to `key`. */
  readonly remaining: (key: string) => Effect.Effect<number>;
}
export class SourcePacing extends Context.Service<SourcePacing, SourcePacingShape>()(
  "@vidbee/task-queue/SourcePacing.service/SourcePacing"
) {}
