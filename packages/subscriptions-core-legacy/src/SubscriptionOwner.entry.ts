import { Subscriptions, SubscriptionMethodDispatch } from '@vidbee/subscriptions-core/Subscriptions.service'
import * as Cause from 'effect/Cause'
import * as References from 'effect/References'
import * as Tracer from 'effect/Tracer'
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
 *   return owner.native.list.pipe(Effect.ensuring(owner.dispose))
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
  const boundLayer = Layer.effect(Subscriptions, Effect.gen(function* () {
    const raw = yield* Subscriptions
    const captured = yield* Effect.context<Subscriptions>()
    // Policies belong to the execution owner; active spans and log annotations
    // belong to each invocation, including through ordinary Layer.provide.
    const execution = Context.omit(Subscriptions, Tracer.ParentSpan, References.CurrentLogAnnotations, References.CurrentLogSpans, References.TracerSpanLinks)(captured)
    const bind = <A, E>(operation: Effect.Effect<A, E>) => Effect.provideContext(operation, execution)
    return Subscriptions.of({
      start: bind(raw.start), stop: bind(raw.stop), dispose: bind(raw.dispose),
      isLeader: bind(raw.isLeader), observeLeader: bind(raw.observeLeader),
      resolve: input => bind(raw.resolve(input)), list: bind(raw.list),
      get: input => bind(raw.get(input)), add: input => bind(raw.add(input)),
      addDesktop: input => bind(raw.addDesktop(input)),
      update: input => bind(raw.update(input)), updateDesktop: input => bind(raw.updateDesktop(input)),
      remove: input => bind(raw.remove(input)), refresh: input => bind(raw.refresh(input)),
      itemsList: input => bind(raw.itemsList(input)), itemsQueue: (input, creation) => bind(raw.itemsQueue(input, creation)),
      releaseRemovedTasks: ids => bind(raw.releaseRemovedTasks(ids)),
      reconcileOrphanedTasks: bind(raw.reconcileOrphanedTasks),
      refreshAll: options => bind(raw.refreshAll(options)), refreshOne: id => bind(raw.refreshOne(id)),
      noteTaskRemoved: id => bind(raw.noteTaskRemoved(id)),
      on: sink => bind(raw.on(sink)).pipe(Effect.map(unsubscribe => bind(unsubscribe))),
    })
  })).pipe(Layer.provideMerge(options.layer))
  const runtime: ManagedRuntime.ManagedRuntime<Subscriptions, never> = ManagedRuntime.make(boundLayer.pipe(
    Layer.tap(context => Effect.addFinalizer(() => Context.get(context, Subscriptions).dispose.pipe(
      Effect.catchCause(cause => Effect.failCause(Cause.fromReasons<never>(cause.reasons.flatMap(reason =>
        Cause.isFailReason(reason) ? Cause.die(legacyError(Cause.fail(reason.error))).reasons : [reason]
      )))),
      Effect.onExit(() => release)
    ))),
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
  const { legacy, release } = SubscriptionsApi.bindOwner(runtime)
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
