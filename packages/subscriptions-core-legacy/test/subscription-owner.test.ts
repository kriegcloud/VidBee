import { assert, expect, it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as Exit from 'effect/Exit'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import * as Scheduler from 'effect/Scheduler'
import { LegacyTiming } from '@vidbee/task-queue/LegacyTiming.service'
import { FeedCancellationLive } from '@vidbee/subscriptions-core/FeedCancellation.layer'
import { CheckCancellationLive } from '@vidbee/subscriptions-core/CheckCancellation.layer'
import { SubscriptionDates } from '@vidbee/subscriptions-core/SubscriptionDates.service'
import { SubscriptionDispatch } from '@vidbee/subscriptions-core/SubscriptionDispatch.service'
import { SubscriptionEntropy } from '@vidbee/subscriptions-core/SubscriptionEntropy.service'
import { layer as events } from '@vidbee/subscriptions-core/SubscriptionEvents.layer'
import { SubscriptionFeed } from '@vidbee/subscriptions-core/SubscriptionFeed.service'
import { ProfileFeed } from '@vidbee/subscriptions-core/ProfileFeed.service'
import { SubscriptionLeader } from '@vidbee/subscriptions-core/SubscriptionLeader.service'
import { SubscriptionLog } from '@vidbee/subscriptions-core/SubscriptionLog.service'
import { layer as policy } from '@vidbee/subscriptions-core/SubscriptionPolicy.layer'
import { SubscriptionPolicyHistory } from '@vidbee/subscriptions-core/SubscriptionPolicy.service'
import { SubscriptionQueue } from '@vidbee/subscriptions-core/SubscriptionQueue.service'
import { SubscriptionStore } from '@vidbee/subscriptions-core/SubscriptionStore.service'
import { layer as core } from '@vidbee/subscriptions-core/Subscriptions.layer'
import { Subscriptions } from '@vidbee/subscriptions-core/Subscriptions.service'
import { SubscriptionTimers } from '@vidbee/subscriptions-core/SubscriptionTimers.service'
import { DesktopSubscriptionUpdateInput, SubscriptionUpdateInput } from '@vidbee/subscriptions-core/Subscription.model'
import { StoredSubscriptionWithItems } from '@vidbee/subscriptions-core/Feed.model'
import { createDesktopSubscriptionOwner } from '../src/SubscriptionOwner.entry.js'
import { hostLayers } from '@vidbee/subscriptions-core-legacy/Host.driver'

const OwnerContext = Context.Reference<string>('test/subscription-owner/context', { defaultValue: () => 'caller' })

const fixture = () => {
  let row = StoredSubscriptionWithItems.make({ id: 'sub', title: 'Feed', sourceUrl: 'https://fixture.invalid',
    feedUrl: 'https://fixture.invalid/feed', platform: 'custom', keywords: [], tags: [], onlyDownloadLatest: true,
    autoDownload: false, enabled: false, status: 'idle', createdAt: 0, updatedAt: 0, sourceKind: 'feed', categories: [],
    items: [{ id: 'item', url: 'https://fixture.invalid/item', title: 'Item', publishedAt: -0, addedToQueue: false }] })
  const trace: string[] = []
  let builds = 0
  let releases = 0
  const base = Layer.mergeAll(
    Layer.succeed(LegacyTiming, { turn: () => Effect.void }),
    Layer.succeed(SubscriptionTimers, { now: Effect.succeed(1000), after: () => Effect.succeed(Effect.void), every: () => Effect.succeed(Effect.void) }),
    Layer.succeed(SubscriptionEntropy, { subscriptionId: Effect.succeed('id'), leaseId: Effect.succeed('lease'), next: Effect.succeed(0.5) }),
    Layer.succeed(SubscriptionLog, { write: () => Effect.void }),
    Layer.succeed(SubscriptionDates, { parse: () => Effect.succeed(null) }),
    Layer.succeed(SubscriptionDispatch, { detach: () => Effect.void }),
    Layer.succeed(SubscriptionPolicyHistory, { contains: () => Effect.succeed(false) }),
    Layer.succeed(SubscriptionQueue, { enqueue: () => Effect.sync(() => { trace.push('native-admission'); return 'task' }),
      historyContains: () => Effect.succeed(false), taskLookupAvailable: true, taskExists: () => Effect.succeed(false) }),
    Layer.succeed(SubscriptionFeed, { fetch: () => Effect.succeed({ items: [] }), probe: () => Effect.die('unused probe') }),
    Layer.succeed(ProfileFeed, { configured: true, available: true, fetch: () => Effect.succeed({ items: [], categoryErrors: {} }) }),
    Layer.succeed(SubscriptionLeader, { isLeader: Effect.gen(function* () {
      const context = yield* OwnerContext
      const prevent = yield* Scheduler.PreventSchedulerYield
      trace.push(`context:${context}:${prevent}`)
      return false
    }), tryAcquire: Effect.die('unused acquire'), heartbeat: Effect.succeed(false),
      release: Effect.sync(() => { trace.push('stop') }), observe: Effect.die('unused observe') }),
    CheckCancellationLive.pipe(Layer.provide(FeedCancellationLive)),
    Layer.succeed(SubscriptionStore, {
      list: Effect.sync(() => [row]), get: id => Effect.sync(() => { trace.push('get'); return id === row.id ? row : null }),
      findDuplicateFeed: () => Effect.sync(() => { trace.push('duplicate'); return null }),
      add: () => Effect.succeed(row), update: (_id, patch) => Effect.sync(() => {
        trace.push('update'); return { ...row, ...patch }
      }).pipe(Effect.flatMap(S.decodeUnknownEffect(StoredSubscriptionWithItems)), Effect.tap(value => Effect.sync(() => { row = value })), Effect.orDie), remove: () => Effect.succeed(true), replaceItems: () => Effect.void, mergeItems: () => Effect.void,
      markItemQueued: () => Effect.sync(() => { trace.push('mark') }), clearQueueLinks: () => Effect.succeed(0), clearOrphanedQueueLinks: () => Effect.succeed(0),
    }),
  )
  const layer = core().pipe(Layer.provide(Layer.mergeAll(base, events.pipe(Layer.provide(base)), policy.pipe(Layer.provide(base)))),
    Layer.provideMerge(Layer.succeed(OwnerContext, 'owner')),
    Layer.tap(() => Effect.acquireRelease(Effect.sync(() => { builds++ }), () => Effect.sync(() => { releases++ }))))
  return { layer, trace, builds: () => builds, releases: () => releases }
}

it.effect('binds one native graph, reuses admission and disposes once independently of stop', Effect.fnUntraced(function* () {
  const input = fixture()
  const owner = createDesktopSubscriptionOwner(input)
  assert.strictEqual(input.builds(), 1)
  const borrowed = yield* Subscriptions.pipe(Effect.provide(owner.layer))
  assert.strictEqual(borrowed, owner.native)
  assert.strictEqual(yield* OwnerContext.pipe(Effect.provide(owner.layer)), 'owner')
  assert.strictEqual(yield* Scheduler.PreventSchedulerYield.pipe(Effect.provide(owner.layer)), true)
  assert.strictEqual(input.builds(), 1)
  let callbacks = 0
  const off = owner.legacy.on('changed', () => {
    callbacks++
    assert.strictEqual(owner.legacy.isLeader(), false)
    assert.strictEqual(owner.legacy.resolve({ rawUrl: 'fixture.invalid/feed' }).platform, 'custom')
  })
  const result = yield* owner.native.updateDesktop({ id: 'sub', downloadQuality: 'retired-preset', downloadType: 'archived-type', downloadContainer: 'old-container' })
  assert.strictEqual(result.downloadQuality, 'retired-preset')
  assert.strictEqual(callbacks, 1)
  assert.strictEqual(input.trace.includes('context:owner:true'), true)
  yield* owner.native.itemsQueue({ subscriptionId: 'sub', itemId: 'item' })
  assert.deepStrictEqual(input.trace.slice(-4), ['get', 'native-admission', 'mark', 'context:owner:true'])
  yield* owner.native.stop
  assert.strictEqual(input.releases(), 0)
  assert.strictEqual(owner.legacy.isLeader(), false)
  off()
  yield* owner.dispose
  yield* owner.dispose
  assert.strictEqual(input.releases(), 1)
  assert.strictEqual(input.trace.filter(value => value === 'stop').length, 2)
}))

it.effect('shares update ordering and presence interpretation without widening the old schema', Effect.fnUntraced(function* () {
  assert.strictEqual(S.is(DesktopSubscriptionUpdateInput)({ downloadQuality: 'retired-preset' }), true)
  assert.strictEqual(S.is(SubscriptionUpdateInput)({ downloadQuality: 'retired-preset' }), false)
  const input = fixture()
  const owner = createDesktopSubscriptionOwner(input)
  const first = yield* owner.native.update({ id: 'sub', checkIntervalMs: -0 })
  assert.strictEqual(Object.is(first.checkIntervalMs, -0), true)
  const second = yield* owner.native.updateDesktop({ id: 'sub', checkIntervalMs: undefined, title: 'Edited' })
  assert.strictEqual(Object.is(second.checkIntervalMs, -0), true)
  const cleared = yield* owner.native.updateDesktop({ id: 'sub', checkIntervalMs: null })
  assert.strictEqual(Object.hasOwn(cleared, 'checkIntervalMs'), true)
  assert.strictEqual(cleared.checkIntervalMs, undefined)
  assert.deepStrictEqual(input.trace, ['get', 'update', 'get', 'update', 'get', 'update'])
  yield* owner.dispose
}))

it.effect('keeps scheduler policy on synchronous callback re-entry', Effect.fnUntraced(function* () {
  let observed = false
  const input = fixture()
  const owner = createDesktopSubscriptionOwner({ layer: input.layer.pipe(Layer.tap(() => Effect.gen(function* () {
    observed = yield* Scheduler.PreventSchedulerYield
  }))) })
  assert.strictEqual(observed, true)
  yield* owner.dispose
}))

it.effect('exports selected compatibility providers without constructing an old coordinator', Effect.fnUntraced(function* () {
  const context = yield* Layer.build(hostLayers(() => undefined)).pipe(Effect.scoped)
  assert.strictEqual(typeof context, 'object')
}))


it('routes legacy calls and native callbacks through the same captured context', async () => {
  const input = fixture()
  const owner = createDesktopSubscriptionOwner(input)
  let calls = 0
  owner.legacy.on('changed', () => { calls++; owner.legacy.noteTaskRemoved('removed') })
  const result = await owner.legacy.update({ id: 'sub', title: 'Legacy edit' })
  assert.strictEqual(result.title, 'Legacy edit')
  const native = await Effect.runPromise(owner.native.get({ id: 'sub' }))
  assert.strictEqual(native.title, 'Legacy edit')
  assert.strictEqual(calls, 1)
  assert.strictEqual(input.builds(), 1)
  await Effect.runPromise(owner.dispose)
})


it('retains public-method dispatch for native refresh and exact missing errors', async () => {
  const owner = createDesktopSubscriptionOwner(fixture())
  const ids: string[] = []
  owner.legacy.refreshOne = id => { ids.push(id); return Promise.resolve() }
  await Effect.runPromise(owner.native.refresh({ id: 'sub' }))
  assert.deepStrictEqual(ids, ['sub'])
  await expect(owner.legacy.get({ id: 'missing' })).rejects.toEqual(new Error('Subscription not found: missing'))
  await Effect.runPromise(owner.dispose)
})


it.effect('releases the graph even when disposal stop fails', Effect.fnUntraced(function* () {
  const input = fixture()
  const sentinel = new Error('stop-finalizer')
  const failing = Layer.effect(Subscriptions, Effect.map(Subscriptions, native => ({ ...native, stop: Effect.die(sentinel) }))).pipe(Layer.provide(input.layer))
  const owner = createDesktopSubscriptionOwner({ layer: failing })
  const exit = yield* Effect.exit(owner.dispose)
  assert.strictEqual(Exit.isFailure(exit), true)
  if (Exit.isFailure(exit)) assert.strictEqual(Cause.squash(exit.cause), sentinel)
  assert.strictEqual(input.releases(), 1)
}))
