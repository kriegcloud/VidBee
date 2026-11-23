import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { PlayerAttachResult } from "../../shared/Downloads.model.js";
import { carry, tryHost } from "./MediaFiles.driver.js";
import { Player } from "./Player.service.js";
import type { AppIconMenuState, PlayerAttachInput } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Player host port. Detach and dispose do not cancel an in-flight prepare by themselves.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayerHostPort {
  readonly attach: (filePath: string) => Promise<{ readonly playablePath: string }>;
  readonly detach: () => Promise<void>;
  readonly dispose: () => Promise<void>;
  readonly syncIconMenu: (state: AppIconMenuState) => void;
}

const decodeResult = (value: { readonly playablePath: string }): Effect.Effect<PlayerAttachResult, MainFailure> => {
  const decoded = S.decodeResult(PlayerAttachResult)(value);
  return Result.isSuccess(decoded) ? Effect.succeed(decoded.success) : Effect.fail(carry("attach", decoded.failure));
};

/**
 * Native player service. A missing file keeps the host error object.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./Player.layer.js"
 * import * as Layer from "effect/Layer"
 * const host = { attach: () => Promise.resolve({ playablePath: "a" }), detach: () => Promise.resolve(), dispose: () => Promise.resolve(), syncIconMenu: () => undefined }
 * Layer.isLayer(layer(host)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (host: PlayerHostPort) =>
  Layer.sync(Player, () =>
    Player.of({
      attach: Effect.fn("Player.attach")(function* (
        input: PlayerAttachInput
      ): Effect.fn.Return<PlayerAttachResult, MainFailure> {
        const attached = yield* tryHost("attach", () => host.attach(input.filePath));
        return yield* decodeResult(attached);
      }),
      detach: tryHost("detach", () => host.detach()),
      dispose: tryHost("dispose", () => host.dispose()),
      syncIconMenu: Effect.fn("Player.syncIconMenu")(function* (
        state: AppIconMenuState
      ): Effect.fn.Return<void, MainFailure> {
        host.syncIconMenu(state);
      }),
    })
  );
