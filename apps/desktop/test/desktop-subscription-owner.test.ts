import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Subscriptions } from '@vidbee/subscriptions-core/Subscriptions.service'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { bindDesktopSubscriptions } from '../src/main/lib/legacy/desktop-subscriptions'

test('application disposal calls native dispose and does not call stop', async () => {
  let stopped = 0
  let disposed = 0
  const native = Subscriptions.of({
    start: Effect.void,
    stop: Effect.sync(() => {
      stopped += 1
    }),
    dispose: Effect.sync(() => {
      disposed += 1
    }),
    isLeader: Effect.succeed(false),
    observeLeader: Effect.die('unused'),
    resolve: () => Effect.die('unused'),
    list: Effect.die('unused'),
    get: () => Effect.die('unused'),
    add: () => Effect.die('unused'),
    addDesktop: () => Effect.die('unused'),
    update: () => Effect.die('unused'),
    updateDesktop: () => Effect.die('unused'),
    remove: () => Effect.die('unused'),
    refresh: () => Effect.die('unused'),
    itemsList: () => Effect.die('unused'),
    itemsQueue: () => Effect.die('unused'),
    releaseRemovedTasks: () => Effect.die('unused'),
    reconcileOrphanedTasks: Effect.die('unused'),
    refreshAll: () => Effect.die('unused'),
    refreshOne: () => Effect.die('unused'),
    noteTaskRemoved: () => Effect.die('unused'),
    on: () => Effect.succeed(Effect.succeed(true))
  })
  const bound = bindDesktopSubscriptions(Layer.succeed(Subscriptions, native))
  await Effect.runPromise(bound.dispose)
  assert.equal(disposed, 1)
  assert.equal(stopped, 0)
  await Effect.runPromise(native.stop)
  assert.equal(stopped, 1)
  assert.equal(disposed, 1)
})
