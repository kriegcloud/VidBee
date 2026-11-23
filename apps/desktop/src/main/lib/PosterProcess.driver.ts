import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import { carry, tryHost } from "./MediaFiles.driver.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * One poster render attempt. Timeout and exit status stay on this call.
 *
 * @category models
 * @since 0.0.0
 */
export interface PosterProcess {
  readonly run: (binary: string, args: ReadonlyArray<string>, timeoutMs: number) => Promise<number>;
}

const runPosterBody = (
  process: PosterProcess,
  binary: string,
  args: ReadonlyArray<string>,
  timeoutMs: number
): Effect.Effect<void, MainFailure> =>
  Effect.flatMap(
    tryHost("poster", () => process.run(binary, args, timeoutMs)),
    (code) => {
      if (code === 0) return Effect.void;
      const original = Object.assign(new Error(`ffmpeg exited ${code}`), { code });
      return Effect.fail(carry("poster", original));
    }
  );

/**
 * Runs ffmpeg for one poster seek. A non-zero exit is carried as that error object.
 *
 * **Example** (The driver names its effect helper)
 *
 * ```ts
 * import { runPoster } from "./PosterProcess.driver.js"
 * runPoster.name === "runPoster"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const runPoster: {
  (
    binary: string,
    args: ReadonlyArray<string>,
    timeoutMs: number
  ): (process: PosterProcess) => Effect.Effect<void, MainFailure>;
  (
    process: PosterProcess,
    binary: string,
    args: ReadonlyArray<string>,
    timeoutMs: number
  ): Effect.Effect<void, MainFailure>;
} = Object.defineProperty(dual(4, runPosterBody), "name", { value: "runPoster" });
