import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { ClearVoiceProblem, ClearVoiceStatus } from "../../shared/ClearVoice.model.js";

/**
 * What Clear voice needs from the application. `Port` carries the sound between the window and the process.
 *
 * **Details**
 *
 * `model` answers where the model file is and fetches it first when it is not there. `start` starts the process that
 * cleans, which lives as long as the scope. `ended` waits until that process is gone.
 *
 * **Example** (Name the methods)
 *
 * ```ts
 * import type { ClearVoiceHost } from "./ClearVoice.program.js"
 * export const names: ReadonlyArray<keyof ClearVoiceHost<unknown>> = ["model", "start", "tell"]
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface ClearVoiceHost<Port> {
  readonly model: (
    onProgress: (received: number, total: number | null) => Effect.Effect<void>
  ) => Effect.Effect<string, Error>;
  readonly start: (
    model: string
  ) => Effect.Effect<{ readonly ended: Effect.Effect<void>; readonly sound: Port }, Error, Scope.Scope>;
  /** Tell the window how it stands. The port goes along with `Connected`. */
  readonly tell: (status: ClearVoiceStatus, sound?: Port) => Effect.Effect<void>;
}

/**
 * Serve one window that asked for Clear voice, until it is interrupted or something fails.
 *
 * **Example** (Serve a window)
 *
 * ```ts
 * import { serveClearVoice } from "./ClearVoice.program.js"
 * void serveClearVoice
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const serveClearVoice = <Port>(host: ClearVoiceHost<Port>): Effect.Effect<void> => {
  const failed = (problem: ClearVoiceProblem) => host.tell({ _tag: "Failed", problem });
  return Effect.gen(function* () {
    const model = yield* host
      .model((received, total) => host.tell({ _tag: "Fetching", received, total }))
      .pipe(Effect.mapError((): ClearVoiceProblem => "download"));
    const { ended, sound } = yield* host.start(model).pipe(Effect.mapError((): ClearVoiceProblem => "start"));
    yield* host.tell({ _tag: "Connected" }, sound);
    yield* ended;
    yield* failed("stopped");
  }).pipe(Effect.scoped, Effect.catch(failed));
};
