import { dual } from "effect/Function";
import { tryHost } from "./MediaFiles.driver.js";
import type * as Effect from "effect/Effect";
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
): Effect.Effect<number, MainFailure> => tryHost("poster", () => process.run(binary, args, timeoutMs));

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
  ): (process: PosterProcess) => Effect.Effect<number, MainFailure>;
  (
    process: PosterProcess,
    binary: string,
    args: ReadonlyArray<string>,
    timeoutMs: number
  ): Effect.Effect<number, MainFailure>;
} = Object.defineProperty(dual(4, runPosterBody), "name", { value: "runPoster" });
