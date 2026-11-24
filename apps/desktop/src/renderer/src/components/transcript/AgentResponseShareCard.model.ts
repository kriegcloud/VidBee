import { LiteralKit } from "@vidbee/schema/LiteralKit";
import type { ShareCardPayload } from "../../../../shared/types/share-card.js";

/**
 * Share poster kinds routed by the hidden capture page.
 *
 * **Example** (Accept caption posters)
 *
 * ```ts
 * import { ShareCardKind } from "./AgentResponseShareCard.model.js";
 * import * as S from "effect/Schema";
 * import * as Result from "effect/Result";
 * export const decoded = S.decodeResult(ShareCardKind)("caption");
 * Result.isSuccess(decoded); // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ShareCardKind = LiteralKit(["caption", "prompt"]);

/**
 * Whether the payload should use the caption poster chrome.
 *
 * **Example** (Route caption payloads)
 *
 * ```ts
 * import { isCaptionSharePayload } from "./AgentResponseShareCard.model.js";
 * isCaptionSharePayload({
 *   kind: "caption",
 *   quote: { quote: "line", before: "", after: "", startMs: 0, endMs: 0 },
 *   tagline: "VidBee",
 * }); // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isCaptionSharePayload = (
  payload: ShareCardPayload
): payload is Extract<ShareCardPayload, { readonly kind: "caption" }> => payload.kind === "caption";
