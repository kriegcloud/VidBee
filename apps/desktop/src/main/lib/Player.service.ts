import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { AppIconMenuState, PlayerAttachInput, PlayerAttachResult } from "../../shared/Downloads.model.js";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/Player.service");

/**
 * Internal attachment projection, using the existing schema constructor shape before wire validation.
 * @category type-level
 * @since 0.0.0
 */
export type PlayerPreparedResult = (typeof PlayerAttachResult)["~type.make.in"];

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
    readonly attach: (
      input: PlayerAttachInput
    ) => Effect.Effect<PlayerPreparedResult, MainFailure | LegacyOwnerRejection>;
    readonly detach: Effect.Effect<void, MainFailure | LegacyOwnerRejection>;
    readonly dispose: Effect.Effect<void, MainFailure | LegacyOwnerRejection>;
    readonly syncIconMenu: (state: AppIconMenuState) => Effect.Effect<void, MainFailure | LegacyOwnerRejection>;
  }
>()($I`Player`) {}
