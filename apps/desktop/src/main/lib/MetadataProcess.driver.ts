import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tryHost } from "./MediaFiles.driver.js";
import { MetadataProcess } from "./MetadataProcess.service.js";
import { MetadataProcessHost } from "./MetadataProcessHost.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

const compose = Effect.fn("MetadataProcess.compose")(function* () {
  const host = yield* MetadataProcessHost;
  return MetadataProcess.of({
    run: Effect.fn("MetadataProcess.run")(function* (
      executable: string,
      args: readonly string[],
      signal?: AbortSignal
    ): Effect.fn.Return<string, MainFailure> {
      return yield* tryHost("MetadataProcess.run", () => host.run(executable, args, signal));
    }),
  });
});

/**
 * Metadata child-process driver over the injected legacy host (ProcessSpec).
 *
 * **Example** (Compose the metadata process service)
 *
 * ```ts
 * import { layer } from "./MetadataProcess.driver.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(layer) === true;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(MetadataProcess, compose().pipe(Effect.withSpan("MetadataProcess.compose")));
