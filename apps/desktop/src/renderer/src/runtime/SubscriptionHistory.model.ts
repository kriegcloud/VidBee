import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import type { DeliveryError } from "../transport/DocumentDelivery.errors.js";

/** One history lookup. `publish` is false when cleanup ran during this call.
 *
 * **Example** (Ignore a late history publication)
 *
 * ```ts
 * import type { SubscriptionHistoryRead } from "./SubscriptionHistory.model.js"
 * export const visible = (read: SubscriptionHistoryRead) => (read.publish ? read.value : undefined)
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SubscriptionHistoryRead {
  readonly publish: boolean;
  readonly value: string | null;
}

/** Mount-scoped history cache. Success, missing and failure stay for the mount.
 * Cleanup drops late publication and leaves the completed request in place.
 *
 * **Example** (Read a cached history status)
 *
 * ```ts
 * import { makeSubscriptionHistory } from "./SubscriptionHistory.model.js"
 * import * as Effect from "effect/Effect"
 * export const once = makeSubscriptionHistory().lookup({ id: "download", read: Effect.succeed("done") })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const makeSubscriptionHistory = () => {
  let generation = 0;
  let entries = HashMap.empty<string, Deferred.Deferred<string | null>>();
  const remember = Effect.fn("Subscriptions.remember")(function* (input: {
    readonly id: string;
    readonly read: Effect.Effect<string | null, DeliveryError>;
  }) {
    const existing = HashMap.get(entries, input.id);
    const captured = generation;
    if (existing._tag === "Some") {
      return yield* Deferred.await(existing.value).pipe(
        Effect.map((value): SubscriptionHistoryRead => ({ value, publish: captured === generation }))
      );
    }
    const slot = Deferred.makeUnsafe<string | null>();
    entries = HashMap.set(entries, input.id, slot);
    return yield* input.read.pipe(
      Effect.catchCauseIf(
        (cause) => Cause.hasInterruptsOnly(cause) === false,
        (cause) =>
          Effect.logError("Failed to fetch download history entry:", Cause.squash(cause)).pipe(
            Effect.as<string | null>(null)
          )
      ),
      Effect.tap((value) => Deferred.succeed(slot, value)),
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          const current = HashMap.get(entries, input.id);
          if (current._tag === "Some" && current.value === slot) entries = HashMap.remove(entries, input.id);
        })
      ),
      Effect.map((value): SubscriptionHistoryRead => ({ value, publish: captured === generation }))
    );
  });
  return {
    /** Share one request per download id. A second lookup waits on the first result. */
    lookup: Effect.fn("Subscriptions.history")(function* (input: {
      readonly id: string;
      readonly read: Effect.Effect<string | null, DeliveryError>;
    }) {
      return yield* remember(input);
    }),
    /** Suppress publication of lookups already in flight. Do not abort or evict them. */
    cleanup: () => {
      generation += 1;
    },
    /** Completed and in-flight request count. Cleanup does not change it. */
    size: () => HashMap.size(entries),
  };
};

/** Live download status wins when it is visible. A falsy live status stays hidden.
 * A missing live record may use a truthy cached history status. A cached null stays hidden.
 *
 * **Example** (Prefer the live status)
 *
 * ```ts
 * import { preferLiveStatus } from "./SubscriptionHistory.model.js"
 * preferLiveStatus({ live: "active", cached: "done" }) // => "active"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const preferLiveStatus = ({
  live,
  cached,
}: {
  readonly live: string | undefined;
  readonly cached: string | null | undefined;
}): string | undefined => {
  if (live !== undefined) return live.length > 0 ? live : undefined;
  if (cached === undefined || cached === null || cached.length === 0) return undefined;
  return cached;
};
