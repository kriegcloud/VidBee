import * as P from "effect/Predicate";
import { TranscriptOperationError } from "../../shared/Transcript.errors.js";
import type { OriginalFailure } from "./OriginalFailure.errors.js";

/**
 * Main-only transcript operations share the foundation's original-value carrier.
 *
 * @category errors
 * @since 0.0.0
 */
export type MainFailure = OriginalFailure;

/**
 * Map the original failure once at the RPC completion boundary.
 *
 * **Example** (Keep the public error code)
 *
 * ```ts
 * import { toTranscriptOperationError } from "./DesktopTranscript.errors.js"
 * import { OriginalFailure } from "./OriginalFailure.errors.js"
 * const original = Object.assign(new Error("failed to read"), { code: "EIO" })
 * const failure = OriginalFailure.make({ original, operation: "GetDetail", legacyMessage: original.message })
 * toTranscriptOperationError(failure).code // => "EIO"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const toTranscriptOperationError = ({ operation, original, legacyMessage }: MainFailure) => {
  const legacyName = P.hasProperty(original, "name") && P.isString(original.name) ? original.name : "Error";
  const code = P.hasProperty(original, "code") && P.isString(original.code) ? { code: original.code } : {};
  return TranscriptOperationError.make({ operation, legacyName, message: legacyMessage, ...code });
};
