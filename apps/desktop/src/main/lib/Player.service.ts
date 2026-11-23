import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { AppIconMenuState, PlayerAttachInput, PlayerAttachResult } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/Player.service");

/**
 * Native player attachment. Disposal is separate from detach, and neither cancels an in-flight prepare by itself.
 *
 * **Example** (Read the player contract)
 *
 * ```ts
 * import { Player } from "./Player.service.js"
 * void Player
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class Player extends Context.Service<
  Player,
  {
    readonly attach: (input: PlayerAttachInput) => Effect.Effect<PlayerAttachResult, MainFailure>;
    readonly detach: Effect.Effect<void, MainFailure>;
    readonly dispose: Effect.Effect<void, MainFailure>;
    readonly syncIconMenu: (state: AppIconMenuState) => Effect.Effect<void, MainFailure>;
  }
>()($I`Player`) {}
