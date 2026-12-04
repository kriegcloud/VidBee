import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as S from "effect/Schema";
import { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import { tryLegacyHost, tryLegacySync } from "./LegacyRejection.driver.js";
import { MainFailure } from "./MainFailure.errors.js";
import { carry } from "./MediaFiles.driver.js";
import { Player } from "./Player.service.js";
import type { AppIconMenuState, PlayerAttachInput } from "../../shared/Downloads.model.js";
import type { PlayerPreparedResult } from "./Player.service.js";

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
  readonly generationOwner?: () => { readonly advance: () => number; readonly current: () => number };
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

const attempt = <A>(operation: string, run: () => A): Effect.Effect<A, LegacyOwnerRejection> =>
  tryLegacySync({ operation, body: run });

/**
 * Native player service. A detach during prepare still resolves the in-flight attach to its path.
 * Each attachment retains its borrowed generation owner when the process singleton is later replaced.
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
  const borrowGeneration = () => (host.generationOwner === undefined ? host.generation : host.generationOwner());
  const advanceGeneration = () => {
    const owner = borrowGeneration();
    return owner === undefined ? ++generation : owner.advance();
  };
  const detachGeneration = () => {
    advanceGeneration();
  };
  const attach = Effect.fnUntraced(function* (
    input: PlayerAttachInput
  ): Effect.fn.Return<PlayerPreparedResult, MainFailure | LegacyOwnerRejection> {
    const owner = yield* attempt("attach", borrowGeneration);
    const current = yield* attempt("attach", () => (owner === undefined ? ++generation : owner.advance()));
    if (!(yield* attempt("attach", () => host.exists(input.filePath)))) {
      const missing = yield* attempt("attach", () => new Error(`Media file is missing: ${input.filePath}`));
      return yield* carry("attach", missing);
    }
    if (yield* attempt("attach", () => host.nativeAudio(input.filePath))) {
      yield* attempt("attach", () => host.logInfo("Prepared in-page media:", "original", input.filePath));
      const result = yield* attempt("attach", () => ({ playablePath: input.filePath }));
      return result;
    }
    if (host.initialize !== undefined) yield* tryLegacyHost({ operation: "attach", body: host.initialize });
    const initializedPath =
      host.getPath === undefined ? yield* tryLegacyHost({ operation: "attach", body: () => host.ffmpegPath() }) : "";
    const currentGeneration = () => (owner === undefined ? generation : owner.current());
    const preparation = Effect.fnUntraced(function* () {
      const ffmpeg = host.getPath === undefined ? initializedPath : yield* attempt("attach", host.getPath);
      const filePath = yield* attempt("attach", () => input.filePath);
      const cacheDir = yield* attempt("attach", host.cacheDir);
      const value = yield* tryLegacyHost({ operation: "attach", body: () => host.prepare(ffmpeg, filePath, cacheDir) });
      if (current === (yield* attempt("attach", currentGeneration))) {
        yield* attempt("attach", () => host.logInfo("Prepared in-page media:", value.mode, value.playablePath));
      }
      return yield* attempt("attach", () => ({ playablePath: value.playablePath }));
    });
    const prepared = yield* Effect.exit(preparation());
    if (Exit.isFailure(prepared)) {
      const failure = Cause.squash(prepared.cause);
      yield* attempt("attach", () =>
        host.logWarn(
          "Failed to prepare in-page media:",
          input.filePath,
          S.is(MainFailure)(failure) || S.is(LegacyOwnerRejection)(failure) ? failure.original : failure
        )
      );
      return yield* Effect.failCause(prepared.cause);
    }
    return prepared.value;
  });
  return Layer.sync(Player, () =>
    Player.of({
      attach,
      detach: attempt("detach", detachGeneration),
      dispose: attempt("dispose", () => {
        advanceGeneration();
      }),
      syncIconMenu: Effect.fnUntraced(function* (
        state: AppIconMenuState
      ): Effect.fn.Return<void, MainFailure | LegacyOwnerRejection> {
        yield* attempt("syncIconMenu", () => host.syncIconMenu(state));
      }),
    })
  );
};
