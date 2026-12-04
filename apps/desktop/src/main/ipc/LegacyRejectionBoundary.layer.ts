import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as S from "effect/Schema";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import { LegacyOwnerRejection } from "../lib/LegacyOwnerRejection.model.js";
import { observeLegacyRejection } from "../lib/LegacyRejection.driver.js";
import { MainFailure } from "../lib/MainFailure.errors.js";
import type { FailureKind } from "../../shared/Downloads.model.js";
import type { LegacyBoundary } from "../lib/LegacyRejection.driver.js";

/**
 * Observes only owner execution, before Completion and operation finalizers. Singleton owner defects retain
 * their exact thrown value; infrastructure and compound causes keep their own failure projection.
 *
 * **Example** (Observe an owner, without selecting a production handler)
 * ```ts
 * import { observeLegacyOwner } from "./LegacyRejectionBoundary.layer.js";
 * import * as Effect from "effect/Effect";
 * export const result = observeLegacyOwner({ operation: "getThumbnailPath", kind: "file",
 *   boundary: { channel: "thumbnail.getThumbnailPath", kind: "registrar" },
 *   body: () => Effect.succeed(null), diagnostic: () => {} });
 * ```
 * @category layers
 * @since 0.0.0
 */
export const observeLegacyOwner = Effect.fnUntraced(function* <A>({
  operation,
  kind,
  boundary,
  body,
  diagnostic,
}: {
  readonly operation: string;
  readonly kind: FailureKind;
  readonly boundary: typeof LegacyBoundary.Type;
  readonly body: () => Effect.Effect<A, MainFailure | LegacyOwnerRejection>;
  readonly diagnostic?: (prefix: string, value: unknown) => void;
}) {
  const exit = yield* Effect.exit(Effect.suspend(body));
  if (Exit.isSuccess(exit))
    return { _tag: "Success", value: exit.value } satisfies { readonly _tag: "Success"; readonly value: A };
  const reason = exit.cause.reasons[0];
  if (exit.cause.reasons.length !== 1 || reason === undefined) return yield* Effect.failCause(exit.cause);
  let original: unknown;
  let ownerOperation = operation;
  if (Cause.isDieReason(reason)) original = reason.defect;
  else if (Cause.isFailReason(reason)) {
    if (S.is(LegacyOwnerRejection)(reason.error) || S.is(MainFailure)(reason.error)) {
      original = reason.error.original;
      ownerOperation = reason.error.operation;
    } else return yield* Effect.failCause(exit.cause);
  } else return yield* Effect.failCause(exit.cause);
  const legacyRejection = observeLegacyRejection({
    boundary,
    original,
    ...(diagnostic === undefined ? {} : { diagnostic }),
  });
  const message =
    original instanceof Error
      ? original.message
      : legacyRejection._tag === "Text"
        ? legacyRejection.text
        : "Legacy handler rejection";
  return {
    _tag: "Failure",
    error: DownloadsFailure.make({ operation: ownerOperation, message, kind, legacyRejection }),
  } satisfies {
    readonly _tag: "Failure";
    readonly error: DownloadsFailure;
  };
});
