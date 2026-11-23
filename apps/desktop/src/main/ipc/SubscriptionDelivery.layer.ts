import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import { SubscriptionOperationError } from "../../renderer/src/transport/census/Subscription.errors.js";
import { DesktopSubscription, DesktopSubscriptionMutation } from "../../shared/subscriptions/Subscription.model.js";
import { SubscriptionRpcs } from "../../shared/subscriptions/Subscription.rpc.js";
import { DesktopSubscriptions } from "../lib/DesktopSubscriptions.service.js";
import { SubscriptionDelivery } from "./SubscriptionDelivery.service.js";
import type { Cut } from "../../renderer/src/transport/DocumentDelivery.model.js";
import type { DesktopLegacyMutation, DesktopSubscriptionList } from "../../shared/subscriptions/Subscription.model.js";
import type { makeSubscriptions } from "./DocumentSubscriptions.service.js";

type Documents = ReturnType<typeof makeSubscriptions>;

const operationError = (error: { readonly legacyMessage: string; readonly operation: string }) =>
  SubscriptionOperationError.make({ operation: error.operation, legacyMessage: error.legacyMessage });

const complete = <A, E>(outcome: Result.Result<A, E>, cuts: ReadonlyArray<Cut>) => ({
  exit: Result.isSuccess(outcome)
    ? { _tag: "Success" as const, value: outcome.success }
    : { _tag: "Failure" as const, error: outcome.failure },
  cuts,
});

const rejected = (operation: string) =>
  SubscriptionOperationError.make({
    operation,
    legacyMessage: "Subscription result is not a desktop subscription",
  });

/** RPC handlers that bind foundation registrations and call the shared desktop operations.
 *
 * **Example** (Build the subscription delivery layer)
 *
 * ```ts
 * import type { SubscriptionDeliveryOptions } from "./SubscriptionDelivery.layer.js"
 * import { subscriptionDeliveryLayer } from "./SubscriptionDelivery.layer.js"
 * export const handlersFor = (options: SubscriptionDeliveryOptions) => subscriptionDeliveryLayer(options)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export interface SubscriptionDeliveryOptions {
  readonly documents: Documents;
  readonly install?: (
    publish: (value: DesktopSubscriptionList) => void,
    ownRelease: (release: () => void) => void
  ) => void;
}

/** Bind subscription tokens, capture cuts, and narrow typed results only after the operation.
 *
 * **Example** (Use the delivery layer)
 *
 * ```ts
 * import { subscriptionDeliveryLayer } from "./SubscriptionDelivery.layer.js"
 * export const layer = subscriptionDeliveryLayer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const subscriptionDeliveryLayer = (options: SubscriptionDeliveryOptions) => {
  const documents = options.documents;
  const service = Layer.succeed(
    SubscriptionDelivery,
    SubscriptionDelivery.of({
      requireSubscriptions: Effect.fn("SubscriptionDelivery.requireSubscriptions")((token) =>
        documents.requireActive(token).pipe(Effect.asVoid)
      ),
      requireQueue: Effect.fn("SubscriptionDelivery.requireQueue")((tokens) =>
        documents.bind([tokens.subscriptions, tokens.downloads])
      ),
    })
  );
  const handlers = SubscriptionRpcs.toLayer(
    Effect.gen(function* () {
      const desktop = yield* DesktopSubscriptions;
      const narrowCreated = Effect.fn("SubscriptionDelivery.narrowCreated")(function* (value: DesktopLegacyMutation) {
        if (S.is(S.toType(DesktopSubscription))(value)) return value;
        return yield* rejected("create");
      });
      const narrowUpdated = Effect.fn("SubscriptionDelivery.narrowUpdated")(function* (value: DesktopLegacyMutation) {
        if (S.is(S.toType(DesktopSubscriptionMutation))(value)) return value;
        return yield* rejected("update");
      });
      return {
        "Subscriptions.List": Effect.fn("Subscriptions.List")(function* ({ token }) {
          yield* documents.requireActive(token);
          const outcome = yield* desktop.list.pipe(Effect.mapError(operationError), Effect.result);
          return complete(outcome, []);
        }),
        "Subscriptions.Resolve": Effect.fn("Subscriptions.Resolve")(function* ({ url }) {
          const outcome = yield* desktop.resolve(url).pipe(Effect.mapError(operationError), Effect.result);
          return complete(outcome, []);
        }),
        "Subscriptions.Create": Effect.fn("Subscriptions.Create")(function* ({ delivery, input }) {
          const bound = yield* documents.bind([delivery.subscriptions, delivery.downloads]);
          const outcome = yield* Effect.result(
            Effect.gen(function* () {
              const broad = yield* desktop.create(input).pipe(Effect.mapError(operationError));
              return yield* narrowCreated(broad);
            })
          );
          const cuts = yield* bound.capture;
          return complete(outcome, cuts);
        }),
        "Subscriptions.Update": Effect.fn("Subscriptions.Update")(function* ({ delivery, id, updates }) {
          const bound = yield* documents.bind([delivery.subscriptions]);
          const outcome = yield* Effect.result(
            Effect.gen(function* () {
              const broad = yield* desktop.update(id, updates).pipe(Effect.mapError(operationError));
              if (broad === undefined) return undefined;
              return yield* narrowUpdated(broad);
            })
          );
          const cuts = yield* bound.capture;
          return complete(outcome, cuts);
        }),
        "Subscriptions.Remove": Effect.fn("Subscriptions.Remove")(function* ({ delivery, id }) {
          const bound = yield* documents.bind([delivery.subscriptions, delivery.downloads]);
          const outcome = yield* desktop.remove(id).pipe(Effect.mapError(operationError), Effect.result);
          const cuts = yield* bound.capture;
          return complete(outcome, cuts);
        }),
        "Subscriptions.Refresh": Effect.fn("Subscriptions.Refresh")(function* ({ delivery, id }) {
          const bound = yield* documents.bind([delivery.subscriptions, delivery.downloads]);
          const outcome = yield* desktop.refresh(id).pipe(Effect.mapError(operationError), Effect.result);
          const cuts = yield* bound.capture;
          return complete(outcome, cuts);
        }),
        "Subscriptions.QueueItem": Effect.fn("Subscriptions.QueueItem")(function* ({ delivery, id, itemId }) {
          const bound = yield* documents.bind([delivery.subscriptions, delivery.downloads]);
          const outcome = yield* desktop.queueItem(id, itemId).pipe(Effect.mapError(operationError), Effect.result);
          const cuts = yield* bound.capture;
          return complete(outcome, cuts);
        }),
        "Subscriptions.Changes": () =>
          Stream.unwrap(
            Effect.gen(function* () {
              let released = false;
              let publish: (value: DesktopSubscriptionList) => void = () => undefined;
              const registration = yield* documents.acquire<DesktopSubscriptionList>(
                "subscriptions",
                (next, ownRelease) => {
                  options.install?.(next, ownRelease);
                  publish = next;
                  ownRelease(() => {
                    released = true;
                  });
                },
                (value) => ({ value, bytes: 1 })
              );
              yield* desktop.changes.pipe(
                Stream.runForEach((value) =>
                  Effect.sync(() => {
                    if (released === false) publish(value);
                  })
                ),
                Effect.catch(() => Effect.logWarning("subscriptions: changes list omitted")),
                Effect.forkScoped
              );
              return documents.watch(registration);
            })
          ),
      };
    })
  );
  return Layer.provideMerge(handlers, service);
};
