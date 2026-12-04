import type { Subscriptions } from '@vidbee/subscriptions-core/Subscriptions.service'
import { createDesktopSubscriptionOwner } from '@vidbee/subscriptions-core-legacy/SubscriptionOwner.entry'
import type * as Layer from 'effect/Layer'
import { desktopSubscriptionsLayer } from '../DesktopSubscriptions.layer.js'

/** Bind one compatibility owner and the strict desktop services that dispose through it.
 *
 * **Example** (Bind a supplied native layer)
 *
 * ```ts
 * import type * as Layer from 'effect/Layer'
 * import type { Subscriptions } from '@vidbee/subscriptions-core/Subscriptions.service'
 * import { bindDesktopSubscriptions } from './desktop-subscriptions.js'
 * export const bind = (layer: Layer.Layer<Subscriptions>) => bindDesktopSubscriptions(layer)
 * ```
 *
 * @category factories
 * @since 0.0.0
 */
export const bindDesktopSubscriptions = (layer: Layer.Layer<Subscriptions>) => {
  const owner = createDesktopSubscriptionOwner({ layer })
  return {
    dispose: owner.dispose,
    owner,
    subscriptions: desktopSubscriptionsLayer({ dispose: owner.dispose, native: owner.native })
  }
}
