import { dual } from "effect/Function";
import type { ShareCaptureReadyMessage, ShareImageLayout } from "../../../shared/types/share-card.js";

/**
 * Build the ready message sent after layout settles on the hidden capture page.
 *
 * **Example** (Ceil measured dimensions)
 *
 * ```ts
 * import { buildShareCaptureReady } from "./ShareCapture.program.js";
 * buildShareCaptureReady({ requestId: 1, width: 540.2, height: 800.9 });
 * // => { requestId: 1, width: 541, height: 801 }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildShareCaptureReady: (input: {
  readonly requestId: number;
  readonly width: number;
  readonly height: number;
  readonly layout?: ShareImageLayout;
}) => ShareCaptureReadyMessage = (input: {
  readonly requestId: number;
  readonly width: number;
  readonly height: number;
  readonly layout?: ShareImageLayout;
}): ShareCaptureReadyMessage => ({
  requestId: input.requestId,
  width: Math.ceil(input.width),
  height: Math.ceil(input.height),
  ...(input.layout === undefined ? {} : { layout: input.layout }),
});

/**
 * Whether the capture page should wait for a painted card.
 *
 * **Example** (Idle until a payload arrives)
 *
 * ```ts
 * import { shouldCaptureCard } from "./ShareCapture.program.js";
 * shouldCaptureCard(null, null); // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldCaptureCard: {
  (requestId: number | null, payload: unknown): boolean;
  (payload: unknown): (requestId: number | null) => boolean;
} = dual(2, (requestId: number | null, payload: unknown): boolean => requestId != null && payload != null);
