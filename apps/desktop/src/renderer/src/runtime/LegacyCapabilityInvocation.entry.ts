import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type { DownloadsFailure } from "../../../shared/Downloads.model.js";
import type { Cut } from "../transport/DocumentDelivery.model.js";
import type { makeRendererDocumentOwner } from "./RendererInvocation.entry.js";

type Reply<A> = {
  readonly exit:
    | { readonly _tag: "Success"; readonly value: A }
    | { readonly _tag: "Failure"; readonly error: DownloadsFailure };
  readonly cuts: ReadonlyArray<Cut>;
};
type Invocation<A, E> = {
  readonly document: ReturnType<typeof makeRendererDocumentOwner>;
  readonly channel: string;
  readonly call: () => Effect.Effect<Reply<A>, E>;
};

/**
 * Runs a positional compatibility call in the existing document owner, with abandonment selected before acceptance.
 * Completion failures wait for all cuts. Local payload construction occurs inside the returned Promise's Effect.suspend.
 * Legacy signatures omit Electron's possible undefined failure result; the implementation retains that runtime behavior.
 *
 * **Example** (Supply a typed call and the actual document owner)
 * ```ts
 * import { invokeLegacyCapability } from "./LegacyCapabilityInvocation.entry.js";
 * export const invoke = invokeLegacyCapability;
 * ```
 * @category runtime
 * @since 0.0.0
 */
export function invokeLegacyCapability<A, E>(options: Invocation<A, E>): Promise<A>;
/**
 * Implements the positional Promise bridge while retaining Electron's absent-result outcome.
 *
 * **Example** (Use the typed positional invocation)
 * ```ts
 * import { invokeLegacyCapability } from "./LegacyCapabilityInvocation.entry.js";
 * export const positional = invokeLegacyCapability;
 * ```
 * @category runtime
 * @since 0.0.0
 */
export function invokeLegacyCapability<A, E>({ document, channel, call }: Invocation<A, E>): Promise<A | undefined> {
  const result = Promise.withResolvers<A | undefined>();
  const prefix = `Error invoking remote method '${channel}': `;
  const effect = Effect.fnUntraced(function* () {
    const reply = yield* Effect.suspend(call);
    yield* document.delivery.awaitCuts(reply.cuts);
    if (reply.exit._tag === "Success") return reply.exit.value;
    const observation = reply.exit.error.legacyRejection;
    if (observation === undefined) return yield* reply.exit.error;
    if (observation._tag === "AbsentResult") return undefined;
    if (observation._tag === "SerializationFailed") {
      yield* document.fallbackTask;
      return yield* Effect.die(new Error(`${prefix}reply was never sent`));
    }
    return yield* Effect.die(new Error(`${prefix}${observation.text}`));
  });
  document.invoke({
    departurePolicy: "AbandonLegacyInvoke",
    effect: effect(),
    settle: (exit) => {
      if (Exit.isSuccess(exit)) result.resolve(exit.value);
      else {
        const reason = exit.cause.reasons[0];
        result.reject(
          exit.cause.reasons.length === 1 && reason !== undefined
            ? Cause.isFailReason(reason)
              ? reason.error
              : Cause.isDieReason(reason)
                ? reason.defect
                : Cause.squash(exit.cause)
            : Cause.squash(exit.cause)
        );
      }
    },
  });
  return result.promise;
}
