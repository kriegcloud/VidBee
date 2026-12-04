import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
import { SubscriptionDelivery } from "./SubscriptionDelivery.service.js";
import type { Cut } from "../../renderer/src/transport/DocumentDelivery.model.js";
import type { DeliveryError } from "../../shared/DocumentDelivery.errors.js";
import type { Subscription, Token } from "../../shared/DocumentDelivery.model.js";
import type { DesktopLegacyMutation, DesktopSubscriptionList } from "../../shared/subscriptions/Subscription.model.js";
import type { makeDownloadsStreams } from "../DownloadsStreams.service.js";
import type { makeSubscriptions } from "./DocumentSubscriptions.service.js";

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

/** Publication and registration sources for the authenticated server.
 * @category configuration
 * @since 0.0.0
 */
export interface AuthenticatedSubscriptionDeliveryOptions {
  readonly listen: (account: string, publish: (value: DesktopSubscriptionList) => void) => () => void;
  readonly streams: ReturnType<typeof makeDownloadsStreams>;
}

type Documents = ReturnType<typeof makeSubscriptions>;
type Headers = Readonly<Record<string, string>>;

/** Document registration and publication sources for standalone delivery.
 * @category configuration
 * @since 0.0.0
 */
export interface SubscriptionDeliveryOptions {
  readonly documents: Documents;
  readonly install?: (
    publish: (value: DesktopSubscriptionList) => void,
    ownRelease: (release: () => void) => void
  ) => void;
}

const subscriptionFamily = "subscriptions";
const subscriptionFamilies = [subscriptionFamily];
const queueFamilies = [subscriptionFamily, DownloadsFamily];
const bindDelivery = (documents: Documents, trace = false) =>
  SubscriptionDelivery.of({
    requireSubscriptions: Effect.fnUntraced(function* (token: Token) {
      const require = documents.requireActive(token).pipe(Effect.asVoid);
      yield* trace ? require.pipe(Effect.withSpan("SubscriptionDelivery.requireSubscriptions")) : require;
    }),
    requireQueue: Effect.fnUntraced(function* ({
      subscriptions,
      downloads,
    }: {
      subscriptions: Token;
      downloads: Token;
    }) {
      const bind = documents.bind([subscriptions, downloads]);
      return yield* trace ? bind.pipe(Effect.withSpan("SubscriptionDelivery.requireQueue")) : bind;
    }),
  });

type Execution = <A>(
  headers: Headers,
  tokens: readonly [] | readonly [Token] | readonly [Token, Token],
  families: ReadonlyArray<string>,
  body: Effect.Effect<A, SubscriptionOperationError>,
  read?: boolean
) => Effect.Effect<ReturnType<typeof complete<A, SubscriptionOperationError>>, DeliveryError>;

const makeHandlers = (
  desktop: DesktopSubscriptions["Service"],
  run: Execution,
  changes: (
    headers: Headers
  ) => Stream.Stream<ReturnType<typeof Subscription<typeof DesktopSubscriptionList>>["Type"], DeliveryError>,
  trace = false
) => {
  const span = <A, E>(name: string, effect: Effect.Effect<A, E>) =>
    trace ? effect.pipe(Effect.withSpan(name)) : effect;
  const narrowCreated = Effect.fnUntraced(function* (value: DesktopLegacyMutation) {
    if (S.is(S.toType(DesktopSubscription))(value)) return value;
    return yield* rejected("create");
  });
  const narrowUpdated = Effect.fnUntraced(function* (value: DesktopLegacyMutation) {
    if (S.is(S.toType(DesktopSubscriptionMutation))(value)) return value;
    return yield* rejected("update");
  });
  return SubscriptionRpcs.of({
    "Subscriptions.List": ({ token }, { headers }) =>
      span(
        "Subscriptions.List",
        run(headers, [token], subscriptionFamilies, desktop.list.pipe(Effect.mapError(operationError)), true)
      ),
    "Subscriptions.Resolve": ({ url }, { headers }) =>
      span(
        "Subscriptions.Resolve",
        run(headers, [], [], Effect.suspend(() => desktop.resolve(url)).pipe(Effect.mapError(operationError)))
      ),
    "Subscriptions.Create": ({ delivery, input }, { headers }) =>
      span(
        "Subscriptions.Create",
        run(
          headers,
          [delivery.subscriptions, delivery.downloads],
          queueFamilies,
          Effect.suspend(() => desktop.create(input)).pipe(
            Effect.mapError(operationError),
            Effect.flatMap((value) => span("SubscriptionDelivery.narrowCreated", narrowCreated(value)))
          )
        )
      ),
    "Subscriptions.Update": ({ delivery, id, updates }, { headers }) =>
      span(
        "Subscriptions.Update",
        run(
          headers,
          [delivery.subscriptions],
          subscriptionFamilies,
          Effect.suspend(() => desktop.update(id, updates)).pipe(
            Effect.mapError(operationError),
            Effect.flatMap((value) =>
              value === undefined ? Effect.undefined : span("SubscriptionDelivery.narrowUpdated", narrowUpdated(value))
            )
          )
        )
      ),
    "Subscriptions.Remove": ({ delivery, id }, { headers }) =>
      span(
        "Subscriptions.Remove",
        run(
          headers,
          [delivery.subscriptions, delivery.downloads],
          queueFamilies,
          Effect.suspend(() => desktop.remove(id)).pipe(Effect.mapError(operationError))
        )
      ),
    "Subscriptions.Refresh": ({ delivery, id }, { headers }) =>
      span(
        "Subscriptions.Refresh",
        run(
          headers,
          [delivery.subscriptions, delivery.downloads],
          queueFamilies,
          Effect.suspend(() => desktop.refresh(id)).pipe(Effect.mapError(operationError))
        )
      ),
    "Subscriptions.QueueItem": ({ delivery, id, itemId }, { headers }) =>
      span(
        "Subscriptions.QueueItem",
        run(
          headers,
          [delivery.subscriptions, delivery.downloads],
          queueFamilies,
          Effect.suspend(() => desktop.queueItem(id, itemId)).pipe(Effect.mapError(operationError))
        )
      ),
    "Subscriptions.Changes": (_payload, { headers }) => changes(headers),
  });
};

const standaloneLayer = ({ documents, install }: SubscriptionDeliveryOptions) => {
  const delivery = bindDelivery(documents, true);
  return Layer.effectContext(
    Effect.gen(function* () {
      const desktop = yield* DesktopSubscriptions;
      const run: Execution = Effect.fnUntraced(function* (_headers, tokens, _families, body, read) {
        if (tokens.length === 1 && read === true) {
          yield* documents.requireActive(tokens[0]);
          const outcome = yield* Effect.result(body);
          return complete(outcome, []);
        }
        if (tokens.length === 0) {
          const outcome = yield* Effect.result(body);
          return complete(outcome, []);
        }
        const bound = yield* documents.bind(tokens);
        const outcome = yield* Effect.result(body);
        const cuts = yield* bound.capture;
        return complete(outcome, cuts);
      });
      const changes = () =>
        Stream.unwrap(
          Effect.gen(function* () {
            let released = false;
            let publish: (value: DesktopSubscriptionList) => void = () => undefined;
            const registration = yield* documents.acquire<DesktopSubscriptionList>(
              subscriptionFamily,
              (next, ownRelease) => {
                install?.(next, ownRelease);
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
        );
      const handlers = yield* Layer.build(SubscriptionRpcs.toLayer(makeHandlers(desktop, run, changes, true)));
      return Context.add(handlers, SubscriptionDelivery, delivery);
    })
  );
};

const authenticatedLayer = ({ streams, listen }: AuthenticatedSubscriptionDeliveryOptions) =>
  SubscriptionRpcs.toLayer(
    Effect.gen(function* () {
      const desktop = yield* DesktopSubscriptions;
      const server = yield* ElectronRpcServer;
      const operations = yield* ApplicationOperations;
      const account = (session: string) => Str.split(session, "/")[0] ?? "";
      const run = Effect.fnUntraced(function* <A>(
        headers: Readonly<Record<string, string>>,
        tokens: ReadonlyArray<Token>,
        families: ReadonlyArray<string>,
        body: Effect.Effect<A, SubscriptionOperationError>,
        read = false
      ) {
        const lease = yield* server.requestLease(headers);
        if (tokens.length !== families.length || A.some(tokens, (token, index) => token.family !== families[index])) {
          return yield* failure("RegistrationClosed");
        }
        let bound: { readonly capture: Effect.Effect<ReadonlyArray<Cut>, DeliveryError> } = {
          capture: Effect.succeed([]),
        };
        const [subscription, downloads] = tokens;
        if (subscription !== undefined) {
          const owner = yield* streams.activeOwner(headers);
          const delivery = bindDelivery(owner);
          if (read) {
            yield* delivery.requireSubscriptions(subscription);
          } else if (downloads !== undefined) {
            bound = yield* delivery.requireQueue({ subscriptions: subscription, downloads });
          } else {
            bound = yield* owner.bind([subscription]);
          }
        }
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
      const changes = (headers: Headers) =>
        Stream.unwrap(
          Effect.map(server.requestLease(headers), (lease) =>
            streams.watchFamily<DesktopSubscriptionList>(
              headers,
              subscriptionFamily,
              (publish) => listen(account(lease.request.session), publish),
              { capacity: 256, terminateOnOverflow: true }
            )
          )
        );
      return makeHandlers(desktop, run, changes);
    })
  );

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
export function subscriptionDeliveryLayer(options: SubscriptionDeliveryOptions): ReturnType<typeof standaloneLayer>;
/** Bind production handlers to the requesting logical client's subscription and download registrations.
 *
 * **Example** (Use the stream owner shared with the download handlers)
 *
 * ```ts
 * import { subscriptionDeliveryLayer, type AuthenticatedSubscriptionDeliveryOptions } from "./SubscriptionDelivery.layer.js"
 * export const attach = (streams: AuthenticatedSubscriptionDeliveryOptions["streams"], listen: AuthenticatedSubscriptionDeliveryOptions["listen"]) =>
 *   subscriptionDeliveryLayer({ streams, listen })
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export function subscriptionDeliveryLayer(
  options: AuthenticatedSubscriptionDeliveryOptions
): ReturnType<typeof authenticatedLayer>;
/** Select handlers for an injected document registry or for authenticated Electron requests.
 *
 * **Example** (Install handlers for an isolated document registry)
 *
 * ```ts
 * import { subscriptionDeliveryLayer, type SubscriptionDeliveryOptions } from "./SubscriptionDelivery.layer.js"
 * export const attach = (documents: SubscriptionDeliveryOptions["documents"], install: NonNullable<SubscriptionDeliveryOptions["install"]>) =>
 *   subscriptionDeliveryLayer({ documents, install })
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export function subscriptionDeliveryLayer(
  options: SubscriptionDeliveryOptions | AuthenticatedSubscriptionDeliveryOptions
) {
  return "documents" in options ? standaloneLayer(options) : authenticatedLayer(options);
}
