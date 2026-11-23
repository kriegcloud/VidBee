import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { SubscriptionRpcs } from "../../../shared/subscriptions/Subscription.rpc.js";
import { DesktopRpcClient } from "../transport/ElectronRpcClient.layer.js";
import type * as Rpc from "effect/rpc/Rpc";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { SubscriptionOperationError } from "../../../shared/subscriptions/Subscription.errors.js";
import type { CreateSubscription, UpdateSubscription } from "../../../shared/subscriptions/Subscription.model.js";
import type { DeliveryError, ElectronRpcCapacityError } from "../transport/DocumentDelivery.errors.js";
import type { Cut, Token } from "../transport/DocumentDelivery.model.js";

type GroupMember = (typeof SubscriptionRpcs)["requests"] extends ReadonlyMap<string, infer Member> ? Member : never;
type Member<Tag extends string> = Extract<GroupMember, { readonly _tag: Tag }>;
type SuccessOf<Tag extends string> = Rpc.Success<Member<Tag>>;
type SuccessValue<A> = A extends { readonly exit: infer Exit }
  ? Exit extends { readonly _tag: "Success"; readonly value: infer Value }
    ? Value
    : never
  : never;
type Listed = SuccessValue<SuccessOf<"Subscriptions.List">>;
type Updated = SuccessValue<SuccessOf<"Subscriptions.Update">>;
type ListRow = Listed extends ReadonlyArray<infer Row> ? Row : never;

/** One observed subscription row. The RPC observation codec preserves the projected fields.
 *
 * **Example** (Read a row id)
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

/** Successful list completion returned by the subscription RPC.
 *
 * **Example** (Name the list result)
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
export type SubscriptionListResult = SuccessOf<"Subscriptions.List">;

const $I = $DesktopId.create("renderer/src/runtime/SubscriptionClient.service");

/** Inclusive completion carried by every subscription RPC. Cuts are awaited before the exit is exposed.
 *
 * **Example** (Read a successful completion)
 *
 * ```ts
 * import type { SubscriptionCompletion } from "./SubscriptionClient.service.js"
 * export const done = (value: SubscriptionCompletion<string>) =>
 *   value.exit._tag === "Success" ? value.exit.value : undefined
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SubscriptionCompletion<A> {
  readonly cuts: ReadonlyArray<Cut>;
  readonly exit:
    | { readonly _tag: "Success"; readonly value: A }
    | { readonly _tag: "Failure"; readonly error: SubscriptionOperationError };
}

/** Changes registration or a later list observation. The stream itself does not perform a list.
 *
 * **Example** (Read a registration tag)
 *
 * ```ts
 * import type { SubscriptionChangesEvent } from "./SubscriptionClient.service.js"
 * export const registered = (event: SubscriptionChangesEvent) => event._tag === "Registered"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionChangesEvent =
  | { readonly _tag: "Registered"; readonly token: Token; readonly epoch: string }
  | {
      readonly _tag: "Observation";
      readonly token: Token;
      readonly epoch: string;
      readonly sequence: number;
      readonly value: ReadonlyArray<SubscriptionView>;
    };

type WireError = DeliveryError | RpcClientError | SubscriptionOperationError | ElectronRpcCapacityError;

/** Renderer subscription RPC client. Callers await delivery cuts before publishing or settling.
 *
 * **Example** (Require the client)
 *
 * ```ts
 * import { SubscriptionClient } from "./SubscriptionClient.service.js"
 * export const lists = SubscriptionClient.use((client) => client.list)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionClient extends Context.Service<
  SubscriptionClient,
  {
    readonly delivery: {
      readonly awaitCuts: (cuts: ReadonlyArray<Cut>) => Effect.Effect<void, DeliveryError>;
      readonly applied: (cut: Cut) => void;
      readonly end: (cut: Cut) => void;
    };
    readonly list: (token: Token) => Effect.Effect<SuccessOf<"Subscriptions.List">, WireError>;
    readonly resolve: (url: string) => Effect.Effect<SuccessOf<"Subscriptions.Resolve">, WireError>;
    readonly create: (input: {
      readonly payload: CreateSubscription;
      readonly subscriptions: Token;
      readonly downloads: Token;
    }) => Effect.Effect<SuccessOf<"Subscriptions.Create">, WireError>;
    readonly update: (input: {
      readonly id: string;
      readonly updates: UpdateSubscription;
      readonly subscriptions: Token;
    }) => Effect.Effect<SuccessOf<"Subscriptions.Update">, WireError>;
    readonly remove: (input: {
      readonly id: string;
      readonly subscriptions: Token;
      readonly downloads: Token;
    }) => Effect.Effect<SuccessOf<"Subscriptions.Remove">, WireError>;
    readonly refresh: (input: {
      readonly id?: string | undefined;
      readonly subscriptions: Token;
      readonly downloads: Token;
    }) => Effect.Effect<SuccessOf<"Subscriptions.Refresh">, WireError>;
    readonly queueItem: (input: {
      readonly id: string;
      readonly itemId: string;
      readonly subscriptions: Token;
      readonly downloads: Token;
    }) => Effect.Effect<SuccessOf<"Subscriptions.QueueItem">, WireError>;
    readonly changes: Stream.Stream<SubscriptionChangesEvent, WireError>;
  }
>()($I`SubscriptionClient`) {}

const make = Effect.gen(function* () {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(SubscriptionRpcs);
  return SubscriptionClient.of({
    delivery: transport.delivery,
    list: Effect.fn("SubscriptionClient.list")((token: Token) => client["Subscriptions.List"]({ token })),
    resolve: Effect.fn("SubscriptionClient.resolve")((url: string) => client["Subscriptions.Resolve"]({ url })),
    create: Effect.fn("SubscriptionClient.create")(
      (input: { readonly payload: CreateSubscription; readonly subscriptions: Token; readonly downloads: Token }) =>
        client["Subscriptions.Create"]({
          input: input.payload,
          delivery: { subscriptions: input.subscriptions, downloads: input.downloads },
        })
    ),
    update: Effect.fn("SubscriptionClient.update")(
      (input: { readonly id: string; readonly updates: UpdateSubscription; readonly subscriptions: Token }) =>
        client["Subscriptions.Update"]({
          id: input.id,
          updates: input.updates,
          delivery: { subscriptions: input.subscriptions },
        })
    ),
    remove: Effect.fn("SubscriptionClient.remove")(
      (input: { readonly id: string; readonly subscriptions: Token; readonly downloads: Token }) =>
        client["Subscriptions.Remove"]({
          id: input.id,
          delivery: { subscriptions: input.subscriptions, downloads: input.downloads },
        })
    ),
    refresh: Effect.fn("SubscriptionClient.refresh")(
      (input: { readonly id?: string | undefined; readonly subscriptions: Token; readonly downloads: Token }) =>
        client["Subscriptions.Refresh"]({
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
        client["Subscriptions.QueueItem"]({
          id: input.id,
          itemId: input.itemId,
          delivery: { subscriptions: input.subscriptions, downloads: input.downloads },
        })
    ),
    changes: Stream.suspend(() => client["Subscriptions.Changes"]()),
  });
});

/** Builds the subscription client on the document RPC transport.
 *
 * **Example** (Build the client layer)
 *
 * ```ts
 * import { SubscriptionClientLive } from "./SubscriptionClient.service.js"
 * export const acquire = SubscriptionClientLive
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const SubscriptionClientLive = Layer.effect(SubscriptionClient)(make);
