import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { carry, tryHost } from "./MediaFiles.driver.js";
import { PlayableMedia, PreparedMedia } from "./PlayableMedia.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Probe and prepare ports. Preparation receives the cache directory separately from the source path.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayableHost {
  readonly prepare: (ffmpegPath: string, filePath: string, cacheDir: string) => Promise<PreparedMedia>;
  readonly probe: (ffprobePath: string, filePath: string) => Promise<PreparedMedia>;
}

const decodePrepared = (value: PreparedMedia): Effect.Effect<PreparedMedia, MainFailure> => {
  const decoded = S.decodeResult(PreparedMedia)(value);
  return Result.isSuccess(decoded) ? Effect.succeed(decoded.success) : Effect.fail(carry("prepare", decoded.failure));
};

/**
 * Playable media service. Host failures keep the thrown value.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./PlayableMedia.layer.js"
 * import * as Layer from "effect/Layer"
 * const host = { probe: () => Promise.resolve({ playablePath: "a", mode: "original" as const }), prepare: () => Promise.resolve({ playablePath: "a", mode: "original" as const }) }
 * Layer.isLayer(layer(host)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (host: PlayableHost) =>
  Layer.sync(PlayableMedia, () =>
    PlayableMedia.of({
      probe: Effect.fn("PlayableMedia.probe")(function* (
        ffprobePath: string,
        filePath: string
      ): Effect.fn.Return<PreparedMedia, MainFailure> {
        const probed = yield* tryHost("probe", () => host.probe(ffprobePath, filePath));
        return yield* decodePrepared(probed);
      }),
      prepare: Effect.fn("PlayableMedia.prepare")(function* (
        ffmpegPath: string,
        filePath: string,
        cacheDir: string
      ): Effect.fn.Return<PreparedMedia, MainFailure> {
        const prepared = yield* tryHost("prepare", () => host.prepare(ffmpegPath, filePath, cacheDir));
        return yield* decodePrepared(prepared);
      }),
    })
  );
