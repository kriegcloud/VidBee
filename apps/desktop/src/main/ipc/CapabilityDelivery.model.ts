import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";
import { MermaidPayload, SharePayload } from "../../shared/Downloads.model.js";

/**
 * Live player commands, without initial replay.
 * **Example** (Read a command)
 * ```ts
 * import { PlayerCommand } from "./CapabilityDelivery.model.js";
 * PlayerCommand;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const PlayerCommand = LiteralKit(["next", "previous", "toggle"]);
/**
 * A command in the player stream.
 * @category type-level
 * @since 0.0.0
 */
export type PlayerCommand = typeof PlayerCommand.Type;
/**
 * A card command sent by the existing capture owner.
 * **Example** (Read the card boundary)
 * ```ts
 * import { CardCommand } from "./CapabilityDelivery.model.js";
 * CardCommand;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const CardCommand = S.Struct({ requestId: S.Finite, payload: SharePayload });
/**
 * A card command value.
 * @category type-level
 * @since 0.0.0
 */
export type CardCommand = typeof CardCommand.Type;
/**
 * A Mermaid command sent by the existing capture owner.
 * **Example** (Read the Mermaid boundary)
 * ```ts
 * import { MermaidCommand } from "./CapabilityDelivery.model.js";
 * MermaidCommand;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const MermaidCommand = S.Struct({ requestId: S.Finite, payload: MermaidPayload });
/**
 * A Mermaid command value.
 * @category type-level
 * @since 0.0.0
 */
export type MermaidCommand = typeof MermaidCommand.Type;
