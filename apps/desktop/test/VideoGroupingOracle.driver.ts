import * as Effect from "effect/Effect";
import { carry } from "../src/main/lib/MediaFiles.driver.js";

/**
 * Observes the immutable base's Promise at the test I/O boundary. The supplied
 * operation runs the original algorithm; this driver contains no grouping logic.
 *
 * **Example** (Observe a legacy grouping result)
 *
 * ```ts
 * import { observeBaseGrouping } from "./VideoGroupingOracle.driver.js"
 * export const observed = observeBaseGrouping(() => Promise.resolve("/video/video.mp4"))
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const observeBaseGrouping = Effect.fn("VideoLibraryOracle.observe")((run: () => Promise<string>) =>
  Effect.tryPromise({ try: run, catch: (error) => carry("base", error) })
);
