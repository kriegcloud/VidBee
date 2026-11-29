import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { SubscriptionOperationError } from "../../renderer/src/transport/census/Subscription.errors.js";
import { measureValue } from "../../renderer/src/transport/ElectronRpc.model.js";
import { failure } from "../../shared/DocumentDelivery.errors.js";
import { DesktopSubscription, DesktopSubscriptionMutation } from "../../shared/subscriptions/Subscription.model.js";
import { SubscriptionRpcs } from "../../shared/subscriptions/Subscription.rpc.js";
import { DesktopSubscriptions } from "../lib/DesktopSubscriptions.service.js";
import { ApplicationOperations } from "../runtime/ApplicationOperations.service.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import { DownloadsFamily } from "./RegistrationPolicy.model.js";
import type { Cut } from "../../renderer/src/transport/DocumentDelivery.model.js";
import type { Token } from "../../shared/DocumentDelivery.model.js";
import type { DesktopLegacyMutation, DesktopSubscriptionList } from "../../shared/subscriptions/Subscription.model.js";
import type { makeDownloadsStreams } from "../DownloadsStreams.service.js";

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
  readonly listen: (account: string, publish: (value: DesktopSubscriptionList) => void) => () => void;
  readonly streams: ReturnType<typeof makeDownloadsStreams>;
}

/** Bind subscription RPCs to the authenticated client's shared registration owner.
 *
 * **Example** (Supply the application publication source)
 *
 * ```ts
 * import { subscriptionDeliveryLayer } from "./SubscriptionDelivery.layer.js"
 * export const layer = subscriptionDeliveryLayer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const subscriptionDeliveryLayer = ({ streams, listen }: SubscriptionDeliveryOptions) =>
  SubscriptionRpcs.toLayer(
    Effect.gen(function* () {
      const desktop = yield* DesktopSubscriptions;
      const server = yield* ElectronRpcServer;
      const operations = yield* ApplicationOperations;
      const account = (session: string) => Str.split(session, "/")[0] ?? "";
      const subscriptionFamily = "subscriptions";
      const subscriptionFamilies = [subscriptionFamily];
      const queueFamilies = [subscriptionFamily, DownloadsFamily];
      const run = Effect.fnUntraced(function* <A>(
        headers: Readonly<Record<string, string>>,
        tokens: ReadonlyArray<Token>,
        families: ReadonlyArray<string>,
        body: Effect.Effect<A, SubscriptionOperationError>
      ) {
        const lease = yield* server.requestLease(headers);
        if (tokens.length !== families.length || A.some(tokens, (token, index) => token.family !== families[index])) {
          return yield* failure("RegistrationClosed");
        }
        const bound =
          tokens.length === 0
            ? { capture: Effect.succeed([]) }
            : yield* Effect.flatMap(streams.activeOwner(headers), (owner) => owner.bind(tokens));
        const operation = yield* operations.accept<
          ReturnType<typeof complete<A, SubscriptionOperationError>>,
          import("../../shared/DocumentDelivery.errors.js").DeliveryError
        >({
          originAccount: account(lease.request.session),
          reserveBytes: 4096,
          run: Effect.fnUntraced(function* (handle) {
            const exit = yield* Effect.exit(
              Effect.gen(function* () {
                const outcome = yield* Effect.result(body);
                const cuts = yield* bound.capture;
                const reply = complete(outcome, cuts);
                const bytes = measureValue(reply);
                if (bytes === undefined) return yield* failure("ObservationCapacity");
                if (bytes > 4096) yield* handle.grow(bytes - 4096);
                return reply;
              })
            );
            yield* handle.complete(exit).pipe(Effect.orDie);
          }),
        });
        return yield* Effect.flatten(operation.logical);
      });
      const narrowCreated = Effect.fnUntraced(function* (value: DesktopLegacyMutation) {
        if (S.is(S.toType(DesktopSubscription))(value)) return value;
        return yield* rejected("create");
      });
      const narrowUpdated = Effect.fnUntraced(function* (value: DesktopLegacyMutation) {
        if (S.is(S.toType(DesktopSubscriptionMutation))(value)) return value;
        return yield* rejected("update");
      });
      return SubscriptionRpcs.of({
        "Subscriptions.List": Effect.fnUntraced(function* ({ token }, { headers }) {
          const owner = yield* streams.activeOwner(headers);
          yield* owner.requireFamily(token, subscriptionFamily);
          return yield* run(headers, [], [], desktop.list.pipe(Effect.mapError(operationError)));
        }),
        "Subscriptions.Resolve": ({ url }, { headers }) =>
          run(headers, [], [], Effect.suspend(() => desktop.resolve(url)).pipe(Effect.mapError(operationError))),
        "Subscriptions.Create": ({ delivery, input }, { headers }) =>
          run(
            headers,
            [delivery.subscriptions, delivery.downloads],
            queueFamilies,
            Effect.suspend(() => desktop.create(input)).pipe(
              Effect.mapError(operationError),
              Effect.flatMap(narrowCreated)
            )
          ),
        "Subscriptions.Update": ({ delivery, id, updates }, { headers }) =>
          run(
            headers,
            [delivery.subscriptions],
            subscriptionFamilies,
            Effect.suspend(() => desktop.update(id, updates)).pipe(
              Effect.mapError(operationError),
              Effect.flatMap((value) => (value === undefined ? Effect.undefined : narrowUpdated(value)))
            )
          ),
        "Subscriptions.Remove": ({ delivery, id }, { headers }) =>
          run(
            headers,
            [delivery.subscriptions, delivery.downloads],
            queueFamilies,
            Effect.suspend(() => desktop.remove(id)).pipe(Effect.mapError(operationError))
          ),
        "Subscriptions.Refresh": ({ delivery, id }, { headers }) =>
          run(
            headers,
            [delivery.subscriptions, delivery.downloads],
            queueFamilies,
            Effect.suspend(() => desktop.refresh(id)).pipe(Effect.mapError(operationError))
          ),
        "Subscriptions.QueueItem": ({ delivery, id, itemId }, { headers }) =>
          run(
            headers,
            [delivery.subscriptions, delivery.downloads],
            queueFamilies,
            Effect.suspend(() => desktop.queueItem(id, itemId)).pipe(Effect.mapError(operationError))
          ),
        "Subscriptions.Changes": (_payload, { headers }) =>
          Stream.unwrap(
            Effect.map(server.requestLease(headers), (lease) =>
              streams.watchFamily<DesktopSubscriptionList>(
                headers,
                subscriptionFamily,
                (publish) => listen(account(lease.request.session), publish),
                256
              )
            )
          ),
      });
    })
  );
