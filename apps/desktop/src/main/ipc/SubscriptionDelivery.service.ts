import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { DeliveryError } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import type { Cut, Token } from "../../renderer/src/transport/DocumentDelivery.model.js";

const $I = $DesktopId.create("main/ipc/SubscriptionDelivery.service");

/** Token checks and pinned cuts for subscription RPC handlers. This service does not keep its own ledger.
 *
 * **Example** (Require the subscriptions token)
 *
 * ```ts
 * import { SubscriptionDelivery } from "./SubscriptionDelivery.service.js"
 * export const requireSubscriptions = SubscriptionDelivery.use((delivery) => delivery.requireSubscriptions)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionDelivery extends Context.Service<
  SubscriptionDelivery,
  {
    readonly requireQueue: (tokens: {
      readonly downloads: Token;
      readonly subscriptions: Token;
    }) => Effect.Effect<{ readonly capture: Effect.Effect<ReadonlyArray<Cut>, DeliveryError> }, DeliveryError>;
    readonly requireSubscriptions: (token: Token) => Effect.Effect<void, DeliveryError>;
  }
>()($I`SubscriptionDelivery`) {}
