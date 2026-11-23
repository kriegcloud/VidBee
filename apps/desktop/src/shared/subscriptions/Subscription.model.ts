import * as S from "effect/Schema";
import { DesktopLegacyMutation } from "../../renderer/src/transport/census/Subscription.model.js";

// Reuse the sole production declarations; frozen source mutation operators retain their original targets.
export * from "../../renderer/src/transport/census/Subscription.model.js";

/** Checks populated main-only projections on their type side without cloning, decoding wire fields or rereading storage.
 *
 * **Example** (Reject a missing projection)
 * ```ts
 * import { isDesktopLegacyMutation } from "./Subscription.model.js"
 * isDesktopLegacyMutation(undefined) // => false
 * ```
 * @category guards
 * @since 0.0.0
 */
export const isDesktopLegacyMutation = S.is(S.toType(DesktopLegacyMutation));
