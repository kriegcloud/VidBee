import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Core from "@vidbee/subscriptions-core/Subscription.model";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import type {
  CreateSubscription,
  DesktopLegacyMutation,
  DesktopSubscriptionList,
  UpdateSubscription,
} from "../../shared/subscriptions/Subscription.model.js";
import type {
  CreateSubscriptionOptions,
  SubscriptionUpdatePayload,
} from "../../shared/subscriptions/SubscriptionLegacy.model.js";
import type { DesktopSubscriptionFailure } from "./DesktopSubscriptions.errors.js";

const $I = $DesktopId.create("main/lib/DesktopSubscriptions.service");
type Operation<A> = Effect.Effect<A, DesktopSubscriptionFailure>;

/** Native application operations over the single subscription owner.
 * Create/update return immediate broad projections; only typed RPC handlers narrow them.
 * Compatibility arguments never pass through authored RPC codecs.
 *
 * **Example** (Read attached snapshots)
 * ```ts
 * import { DesktopSubscriptions } from "./DesktopSubscriptions.service.js"
 * export const snapshots = DesktopSubscriptions.use(service => service.list)
 * ```
 * @category services
 * @since 0.0.0
 */
export class DesktopSubscriptions extends Context.Service<
  DesktopSubscriptions,
  {
    readonly list: Operation<DesktopSubscriptionList>;
    readonly resolve: (url: string) => Operation<Core.ResolvedFeed>;
    readonly create: (input: CreateSubscription) => Operation<DesktopLegacyMutation>;
    readonly createCompatibility: (input: CreateSubscriptionOptions) => Operation<DesktopLegacyMutation>;
    readonly update: (id: string, updates: UpdateSubscription) => Operation<DesktopLegacyMutation | undefined>;
    readonly updateCompatibility: (
      id: string,
      updates: SubscriptionUpdatePayload
    ) => Operation<DesktopLegacyMutation | undefined>;
    readonly remove: (id: string) => Operation<boolean>;
    readonly refresh: (id?: string | undefined) => Operation<void>;
    readonly queueItem: (id: string, itemId: string) => Operation<boolean>;
    readonly changes: Stream.Stream<DesktopSubscriptionList, DesktopSubscriptionFailure>;
  }
>()($I`DesktopSubscriptions`) {}

/** Application lifecycle; stopping retains the shared context and does not dispose its owner.
 *
 * **Example** (Start the subscription host)
 * ```ts
 * import { DesktopSubscriptionHost } from "./DesktopSubscriptions.service.js"
 * export const start = DesktopSubscriptionHost.use(host => host.start)
 * ```
 * @category services
 * @since 0.0.0
 */
export class DesktopSubscriptionHost extends Context.Service<
  DesktopSubscriptionHost,
  { readonly start: Operation<void>; readonly stop: Operation<void> }
>()($I`DesktopSubscriptionHost`) {}
