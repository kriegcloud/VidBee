import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { NODE } from './fixtures/node-runtime.js'
import { assert, expect, it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Exit from 'effect/Exit'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import * as Logger from 'effect/Logger'
import * as Tracer from 'effect/Tracer'
import { SubscriptionsApi, type SubscriptionsApiOptions } from '../src/api.js'
import { host } from './fixtures/api-host.js'
import { InMemoryMetaStore } from '../src/store.js'
import { layer as leaderLayer } from '@vidbee/subscriptions-core/SubscriptionLeader.layer'
import { SubscriptionMeta } from '@vidbee/subscriptions-core/SubscriptionMeta.service'
import { LeaderStateSink } from '@vidbee/subscriptions-core/SubscriptionLeader.service'
import { LeaderState } from '@vidbee/subscriptions-core/Subscription.model'
import { HostFailure, SubscriptionNotFound } from '@vidbee/subscriptions-core/Subscriptions.errors'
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

const fixture = (options: { leader?: Layer.Layer<SubscriptionLeader>; probe?: Effect.Effect<void>; timers?: SubscriptionTimers['Service']; reconcile?: Effect.Effect<void> } = {}) => {
  let row = StoredSubscriptionWithItems.make({ id: 'sub', title: 'Feed', sourceUrl: 'https://fixture.invalid',
    feedUrl: 'https://fixture.invalid/feed', platform: 'custom', keywords: [], tags: [], onlyDownloadLatest: true,
    autoDownload: false, enabled: false, status: 'idle', createdAt: 0, updatedAt: 0, sourceKind: 'feed', categories: [],
    items: [{ id: 'item', url: 'https://fixture.invalid/item', title: 'Item', publishedAt: -0, addedToQueue: false }] })
  const trace: string[] = []
  let builds = 0
  let releases = 0
  const base = Layer.mergeAll(
    Layer.succeed(LegacyTiming, { turn: () => Effect.void }),
    Layer.succeed(SubscriptionTimers, options.timers ?? { now: Effect.succeed(1000), after: () => Effect.succeed(Effect.void), every: () => Effect.succeed(Effect.void) }),
    Layer.succeed(SubscriptionEntropy, { subscriptionId: Effect.succeed('id'), leaseId: Effect.succeed('lease'), next: Effect.succeed(0.5) }),
    Layer.succeed(SubscriptionLog, { write: () => Effect.void }),
    Layer.succeed(SubscriptionDates, { parse: () => Effect.succeed(null) }),
    Layer.succeed(SubscriptionDispatch, { detach: () => Effect.void }),
    Layer.succeed(SubscriptionPolicyHistory, { contains: () => Effect.succeed(false) }),
    Layer.succeed(SubscriptionQueue, { enqueue: () => Effect.sync(() => { trace.push('native-admission'); return 'task' }),
      historyContains: () => Effect.succeed(false), taskLookupAvailable: true, taskExists: () => Effect.succeed(false) }),
    Layer.succeed(SubscriptionFeed, { fetch: () => Effect.succeed({ items: [] }), probe: () => Effect.die('unused probe') }),
    Layer.succeed(ProfileFeed, { configured: true, available: true, fetch: () => Effect.succeed({ items: [], categoryErrors: {} }) }),
    options.leader ?? Layer.succeed(SubscriptionLeader, { isLeader: Effect.gen(function* () {
      yield* options.probe ?? Effect.void
      const context = yield* OwnerContext
      const prevent = yield* Scheduler.PreventSchedulerYield
      trace.push(`context:${context}:${prevent}`)
      return false
    }), tryAcquire: Effect.die('unused acquire'), heartbeat: Effect.succeed(false),
      release: Effect.sync(() => { trace.push('stop') }), fence: Effect.void, dispose: Effect.sync(() => { trace.push('stop') }), observe: Effect.die('unused observe') }),
    CheckCancellationLive.pipe(Layer.provide(FeedCancellationLive)),
    Layer.succeed(SubscriptionStore, {
      list: Effect.sync(() => [row]), get: id => Effect.sync(() => { trace.push('get'); return id === row.id ? row : null }),
      findDuplicateFeed: () => Effect.sync(() => { trace.push('duplicate'); return null }),
      add: () => Effect.succeed(row), update: (_id, patch) => Effect.sync(() => {
        trace.push('update'); return { ...row, ...patch }
      }).pipe(Effect.flatMap(S.decodeUnknownEffect(StoredSubscriptionWithItems)), Effect.tap(value => Effect.sync(() => { row = value })), Effect.orDie), remove: () => Effect.succeed(true), replaceItems: () => Effect.void, mergeItems: () => Effect.void,
      markItemQueued: () => Effect.sync(() => { trace.push('mark') }), clearQueueLinks: () => Effect.succeed(0), clearOrphanedQueueLinks: () => Effect.as(options.reconcile ?? Effect.void, 0),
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
  assert.strictEqual(Object.hasOwn(first, 'nextCheckAt'), true)
  assert.strictEqual(first.nextCheckAt, undefined)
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


it.effect('releases the graph even when native disposal defects', Effect.fnUntraced(function* () {
  const input = fixture()
  const sentinel = new Error('stop-finalizer')
  const failing = Layer.effect(Subscriptions, Effect.map(Subscriptions, native => ({ ...native, dispose: Effect.die(sentinel) }))).pipe(Layer.provide(input.layer))
  const owner = createDesktopSubscriptionOwner({ layer: failing })
  const exit = yield* Effect.exit(owner.dispose)
  assert.strictEqual(Exit.isFailure(exit), true)
  if (Exit.isFailure(exit)) assert.strictEqual(Cause.squash(exit.cause), sentinel)
  assert.strictEqual(input.releases(), 1)
}))


class OwnerConsumer extends Context.Service<OwnerConsumer, { readonly api: Subscriptions['Service'] }>()('test/OwnerConsumer') {}
const consumerLayer = Layer.effect(OwnerConsumer, Effect.map(Subscriptions, api => ({ api })))

it.effect('FIX1 captures owner policy across consuming layers while preserving invocation spans', Effect.fnUntraced(function* () {
  const ownerLogs: unknown[] = []
  const callerLogs: unknown[] = []
  const observations: Array<{ context: string; prevent: boolean; span: string | undefined }> = []
  const input = fixture({ probe: Effect.gen(function* () {
    const context = yield* OwnerContext
    const prevent = yield* Scheduler.PreventSchedulerYield
    const span = yield* Effect.serviceOption(Tracer.ParentSpan)
    observations.push({ context, prevent, span: span._tag === 'Some' && span.value._tag === 'Span' ? span.value.name : undefined })
    yield* Effect.logInfo('owner-check')
  }) })
  const owner = createDesktopSubscriptionOwner({ layer: input.layer.pipe(Layer.provideMerge(Logger.layer([Logger.make(options => { ownerLogs.push(options.message) })]))) })
  const consumer = yield* OwnerConsumer.pipe(Effect.provide(consumerLayer.pipe(Layer.provide(owner.layer))))
  assert.strictEqual(consumer.api, owner.native)
  owner.legacy.on('changed', () => { assert.strictEqual(owner.legacy.isLeader(), false) })
  yield* Effect.gen(function* () {
    yield* consumer.api.isLeader
    yield* consumer.api.updateDesktop({ id: 'sub', title: 'through consumer' })
  }).pipe(Effect.withSpan('invocation'), Effect.provide(Logger.layer([Logger.make(options => { callerLogs.push(options.message) })])))
  assert.deepStrictEqual(observations.map(value => [value.context, value.prevent]), [['owner', true], ['owner', true]])
  assert.strictEqual(observations[0]?.span, 'invocation')
  assert.strictEqual(ownerLogs.length, 2)
  assert.strictEqual(callerLogs.length, 0)
  assert.strictEqual((yield* owner.native.get({ id: 'sub' })).title, 'through consumer')
  assert.strictEqual(input.builds(), 1)
  yield* owner.dispose
}))

it.effect('FIX1 disposal retires every native and legacy registration and refuses later registration', Effect.fnUntraced(function* () {
  const owner = createDesktopSubscriptionOwner(fixture())
  let nativeCalls = 0
  let legacyCalls = 0
  yield* owner.native.on({ emit: () => Effect.sync(() => { nativeCalls++ }) })
  owner.legacy.on('changed', () => { legacyCalls++ })
  yield* owner.native.updateDesktop({ id: 'sub' })
  yield* owner.dispose
  yield* owner.dispose
  yield* owner.native.on({ emit: () => Effect.sync(() => { nativeCalls++ }) })
  yield* owner.native.updateDesktop({ id: 'sub' })
  assert.strictEqual(nativeCalls, 1)
  assert.strictEqual(legacyCalls, 1)
}))

for (const schedulerFails of [false, true]) {
it.effect(`FIX1 real leader disposal cancels heartbeat despite lease-CAS failure; scheduler failure ${schedulerFails}`, Effect.fnUntraced(function* () {
  const original = new Error('release-CAS')
  const cancellationFailure = new Error('scheduler-cancel')
  const cancelled: string[] = []
  let state = LeaderState.make({ kind: null, pid: null, startedAt: null, heartbeatAt: null, lockExpiresAt: null, leaseId: null, preferred: null })
  const timers = SubscriptionTimers.of({ now: Effect.succeed(1000),
    after: () => Effect.succeed(Effect.sync(() => { cancelled.push('scheduler') }).pipe(Effect.andThen(schedulerFails ? Effect.fail(HostFailure.make({ original: cancellationFailure, legacyMessage: cancellationFailure.message })) : Effect.void))),
    every: () => Effect.succeed(Effect.sync(() => { cancelled.push('heartbeat') })),
  })
  const dependencies = Layer.mergeAll(
    Layer.succeed(SubscriptionTimers, timers),
    Layer.succeed(SubscriptionEntropy, { subscriptionId: Effect.succeed('id'), leaseId: Effect.succeed('lease'), next: Effect.succeed(0.5) }),
    Layer.succeed(SubscriptionLog, { write: () => Effect.void }),
    Layer.succeed(LeaderStateSink, { emit: () => Effect.void }),
    Layer.succeed(SubscriptionMeta, { readLeader: Effect.sync(() => state), readPreferred: Effect.succeed(null), writePreferred: () => Effect.void,
      casLeader: request => request.next.leaseId === null ? Effect.fail(HostFailure.make({ original, legacyMessage: original.message })) : Effect.sync(() => {
        state = LeaderState.make({ ...request.next, preferred: null }); return true
      }),
    }),
  )
  const input = fixture({ timers, leader: leaderLayer({ kind: 'desktop', pid: 1 }).pipe(Layer.provide(dependencies)) })
  const owner = createDesktopSubscriptionOwner(input)
  yield* owner.native.start
  const exit = yield* Effect.exit(owner.dispose)
  assert.strictEqual(Exit.isFailure(exit), true)
  assert.deepStrictEqual(cancelled, ['scheduler', 'heartbeat'])
  if (Exit.isFailure(exit)) {
    const defects = exit.cause.reasons.flatMap(reason => reason._tag === 'Die' ? [reason.defect] : [])
    assert.deepStrictEqual(defects, schedulerFails ? [cancellationFailure, original] : [original])
  }
  assert.strictEqual(yield* owner.native.isLeader, false)
  yield* owner.dispose
  assert.deepStrictEqual(cancelled, ['scheduler', 'heartbeat'])
  assert.strictEqual(input.releases(), 1)
}))

}

for (const held of ['lease-cas', 'heartbeat-timer', 'reconcile', 'scheduler-timer'] as const) {
it.effect(`FIX2 disposal fences a native start whose ${held} acquisition completes after closure`, Effect.fnUntraced(function* () {
  const reached = yield* Deferred.make<void>()
  const gate = yield* Deferred.make<void>()
  const hold = (point: typeof held) => held === point ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(gate))) : Effect.void
  const acquired: string[] = []
  const cancelled: string[] = []
  const announced: boolean[] = []
  const handle = (name: string) => Effect.sync(() => { acquired.push(name); return Effect.sync(() => { cancelled.push(name) }) })
  let state = LeaderState.make({ kind: null, pid: null, startedAt: null, heartbeatAt: null, lockExpiresAt: null, leaseId: null, preferred: null })
  const timers = SubscriptionTimers.of({ now: Effect.succeed(1000),
    after: () => hold('scheduler-timer').pipe(Effect.andThen(handle('scheduler'))),
    every: () => hold('heartbeat-timer').pipe(Effect.andThen(handle('heartbeat'))),
  })
  const dependencies = Layer.mergeAll(
    Layer.succeed(SubscriptionTimers, timers),
    Layer.succeed(SubscriptionEntropy, { subscriptionId: Effect.succeed('id'), leaseId: Effect.succeed('lease'), next: Effect.succeed(0.5) }),
    Layer.succeed(SubscriptionLog, { write: () => Effect.void }),
    Layer.succeed(LeaderStateSink, { emit: (_state, isLeader) => Effect.sync(() => { announced.push(isLeader) }) }),
    Layer.succeed(SubscriptionMeta, { readLeader: Effect.sync(() => state), readPreferred: Effect.succeed(null), writePreferred: () => Effect.void,
      casLeader: request => (request.next.leaseId === null ? Effect.void : hold('lease-cas')).pipe(Effect.andThen(Effect.sync(() => {
        if (request.expectedLeaseId !== state.leaseId) return false
        state = LeaderState.make({ ...request.next, preferred: null }); return true
      }))),
    }),
  )
  const input = fixture({ timers, reconcile: hold('reconcile'), leader: leaderLayer({ kind: 'desktop', pid: 1 }).pipe(Layer.provide(dependencies)) })
  const owner = createDesktopSubscriptionOwner(input)
  const start = yield* Effect.forkChild(owner.native.start)
  yield* Deferred.await(reached)
  const announcedBeforeClosure = announced.length
  // The scheduler-timer hold is inside timers.after. Dispose adopts that cancel,
  // so it stays open until the handle exists. Open the gate while dispose runs.
  if (held === 'scheduler-timer') {
    const closing = yield* Effect.forkChild(owner.dispose)
    yield* Effect.yieldNow
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(closing)
  } else {
    yield* owner.dispose
    assert.strictEqual(input.releases(), 1)
    yield* Deferred.succeed(gate, undefined)
  }
  yield* Fiber.join(start)
  yield* owner.dispose
  assert.strictEqual(yield* owner.native.isLeader, false)
  assert.strictEqual(state.leaseId, null)
  assert.deepStrictEqual(acquired, { 'lease-cas': [], 'heartbeat-timer': ['heartbeat'], reconcile: ['heartbeat'], 'scheduler-timer': ['heartbeat', 'scheduler'] }[held])
  assert.deepStrictEqual(cancelled, acquired)
  assert.strictEqual(announced.slice(announcedBeforeClosure).includes(true), false)
  assert.strictEqual(input.releases(), 1)
}))
}

for (const disposalFails of [false, true]) {
it.effect(`FIX2 binding release drops facade registrations; disposal fails ${disposalFails}`, Effect.fnUntraced(function* () {
  const input = fixture()
  const sentinel = new Error('dispose-failure')
  const owner = createDesktopSubscriptionOwner({ layer: disposalFails
    ? Layer.effect(Subscriptions, Effect.map(Subscriptions, native => ({ ...native, dispose: Effect.die(sentinel) }))).pipe(Layer.provide(input.layer))
    : input.layer })
  // White-box read: the facade's registrations are private and otherwise unobservable after disposal.
  const registrations = (): number => {
    const sinks: unknown = Reflect.get(owner.legacy, 'sinks')
    return Array.isArray(sinks) ? sinks.length : -1
  }
  owner.legacy.on('changed', () => undefined)
  owner.legacy.on('changed', () => undefined)
  assert.strictEqual(registrations(), 2)
  const exit = yield* Effect.exit(owner.dispose)
  assert.strictEqual(Exit.isFailure(exit), disposalFails)
  if (Exit.isFailure(exit)) assert.strictEqual(Cause.squash(exit.cause), sentinel)
  assert.strictEqual(registrations(), 0)
  assert.strictEqual(input.releases(), 1)
}))
}

type RacePoint = 'lease-cas' | 'release-cas' | 'heartbeat-timer' | 'scheduler-cancel' | 'acquire-log' | 'after-body'
const vacant = LeaderState.make({ kind: null, pid: null, startedAt: null, heartbeatAt: null, lockExpiresAt: null, leaseId: null, preferred: null })
const foreign = LeaderState.make({ kind: 'api', pid: 2, startedAt: 1000, heartbeatAt: 1000, lockExpiresAt: 91000, leaseId: 'foreign', preferred: null })

const raceHarness = Effect.fnUntraced(function* (held: ReadonlyArray<RacePoint>, fenceCancel: Effect.Effect<void> = Effect.void) {
  const gates = MutableHashMap.empty<RacePoint, { reached: Deferred.Deferred<void>; gate: Deferred.Deferred<void> }>()
  for (const point of held) MutableHashMap.set(gates, point, { reached: yield* Deferred.make<void>(), gate: yield* Deferred.make<void>() })
  const hold = (point: RacePoint) => Effect.suspend(() => {
    const entry = Option.getOrUndefined(MutableHashMap.get(gates, point))
    return entry === undefined ? Effect.void : Deferred.succeed(entry.reached, undefined).pipe(Effect.andThen(Deferred.await(entry.gate)))
  })
  const gate = (point: RacePoint) => Effect.suspend(() => {
    const entry = Option.getOrUndefined(MutableHashMap.get(gates, point))
    return entry === undefined ? Effect.die(`unheld ${point}`) : Effect.succeed(entry)
  })
  const record = {
    state: vacant, cas: new Array<string>(), acquired: new Array<string>(), cancelled: new Array<string>(), logs: new Array<string>(),
    announced: new Array<{ state: LeaderState; isLeader: boolean; observedLeader: boolean }>(), reconciled: 0,
    observeLeader: Effect.succeed(false),
  }
  const handle = (name: string, cancel: Effect.Effect<void> = Effect.void) =>
    Effect.sync(() => { record.acquired.push(name); return cancel.pipe(Effect.andThen(Effect.sync(() => { record.cancelled.push(name) }))) })
  const timers = SubscriptionTimers.of({ now: Effect.succeed(1000),
    after: () => hold('after-body').pipe(Effect.andThen(handle('scheduler', fenceCancel.pipe(Effect.andThen(hold('scheduler-cancel')))))),
    every: () => hold('heartbeat-timer').pipe(Effect.andThen(handle('heartbeat'))),
  })
  const leader = leaderLayer({ kind: 'desktop', pid: 1 }).pipe(Layer.provide(Layer.mergeAll(
    Layer.succeed(SubscriptionTimers, timers),
    Layer.succeed(SubscriptionEntropy, { subscriptionId: Effect.succeed('id'), leaseId: Effect.succeed('lease'), next: Effect.succeed(0.5) }),
    Layer.succeed(SubscriptionLog, { write: (_level, message) => message === 'leader: acquired lease'
      ? Effect.sync(() => { record.logs.push(message) }).pipe(Effect.andThen(hold('acquire-log')))
      : Effect.sync(() => { record.logs.push(message) }) }),
    Layer.succeed(LeaderStateSink, { emit: (state, isLeader) => Effect.map(record.observeLeader, observedLeader => { record.announced.push({ state, isLeader, observedLeader }) }) }),
    Layer.succeed(SubscriptionMeta, { readLeader: Effect.sync(() => record.state), readPreferred: Effect.succeed(null), writePreferred: () => Effect.void,
      casLeader: request => hold(request.next.leaseId === null ? 'release-cas' : 'lease-cas').pipe(Effect.andThen(Effect.sync(() => {
        record.cas.push(request.next.leaseId === null ? `release:${request.expectedLeaseId}` : `acquire:${request.next.leaseId}`)
        if (request.expectedLeaseId !== record.state.leaseId) return false
        record.state = LeaderState.make({ ...request.next, preferred: null }); return true
      }))),
    }),
  )))
  const input = fixture({ timers, leader, reconcile: Effect.sync(() => { record.reconciled++ }) })
  return { record, leader, input,
    reached: (point: RacePoint) => Effect.flatMap(gate(point), entry => Deferred.await(entry.reached)),
    release: (point: RacePoint) => Effect.flatMap(gate(point), entry => Deferred.succeed(entry.gate, undefined)) }
})

it.effect('FIX3 core disposal fences leadership before awaiting a suspending scheduler cancel', Effect.fnUntraced(function* () {
  const race = yield* raceHarness(['lease-cas', 'scheduler-cancel'])
  const { record } = race
  record.state = foreign
  const owner = createDesktopSubscriptionOwner(race.input)
  record.observeLeader = Effect.orDie(owner.native.isLeader)
  yield* owner.native.start
  assert.deepStrictEqual(record.acquired, ['scheduler'])
  record.state = vacant
  const start = yield* Effect.forkChild(owner.native.start)
  yield* race.reached('lease-cas')
  const closing = yield* Effect.forkChild(owner.dispose)
  yield* race.reached('scheduler-cancel')
  const announcedBeforeClosure = record.announced.length
  yield* race.release('lease-cas')
  yield* Fiber.join(start)
  const duringClosure = { isLeader: yield* owner.native.isLeader, acquired: [...record.acquired], cas: [...record.cas],
    acquiredLog: record.logs.includes('leader: acquired lease'), announced: record.announced.slice(announcedBeforeClosure), reconciled: record.reconciled }
  yield* race.release('scheduler-cancel')
  yield* Fiber.join(closing)
  assert.deepStrictEqual(duringClosure, { isLeader: false, acquired: ['scheduler'], cas: ['acquire:lease', 'release:lease'],
    acquiredLog: false, announced: [{ state: vacant, isLeader: false, observedLeader: false }], reconciled: 1 })
  yield* owner.dispose
  assert.strictEqual(yield* owner.native.isLeader, false)
  assert.strictEqual(record.state.leaseId, null)
  assert.deepStrictEqual(record.cancelled, ['scheduler'])
  assert.deepStrictEqual(record.cas, ['acquire:lease', 'release:lease'])
  assert.strictEqual(record.announced.slice(announcedBeforeClosure).some(entry => entry.isLeader || entry.observedLeader), false)
  assert.strictEqual(race.input.releases(), 1)
}))

it.effect('FIX3 interrupting start during the late relinquish still clears the persisted lease', Effect.fnUntraced(function* () {
  const race = yield* raceHarness(['lease-cas', 'release-cas'])
  const { record } = race
  const owner = createDesktopSubscriptionOwner(race.input)
  const start = yield* Effect.forkChild(owner.native.start)
  yield* race.reached('lease-cas')
  yield* owner.dispose
  yield* race.release('lease-cas')
  yield* race.reached('release-cas')
  const interrupting = yield* Effect.forkChild(Fiber.interrupt(start), { startImmediately: true })
  yield* race.release('release-cas')
  yield* Fiber.join(interrupting)
  assert.strictEqual(Exit.hasInterrupts(yield* Fiber.await(start)), true)
  assert.strictEqual(record.state.leaseId, null)
  assert.deepStrictEqual(record.cas, ['acquire:lease', 'release:lease'])
  assert.deepStrictEqual(record.acquired, [])
  assert.strictEqual(yield* owner.native.isLeader, false)
  assert.strictEqual(record.reconciled, 0)
}))

it.effect('FIX3 start after disposal makes no lease, reconciliation or timer call', Effect.fnUntraced(function* () {
  const race = yield* raceHarness([])
  const { record } = race
  const owner = createDesktopSubscriptionOwner(race.input)
  yield* owner.dispose
  yield* owner.native.start
  assert.deepStrictEqual(record.cas, [])
  assert.strictEqual(record.reconciled, 0)
  assert.deepStrictEqual(record.acquired, [])
  assert.deepStrictEqual(record.announced, [])
  assert.strictEqual(record.state.leaseId, null)
}))

for (const held of ['lease-cas', 'heartbeat-timer'] as const) {
it.effect(`FIX3 disposal during ${held} acquisition skips reconciliation and scheduling`, Effect.fnUntraced(function* () {
  const race = yield* raceHarness([held])
  const { record } = race
  const owner = createDesktopSubscriptionOwner(race.input)
  const start = yield* Effect.forkChild(owner.native.start)
  yield* race.reached(held)
  yield* owner.dispose
  yield* race.release(held)
  yield* Fiber.join(start)
  assert.deepStrictEqual(record.cas, ['acquire:lease', 'release:lease'])
  assert.strictEqual(record.reconciled, 0)
  assert.deepStrictEqual(record.acquired, held === 'heartbeat-timer' ? ['heartbeat'] : [])
  assert.deepStrictEqual(record.cancelled, record.acquired)
  assert.strictEqual(record.state.leaseId, null)
}))

it.effect(`FIX3 a lease won during ${held} after closure is announced once as lost with a fresh snapshot`, Effect.fnUntraced(function* () {
  const race = yield* raceHarness([held])
  const { record } = race
  record.state = foreign
  yield* Effect.gen(function* () {
    const leader = yield* SubscriptionLeader
    record.observeLeader = Effect.orDie(leader.isLeader)
    assert.deepStrictEqual(yield* leader.tryAcquire, { acquired: false, state: foreign })
    record.state = vacant
    const acquiring = yield* Effect.forkChild(leader.tryAcquire)
    yield* race.reached(held)
    const announcedBeforeClosure = record.announced.length
    yield* leader.dispose
    yield* race.release(held)
    assert.deepStrictEqual(yield* Fiber.join(acquiring), { acquired: false, state: vacant })
    assert.deepStrictEqual(record.announced.slice(announcedBeforeClosure), [{ state: vacant, isLeader: false, observedLeader: false }])
    assert.deepStrictEqual(record.cas, ['acquire:lease', 'release:lease'])
    assert.strictEqual(record.state.leaseId, null)
  }).pipe(Effect.provide(race.leader))
}))
}

it.effect('R1 disposal during the acquisition log does not emit leadership', Effect.fnUntraced(function* () {
  const race = yield* raceHarness(['acquire-log'])
  const { record } = race
  yield* Effect.gen(function* () {
    const leader = yield* SubscriptionLeader
    const acquiring = yield* Effect.forkChild(leader.tryAcquire)
    yield* race.reached('acquire-log')
    yield* leader.dispose
    yield* race.release('acquire-log')
    assert.deepStrictEqual(yield* Fiber.join(acquiring), { acquired: false, state: vacant })
    assert.strictEqual(record.announced.some(entry => entry.isLeader), false)
    assert.strictEqual(record.logs.includes('leader: acquired lease'), true)
  }).pipe(Effect.provide(race.leader))
}))

it.effect('R2 an interrupt during the heartbeat timer still stores the cancel', Effect.fnUntraced(function* () {
  const race = yield* raceHarness(['heartbeat-timer'])
  const { record } = race
  yield* Effect.gen(function* () {
    const leader = yield* SubscriptionLeader
    const acquiring = yield* Effect.forkChild(leader.tryAcquire)
    yield* race.reached('heartbeat-timer')
    const interrupting = yield* Effect.forkChild(Fiber.interrupt(acquiring))
    yield* Effect.yieldNow
    yield* Effect.yieldNow
    yield* Effect.yieldNow
    assert.strictEqual(acquiring.pollUnsafe(), undefined)
    yield* race.release('heartbeat-timer')
    yield* Fiber.join(interrupting)
    assert.strictEqual(record.acquired.includes('heartbeat'), true)
    assert.strictEqual(yield* leader.isLeader, true)
    yield* leader.dispose
    assert.strictEqual(record.cancelled.includes('heartbeat'), true)
    assert.strictEqual(record.state.leaseId, null)
  }).pipe(Effect.provide(race.leader))
}))

it.effect('R3 a throwing cancel inside the fence fails dispose', Effect.fnUntraced(function* () {
  const fenceCancel = Effect.sync(() => { throw new Error('fence-cancel') })
  const race = yield* raceHarness(['after-body'], fenceCancel)
  const owner = createDesktopSubscriptionOwner(race.input)
  const start = yield* Effect.forkChild(owner.native.start)
  yield* race.reached('after-body')
  const closing = yield* Effect.forkChild(owner.dispose)
  yield* Effect.yieldNow
  yield* race.release('after-body')
  const startExit = yield* Fiber.await(start)
  const closeExit = yield* Fiber.await(closing)
  assert.strictEqual(Exit.isSuccess(startExit), true)
  assert.strictEqual(Exit.isFailure(closeExit), true)
  if (Exit.isFailure(closeExit)) {
    const defect = Cause.squash(closeExit.cause)
    assert.strictEqual(defect instanceof Error && defect.message === 'fence-cancel', true)
  }
}))

it.effect('N6 a recording cancel proves election.dispose runs before the adopted scheduler cancel', Effect.fnUntraced(function* () {
  const race = yield* raceHarness(['after-body'], Effect.void)
  const { record } = race
  const owner = createDesktopSubscriptionOwner(race.input)
  const start = yield* Effect.forkChild(owner.native.start)
  yield* race.reached('after-body')
  const closing = yield* Effect.forkChild(owner.dispose)
  yield* Effect.yieldNow
  yield* race.release('after-body')
  const startExit = yield* Fiber.await(start)
  const closeExit = yield* Fiber.await(closing)
  assert.strictEqual(Exit.isSuccess(startExit), true)
  assert.strictEqual(Exit.isSuccess(closeExit), true)
  assert.strictEqual(record.cancelled.includes('heartbeat'), true)
  assert.strictEqual(record.cancelled.includes('scheduler'), true)
  assert.strictEqual(record.cancelled.indexOf('heartbeat') < record.cancelled.indexOf('scheduler'), true)
}))

it.effect('R4 refresh returns not-found when the core is disposed', Effect.fnUntraced(function* () {
  const input = fixture()
  const owner = createDesktopSubscriptionOwner(input)
  yield* owner.dispose
  input.trace.length = 0
  const disposedRefresh = yield* Effect.result(owner.native.refresh({ id: 'sub' }))
  if (Result.isFailure(disposedRefresh) && disposedRefresh.failure instanceof SubscriptionNotFound) {
    assert.strictEqual(S.is(SubscriptionNotFound)(disposedRefresh.failure), true)
    assert.strictEqual(disposedRefresh.failure.legacyMessage, 'Subscription not found: sub')
  } else {
    assert.strictEqual(false, true)
  }
  assert.deepStrictEqual(input.trace, [])
}))

const legacyOptions = (): SubscriptionsApiOptions => ({ kind: 'desktop', pid: 1, store: host().store,
  metaStore: new InMemoryMetaStore(), fetcher: { fetch: () => Promise.resolve({ items: [] }) }, enqueueItem: () => Promise.resolve(null),
})
for (const variant of ['own-data', 'own-accessor', 'inherited-accessor', 'proxy']) {
  it(`FIX1 legacy constructor preserves reads and initialization: ${variant}`, () => {
    assert.strictEqual(SubscriptionsApi.length, 1)
    const expected: string[] = []
    new SubscriptionsApi(new Proxy(legacyOptions(), { get: (target, key, receiver) => {
      expected.push(`get:${String(key)}`); return Reflect.get(target, key, receiver)
    } }))
    const reads: string[] = []
    const options = legacyOptions()
    if (variant === 'own-data') Object.defineProperty(options, 'runtime', { value: undefined })
    if (variant === 'own-accessor') Object.defineProperty(options, 'runtime', { get: () => { reads.push('runtime-getter'); return undefined } })
    if (variant === 'inherited-accessor') Object.setPrototypeOf(options, { get runtime() { reads.push('runtime-getter'); return undefined } })
    const api = new SubscriptionsApi(new Proxy(options, {
      get: (target, key, receiver) => { reads.push(`get:${String(key)}`); return Reflect.get(target, key, receiver) },
      has: (target, key) => { reads.push(`has:${String(key)}`); return Reflect.has(target, key) },
    }))
    assert.strictEqual(api.isLeader(), false)
    assert.deepStrictEqual(reads, expected)
  })
}


it('FIX1 new desktop preference fields satisfy the compiler exact-optional law', () => {
  execFileSync(NODE, ['--import', 'tsx', '--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import fs from 'node:fs'
    import * as Effect from 'effect/Effect'
    import { CompilerHost } from './tooling/standards/src/compiler/CompilerHost.service.ts'
    import { CompilerHostLive } from './tooling/standards/src/compiler/CompilerHost.layer.ts'
    import { inspectLaws } from './tooling/standards/src/LawRules.ts'
    const file = fs.realpathSync('packages/subscriptions-core/src/Subscription.model.ts')
    const text = fs.readFileSync(file, 'utf8')
    const start = text.indexOf('export const DesktopSubscriptionUpdateInput')
    const end = text.indexOf('export type DesktopSubscriptionUpdateInput', start)
    const observations = await Effect.runPromise(Effect.gen(function* () {
      const compiler = yield* CompilerHost
      const session = yield* compiler.open(fs.realpathSync('packages/subscriptions-core/tsconfig.json'))
      return inspectLaws(file, yield* session.laws(file))
    }).pipe(Effect.scoped, Effect.provide(CompilerHostLive)))
    assert.deepEqual(observations.filter(row => row.rule === 'R10' && row.range.start.offset >= start && row.range.start.offset < end), [])
  `], { cwd: fileURLToPath(new URL('../../../', import.meta.url)), stdio: 'pipe' })
}, 30000)

it.effect('FIX1 desktop preference codecs preserve omitted and own-undefined keys', Effect.fnUntraced(function* () {
  for (const field of ['downloadType', 'downloadQuality', 'downloadContainer']) {
    for (const input of [{}, { [field]: undefined }, { [field]: 'retained' }]) {
      const encoded = yield* S.encodeEffect(DesktopSubscriptionUpdateInput)(input)
      const decoded = yield* S.decodeUnknownEffect(DesktopSubscriptionUpdateInput)(encoded)
      assert.strictEqual(Object.hasOwn(encoded, field), Object.hasOwn(input, field))
      assert.strictEqual(Object.hasOwn(decoded, field), Object.hasOwn(input, field))
      assert.deepStrictEqual(decoded, input)
    }
  }
}))
