import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { PlayerAttachResult } from "../../shared/Downloads.model.js";
import { MainFailure } from "./MainFailure.errors.js";
import { carry, tryHost } from "./MediaFiles.driver.js";
import { Player } from "./Player.service.js";
import type { AppIconMenuState, PlayerAttachInput } from "../../shared/Downloads.model.js";

/**
 * Player host. Detach and dispose advance the generation and leave an in-flight prepare running.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayerHostPort {
  readonly cacheDir: () => string;
  readonly exists: (filePath: string) => boolean;
  readonly ffmpegPath: () => Promise<string>;
  readonly generation?: { readonly advance: () => number; readonly current: () => number };
  readonly getPath?: () => string;
  readonly initialize?: () => Promise<unknown>;
  readonly logInfo: (message: string, mode: string, playablePath: string) => void;
  readonly logWarn: (message: string, filePath: string, error: unknown) => void;
  readonly nativeAudio: (filePath: string) => boolean;
  readonly prepare: (
    ffmpegPath: string,
    filePath: string,
    cacheDir: string
  ) => Promise<{ readonly mode: string; readonly playablePath: string }>;
  readonly syncIconMenu: (state: AppIconMenuState) => void;
}

const attempt = <A>(operation: string, run: () => A): Effect.Effect<A, MainFailure> =>
  Effect.try({ try: run, catch: (original) => carry(operation, original) });

const decodeResult = (value: { readonly playablePath: string }): Effect.Effect<PlayerAttachResult, MainFailure> => {
  const decoded = S.decodeResult(PlayerAttachResult)(value);
  return Result.isSuccess(decoded) ? Effect.succeed(decoded.success) : Effect.fail(carry("attach", decoded.failure));
};

/**
 * Native player service. A detach during prepare still resolves the in-flight attach to its path.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./Player.layer.js"
 * import * as Layer from "effect/Layer"
 * const host = {
 *   exists: () => true,
 *   nativeAudio: () => true,
 *   cacheDir: () => "/fixture/preview",
 *   ffmpegPath: () => Promise.resolve("ffmpeg"),
 *   prepare: () => Promise.resolve({ mode: "original", playablePath: "/clip.mp4" }),
 *   logInfo: () => undefined,
 *   logWarn: () => undefined,
 *   syncIconMenu: () => undefined,
 * }
 * Layer.isLayer(layer(host)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (host: PlayerHostPort) => {
  let generation = 0;
  const advanceGeneration = () => (host.generation === undefined ? ++generation : host.generation.advance());
  const currentGeneration = () => (host.generation === undefined ? generation : host.generation.current());
  const detachGeneration = () => {
    advanceGeneration();
  };
  const attach = Effect.fnUntraced(function* (
    input: PlayerAttachInput
  ): Effect.fn.Return<PlayerAttachResult, MainFailure> {
    const current = yield* attempt("attach", advanceGeneration);
    if (!(yield* attempt("attach", () => host.exists(input.filePath)))) {
      return yield* carry("attach", new Error(`Media file is missing: ${input.filePath}`));
    }
    if (yield* attempt("attach", () => host.nativeAudio(input.filePath))) {
      yield* attempt("attach", () => host.logInfo("Prepared in-page media:", "original", input.filePath));
      return yield* decodeResult({ playablePath: input.filePath });
    }
    if (host.initialize !== undefined) yield* tryHost("attach", host.initialize);
    const initializedPath = host.getPath === undefined ? yield* tryHost("attach", () => host.ffmpegPath()) : "";
    const preparation = Effect.fnUntraced(function* () {
      const ffmpeg = host.getPath === undefined ? initializedPath : yield* attempt("attach", host.getPath);
      const cacheDir = yield* attempt("attach", host.cacheDir);
      const value = yield* tryHost("attach", () => host.prepare(ffmpeg, input.filePath, cacheDir));
      if (current === (yield* attempt("attach", currentGeneration))) {
        yield* attempt("attach", () => host.logInfo("Prepared in-page media:", value.mode, value.playablePath));
      }
      return value;
    });
    const prepared = yield* Effect.exit(preparation());
    if (Exit.isFailure(prepared)) {
      const failure = Cause.squash(prepared.cause);
      yield* attempt("attach", () =>
        host.logWarn(
          "Failed to prepare in-page media:",
          input.filePath,
          S.is(MainFailure)(failure) ? failure.original : failure
        )
      );
      return yield* Effect.failCause(prepared.cause);
    }
    return yield* decodeResult({ playablePath: prepared.value.playablePath });
  });
  return Layer.sync(Player, () =>
    Player.of({
      attach,
      detach: attempt("detach", detachGeneration),
      dispose: attempt("dispose", () => {
        advanceGeneration();
      }),
      syncIconMenu: Effect.fnUntraced(function* (state: AppIconMenuState): Effect.fn.Return<void, MainFailure> {
        yield* attempt("syncIconMenu", () => host.syncIconMenu(state));
      }),
    })
  );
};
