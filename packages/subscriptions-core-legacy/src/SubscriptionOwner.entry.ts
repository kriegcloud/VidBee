import { Subscriptions, SubscriptionMethodDispatch } from '@vidbee/subscriptions-core/Subscriptions.service'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { SubscriptionsApi } from './api.js'
import { legacyError, promise } from './Host.driver.js'
import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'

/**
 * Borrows the captured service and exposes application-owned disposal. Stop only
 * stops scheduling; it does not dispose this handle.
 * @category resources
 * @since 0.0.0
 */
export interface SubscriptionOwnerHandle {
  readonly native: Subscriptions['Service']
  readonly layer: Layer.Layer<Subscriptions>
  readonly dispose: Effect.Effect<void>
}

/**
 * Supplies the complete native graph, including desktop admission and profile
 * providers. No Promise coordinator is constructed by the desktop factory.
 * @category configuration
 * @since 0.0.0
 */
export interface DesktopSubscriptionOwnerOptions {
  readonly layer: Layer.Layer<Subscriptions>
}

/**
 * Binds the old callable surface and native service to one execution owner.
 * @category resources
 * @since 0.0.0
 */
export interface DesktopSubscriptionOwner extends SubscriptionOwnerHandle {
  readonly legacy: SubscriptionsApi
}

/**
 * Warms one supplied native graph after binding the compatibility receiver.
 * Reentrant callbacks use the warmed runtime context, including its logging
 * services and scheduler-yield policy. Only application composition disposes it.
 *
 * **Example** (Borrow a native owner)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import { Subscriptions } from "@vidbee/subscriptions-core/Subscriptions.service"
 * import { createDesktopSubscriptionOwner } from "@vidbee/subscriptions-core-legacy/SubscriptionOwner.entry"
 * const borrow = (native: Subscriptions["Service"]) => {
 *   const owner = createDesktopSubscriptionOwner({ layer: Layer.succeed(Subscriptions, native) })
 *   return Effect.as(owner.dispose, owner.native === native)
 * }
 * ```
 *
 * @category factories
 * @since 0.0.0
 */
export const createDesktopSubscriptionOwner = (
  options: DesktopSubscriptionOwnerOptions,
): DesktopSubscriptionOwner => {
  // These closures cannot execute until warm-up, after the facade is bound.
  const runtime: ManagedRuntime.ManagedRuntime<Subscriptions, never> = ManagedRuntime.make(options.layer.pipe(
    Layer.tap(context => Effect.addFinalizer(() => Context.get(context, Subscriptions).stop.pipe(Effect.orDie))),
    Layer.provideMerge(Layer.mergeAll(
    Layer.succeed(Scheduler.PreventSchedulerYield, true),
    Layer.succeed(SubscriptionMethodDispatch, {
      refreshAll: fallback => Effect.suspend(() => legacy.refreshAll === originals.refreshAll
        ? fallback : promise(() => legacy.refreshAll())),
      reconcileOrphanedTasks: fallback => Effect.suspend(() => legacy.reconcileOrphanedTasks === originals.reconcileOrphanedTasks
        ? fallback : promise(() => legacy.reconcileOrphanedTasks())),
      releaseRemovedTasks: (ids, fallback) => Effect.suspend(() => legacy.releaseRemovedTasks === originals.releaseRemovedTasks
        ? fallback : promise(() => legacy.releaseRemovedTasks(ids))),
      refreshOne: (id, fallback) => legacy.refreshOne === originals.refreshOne
        ? fallback : promise(() => legacy.refreshOne(id)),
    }),
  ))))
  const legacy: SubscriptionsApi = new SubscriptionsApi({ runtime })
  const context = runLegacySync(runtime, Effect.context<Subscriptions>(), legacyError)
  const native = Context.get(context, Subscriptions)
  return {
    native,
    legacy,
    layer: Layer.succeedContext(context),
    dispose: runtime.disposeEffect,
  }
}

const originals = {
  refreshAll: SubscriptionsApi.prototype.refreshAll,
  reconcileOrphanedTasks: SubscriptionsApi.prototype.reconcileOrphanedTasks,
  releaseRemovedTasks: SubscriptionsApi.prototype.releaseRemovedTasks,
  refreshOne: SubscriptionsApi.prototype.refreshOne,
}
