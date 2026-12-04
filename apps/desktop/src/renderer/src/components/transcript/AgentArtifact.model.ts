import { dual } from "effect/Function";
import * as Str from "effect/String";

interface AgentArtifactRef {
  readonly id: string;
  readonly threadId: string;
}

const agentArtifactUrlBody = (artifact: AgentArtifactRef, poster: boolean): string =>
  `agent-artifact://${artifact.threadId}/${artifact.id}${poster ? "?poster=1" : ""}`;

/**
 * Pipeable artifact URL builder for renderer documentation and composition.
 *
 * **Example** (Request the poster frame)
 *
 * ```ts
 * import { agentArtifactUrl } from "./AgentArtifact.model.js";
 * agentArtifactUrl({ threadId: "t", id: "a" }, true);
 * // => "agent-artifact://t/a?poster=1"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const agentArtifactUrl: {
  (artifact: AgentArtifactRef, poster: boolean): string;
  (poster: boolean): (artifact: AgentArtifactRef) => string;
} = dual(2, agentArtifactUrlBody);

/**
 * Format a source timestamp without losing its connection to the full video timeline.
 *
 * **Example** (Pad single-digit seconds)
 *
 * ```ts
 * import { agentArtifactClock } from "./AgentArtifact.model.js";
 * agentArtifactClock(62); // => "1:02"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const agentArtifactClock = (seconds: number): string => {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${Str.padStart(2, "0")(String(whole % 60))}`;
};
