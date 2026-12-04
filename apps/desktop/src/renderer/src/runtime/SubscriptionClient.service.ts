import * as Effect from "effect/Effect";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcClient from "effect/rpc/RpcClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type * as Stream from "effect/Stream";
import type { SubscriptionOperationError } from "../../../shared/subscriptions/Subscription.errors.js";
import type { CreateSubscription, UpdateSubscription } from "../../../shared/subscriptions/Subscription.model.js";
import type { SubscriptionRpcs } from "../../../shared/subscriptions/Subscription.rpc.js";
import type { DeliveryError, ElectronRpcCapacityError } from "../transport/DocumentDelivery.errors.js";
import type { Token } from "../transport/DocumentDelivery.model.js";

type CommandError = DeliveryError | SubscriptionOperationError | RpcClientError | ElectronRpcCapacityError;

type Rpcs = RpcGroup.Rpcs<typeof SubscriptionRpcs>;
type Member<Tag extends Rpcs["_tag"]> = Rpc.ExtractTag<Rpcs, Tag>;
type SuccessValue<A> = A extends { readonly exit: infer Exit }
  ? Exit extends { readonly _tag: "Success"; readonly value: infer Value }
    ? Value
    : never
  : never;

type Listed = SuccessValue<Rpc.Success<Member<"Subscriptions.List">>>;
type Updated = SuccessValue<Rpc.Success<Member<"Subscriptions.Update">>>;
type ListRow = Listed extends ReadonlyArray<infer Row> ? Row : never;

/** One published subscription row. This is the session's view union, not a Changes element.
 *
 * **Example** (Read a published row id)
 *
 * ```ts
 * import type { SubscriptionView } from "./SubscriptionClient.service.js"
 * export const idOf = (row: SubscriptionView) => row.id
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionView = NonNullable<Updated> | ListRow;

/** RPC success of `Subscriptions.List`, including its cuts and exit.
 *
 * **Example** (Count a successful list)
 *
 * ```ts
 * import type { SubscriptionListResult } from "./SubscriptionClient.service.js"
 * export const rows = (result: SubscriptionListResult) =>
 *   result.exit._tag === "Success" ? result.exit.value.length : 0
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionListResult = Rpc.Success<Member<"Subscriptions.List">>;

/** RPC success of `Subscriptions.Resolve`.
 *
 * **Example** (Read a resolved source URL)
 *
 * ```ts
 * import type { SubscriptionResolveResult } from "./SubscriptionClient.service.js"
 * export const source = (result: SubscriptionResolveResult) =>
 *   result.exit._tag === "Success" ? result.exit.value.sourceUrl : ""
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionResolveResult = Rpc.Success<Member<"Subscriptions.Resolve">>;

/** RPC success of `Subscriptions.Create`.
 *
 * **Example** (Read a created id)
 *
 * ```ts
 * import type { SubscriptionCreateResult } from "./SubscriptionClient.service.js"
 * export const createdId = (result: SubscriptionCreateResult) =>
 *   result.exit._tag === "Success" ? result.exit.value.id : ""
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionCreateResult = Rpc.Success<Member<"Subscriptions.Create">>;

/** RPC success of `Subscriptions.Update`.
 *
 * **Example** (Read an updated title)
 *
 * ```ts
 * import type { SubscriptionUpdateResult } from "./SubscriptionClient.service.js"
 * export const title = (result: SubscriptionUpdateResult) =>
 *   result.exit._tag === "Success" && result.exit.value !== undefined ? result.exit.value.title : ""
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionUpdateResult = Rpc.Success<Member<"Subscriptions.Update">>;

/** RPC success of `Subscriptions.Remove`.
 *
 * **Example** (Read a removal flag)
 *
 * ```ts
 * import type { SubscriptionRemoveResult } from "./SubscriptionClient.service.js"
 * export const removed = (result: SubscriptionRemoveResult) =>
 *   result.exit._tag === "Success" ? result.exit.value : false
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionRemoveResult = Rpc.Success<Member<"Subscriptions.Remove">>;

/** RPC success of `Subscriptions.Refresh`.
 *
 * **Example** (Read whether refresh succeeded)
 *
 * ```ts
 * import type { SubscriptionRefreshResult } from "./SubscriptionClient.service.js"
 * export const refreshed = (result: SubscriptionRefreshResult) => result.exit._tag === "Success"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionRefreshResult = Rpc.Success<Member<"Subscriptions.Refresh">>;

/** RPC success of `Subscriptions.QueueItem`.
 *
 * **Example** (Read a queue flag)
 *
 * ```ts
 * import type { SubscriptionQueueResult } from "./SubscriptionClient.service.js"
 * export const queued = (result: SubscriptionQueueResult) =>
 *   result.exit._tag === "Success" ? result.exit.value : false
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionQueueResult = Rpc.Success<Member<"Subscriptions.QueueItem">>;

/** One `Subscriptions.Changes` stream element. `SubscriptionView` is not this type.
 *
 * **Example** (Read a registration tag)
 *
 * ```ts
 * import type { SubscriptionChangesElement } from "./SubscriptionClient.service.js"
 * export const registered = (event: SubscriptionChangesElement) => event._tag === "Registered"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionChangesElement = Rpc.SuccessChunk<Member<"Subscriptions.Changes">>;

/** Flat subscription calls used by one document session. Production builds this from the AtomRpc client.
 *
 * **Example** (Name a list call)
 *
 * ```ts
 * import type { SubscriptionCommands } from "./SubscriptionClient.service.js"
 * export const lists = (commands: SubscriptionCommands, token: Parameters<SubscriptionCommands["list"]>[0]) =>
 *   commands.list(token)
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SubscriptionCommands {
  readonly changes: Stream.Stream<SubscriptionChangesElement, CommandError>;
  readonly create: (input: {
    readonly downloads: Token;
    readonly payload: CreateSubscription;
    readonly subscriptions: Token;
  }) => Effect.Effect<SubscriptionCreateResult, CommandError>;
  readonly list: (token: Token) => Effect.Effect<SubscriptionListResult, CommandError>;
  readonly queueItem: (input: {
    readonly downloads: Token;
    readonly id: string;
    readonly itemId: string;
    readonly subscriptions: Token;
  }) => Effect.Effect<SubscriptionQueueResult, CommandError>;
  readonly refresh: (input: {
    readonly downloads: Token;
    readonly id?: string | undefined;
    readonly subscriptions: Token;
  }) => Effect.Effect<SubscriptionRefreshResult, CommandError>;
  readonly remove: (input: {
    readonly downloads: Token;
    readonly id: string;
    readonly subscriptions: Token;
  }) => Effect.Effect<SubscriptionRemoveResult, CommandError>;
  readonly resolve: (url: string) => Effect.Effect<SubscriptionResolveResult, CommandError>;
  readonly update: (input: {
    readonly id: string;
    readonly subscriptions: Token;
    readonly updates: UpdateSubscription;
  }) => Effect.Effect<SubscriptionUpdateResult, CommandError>;
}

/** Flat client produced by the document `AtomRpc` service.
 *
 * **Example** (Name the flat client)
 *
 * ```ts
 * import type { SubscriptionRpcClient } from "./SubscriptionClient.service.js"
 * export const isClient = (client: SubscriptionRpcClient) => typeof client === "function"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionRpcClient = RpcClient.RpcClient.Flat<Rpcs, RpcClientError>;

/** Marker for the document subscription `AtomRpc` service. The class is built beside the document connection.
 *
 * **Example** (Name the service)
 *
 * ```ts
 * import type { SubscriptionClientMarker } from "./SubscriptionClient.service.js"
 * export const nameOf = (_client: SubscriptionClientMarker) => "vidbee/desktop/renderer/SubscriptionClient"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SubscriptionClientMarker {
  readonly _tag: "vidbee/desktop/renderer/SubscriptionClient";
}

type SubscriptionMethods = {
  readonly [Tag in Rpcs["_tag"]]: <const AsQueue extends boolean = false, const Discard = false>(
    payload: Rpc.PayloadConstructor<Member<Tag>>,
    options?: RpcClient.RpcClient.Options<Member<Tag>, AsQueue, Discard>
  ) => RpcClient.RpcClient.Result<Member<Tag>, RpcClientError, AsQueue, Discard>;
};

/** Give AtomRpc the flat call shape over the selected client's existing methods.
 *
 * **Example** (Adapt a client without creating another logical RPC owner)
 *
 * ```ts
 * import { flatSubscriptionClient } from "./SubscriptionClient.service.js"
 * export const adapt = flatSubscriptionClient
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const flatSubscriptionClient =
  (methods: SubscriptionMethods): SubscriptionRpcClient =>
  (tag, payload, options) =>
    methods[tag](payload, options);

/** One direct flat-client call for each subscription tag. Query and mutation atoms are not used.
 *
 * **Example** (List through the flat client)
 *
 * ```ts
 * import { subscriptionCalls } from "./SubscriptionClient.service.js"
 * import type { SubscriptionRpcClient } from "./SubscriptionClient.service.js"
 * import type { Token } from "../transport/DocumentDelivery.model.js"
 * export const lists = (client: SubscriptionRpcClient, token: Token) => subscriptionCalls(client).list(token)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const subscriptionCalls = (client: SubscriptionRpcClient) => ({
  list: Effect.fn("SubscriptionClient.list")((token: Token) => client("Subscriptions.List", { token })),
  resolve: Effect.fn("SubscriptionClient.resolve")((url: string) => client("Subscriptions.Resolve", { url })),
  create: Effect.fn("SubscriptionClient.create")(
    (input: { readonly payload: CreateSubscription; readonly subscriptions: Token; readonly downloads: Token }) =>
      client("Subscriptions.Create", {
        input: input.payload,
        delivery: { subscriptions: input.subscriptions, downloads: input.downloads },
      })
  ),
  update: Effect.fn("SubscriptionClient.update")(
    (input: { readonly id: string; readonly updates: UpdateSubscription; readonly subscriptions: Token }) =>
      client("Subscriptions.Update", {
        id: input.id,
        updates: input.updates,
        delivery: { subscriptions: input.subscriptions },
      })
  ),
  remove: Effect.fn("SubscriptionClient.remove")(
    (input: { readonly id: string; readonly subscriptions: Token; readonly downloads: Token }) =>
      client("Subscriptions.Remove", {
        id: input.id,
        delivery: { subscriptions: input.subscriptions, downloads: input.downloads },
      })
  ),
  refresh: Effect.fn("SubscriptionClient.refresh")(
    (input: { readonly id?: string | undefined; readonly subscriptions: Token; readonly downloads: Token }) =>
      client("Subscriptions.Refresh", {
        ...(input.id === undefined ? {} : { id: input.id }),
        delivery: { subscriptions: input.subscriptions, downloads: input.downloads },
      })
  ),
  queueItem: Effect.fn("SubscriptionClient.queueItem")(
    (input: {
      readonly id: string;
      readonly itemId: string;
      readonly subscriptions: Token;
      readonly downloads: Token;
    }) =>
      client("Subscriptions.QueueItem", {
        id: input.id,
        itemId: input.itemId,
        delivery: { subscriptions: input.subscriptions, downloads: input.downloads },
      })
  ),
  changes: client("Subscriptions.Changes", undefined),
});

/** Adapt the document flat client to the session command bag. One call per tag, never query or mutation.
 *
 * **Example** (Adapt a flat client)
 *
 * ```ts
 * import { subscriptionCommands } from "./SubscriptionClient.service.js"
 * import type { SubscriptionRpcClient } from "./SubscriptionClient.service.js"
 * export const commands = (client: SubscriptionRpcClient) => subscriptionCommands(client)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const subscriptionCommands = (client: SubscriptionRpcClient): SubscriptionCommands => subscriptionCalls(client);
