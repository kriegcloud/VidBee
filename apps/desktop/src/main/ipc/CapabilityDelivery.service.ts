import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { ShareReady } from "../../shared/Downloads.model.js";
import type { MainFailure } from "../lib/MainFailure.errors.js";
import type { CardCommand, MermaidCommand, PlayerCommand } from "./CapabilityDelivery.model.js";

/**
 * Borrows playback commands from the existing application event owner.
 * **Example** (Read the player delivery service)
 * ```ts
 * import { PlayerDelivery } from "./CapabilityDelivery.service.js";
 * void PlayerDelivery;
 * ```
 * @category services
 * @since 0.0.0
 */
export class PlayerDelivery extends Context.Service<
  PlayerDelivery,
  {
    readonly listen: (document: string, receive: (command: PlayerCommand) => void) => () => void;
  }
>()("vidbee/main/ipc/CapabilityDelivery.service/PlayerDelivery") {}
/**
 * Borrows hidden-document commands and readiness from the single capture owner.
 * The authenticated document is supplied by the server, never by a payload.
 * **Example** (Read the capture delivery service)
 * ```ts
 * import { CaptureDelivery } from "./CapabilityDelivery.service.js";
 * void CaptureDelivery;
 * ```
 * @category services
 * @since 0.0.0
 */
export class CaptureDelivery extends Context.Service<
  CaptureDelivery,
  {
    readonly listenCard: (document: string, receive: (command: CardCommand) => void) => () => void;
    readonly listenMermaid: (document: string, receive: (command: MermaidCommand) => void) => () => void;
    readonly ready: (document: string, message: ShareReady) => Effect.Effect<void, MainFailure>;
  }
>()("vidbee/main/ipc/CapabilityDelivery.service/CaptureDelivery") {}
