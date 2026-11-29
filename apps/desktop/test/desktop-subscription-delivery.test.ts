import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Headers from 'effect/http/Headers'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import { ServerClient } from 'effect/rpc/Rpc'
import { RequestId } from 'effect/rpc/RpcMessage'
import * as Stream from 'effect/Stream'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service'
import { makeAdmission } from '../src/main/ipc/ElectronRpcAdmission.service'
import { ElectronRpcServer } from '../src/main/ipc/ElectronRpcServer.layer'
import {
  type AuthenticatedSubscriptionDeliveryOptions,
  subscriptionDeliveryLayer
} from '../src/main/ipc/SubscriptionDelivery.layer'
import { DesktopSubscriptions } from '../src/main/lib/DesktopSubscriptions.service'
import { OriginalFailure } from '../src/main/lib/OriginalFailure.errors'
import { makeOperations } from '../src/main/runtime/ApplicationOperations.layer'
import { ApplicationOperations } from '../src/main/runtime/ApplicationOperations.service'
import { DeliveryError } from '../src/renderer/src/transport/DocumentDelivery.errors'
import type { Token } from '../src/shared/DocumentDelivery.model'
import {
  CreateSubscription,
  DesktopSubscription,
  UpdateSubscription
} from '../src/shared/subscriptions/Subscription.model'
import { SubscriptionRpcs } from '../src/shared/subscriptions/Subscription.rpc'

const typed = DesktopSubscription.make({
  id: 's',
  title: 'fixture',
  sourceUrl: 'https://fixture.invalid',
  feedUrl: 'https://fixture.invalid/rss',
  platform: 'custom',
  keywords: [],
  tags: [],
  onlyDownloadLatest: false,
  autoDownload: false,
  enabled: true,
  status: 'idle',
  createdAt: 1,
  updatedAt: 2,
  sourceKind: 'feed',
  categories: [],
  items: []
})

const headers = Headers.empty
const options = { headers, requestId: RequestId('fixture'), client: new ServerClient(1) }
const unused = (): never => {
  throw new Error('unused fixture service')
}

const makeDelivery = Effect.fnUntraced(function* (
  desktop: DesktopSubscriptions['Service'],
  listen: AuthenticatedSubscriptionDeliveryOptions['listen'] = () => () => undefined
) {
  const session = 'window/document'
  const admission = makeAdmission()
  yield* admission.connect(session, 'window')
  const lease = yield* admission.admit({
    session,
    client: options.client.id,
    id: options.requestId,
    stream: true,
    discard: false
  })
  yield* Effect.addFinalizer(() => admission.disconnect(session))
  const downloadToken = yield* Deferred.make<Token>()
  const server = ElectronRpcServer.of({
    get protocol() {
      return unused()
    },
    terminate: unused,
    submitTermination: unused,
    onRequest: (effect) => effect,
    ownSubscription: (_headers, { registered }) =>
      registered.token.family === 'downloads'
        ? Deferred.succeed(downloadToken, registered.token).pipe(Effect.asVoid)
        : Effect.void,
    requestLease: () => Effect.succeed(lease),
    stats: unused
  })
  const streams = makeDownloadsStreams({ server, epoch: 'epoch', coalesce: unused })
  const operations = yield* makeOperations(admission.operationAccount)
  const handlers = yield* Layer.build(
    subscriptionDeliveryLayer({ streams, listen }).pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(DesktopSubscriptions, desktop),
          Layer.succeed(ElectronRpcServer, server),
          Layer.succeed(ApplicationOperations, operations)
        )
      )
    )
  )
  yield* streams
    .watchFamily(headers, 'downloads', () => () => undefined)
    .pipe(Stream.runDrain, Effect.forkScoped)
  const downloads = yield* Deferred.await(downloadToken)
  const documents = yield* streams.activeOwner(headers)
  const handler = <Tag extends Parameters<typeof SubscriptionRpcs.accessHandler>[0]>(tag: Tag) =>
    SubscriptionRpcs.accessHandler(tag).pipe(Effect.provideContext(handlers))
  return { documents, downloads, handler, drain: operations.drain }
})

test('IR2 install failure before ownRelease keeps failed releases empty and later registration succeeds', async () => {
  let installs = 0
  const listCalls = { count: 0 }
  const desktop = DesktopSubscriptions.of({
    list: Effect.sync(() => {
      listCalls.count += 1
      return [typed]
    }),
    resolve: () =>
      Effect.succeed({
        sourceUrl: 'https://fixture.invalid',
        feedUrl: 'https://fixture.invalid/rss',
        platform: 'custom',
        sourceKind: 'feed',
        availableCategories: []
      }),
    create: () =>
      Effect.fail(
        OriginalFailure.make({
          original: 'create',
          operation: 'create',
          legacyMessage: 'create failed'
        })
      ),
    createCompatibility: () => Effect.die('unused'),
    update: () => Effect.die('unused'),
    updateCompatibility: () => Effect.die('unused'),
    remove: () => Effect.die('unused'),
    refresh: () => Effect.die('unused'),
    queueItem: () => Effect.die('unused'),
    changes: Stream.empty
  })
  const checked = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { documents, downloads, handler, drain } = yield* makeDelivery(desktop, () => {
          installs += 1
          if (installs === 1) {
            throw new Error('probe')
          }
          return () => undefined
        })
        const changes = yield* handler('Subscriptions.Changes')
        const failed = yield* Stream.runCollect(Stream.take(changes(undefined, options), 1)).pipe(
          Effect.result
        )
        const releasesAfterFailure = documents.stats().failedReleases
        const first = yield* Stream.runHead(changes(undefined, options))
        const releasesAfterRetry = documents.stats().failedReleases
        const subscriptions = yield* documents.acquire(
          'subscriptions',
          () => undefined,
          (value) => ({ value, bytes: 1 })
        )
        const list = yield* handler('Subscriptions.List')
        const closed = yield* list({ token: { ...subscriptions.token, serial: 99 } }, options).pipe(
          Effect.result
        )
        const callsAfterClosed = listCalls.count
        const listed = yield* list({ token: subscriptions.token }, options)
        const resolve = yield* handler('Subscriptions.Resolve')
        const resolved = yield* resolve({ url: 'https://fixture.invalid' }, options).pipe(
          Effect.result
        )
        const create = yield* handler('Subscriptions.Create')
        const created = yield* create(
          {
            input: CreateSubscription.make({ url: 'https://fixture.invalid' }),
            delivery: { subscriptions: subscriptions.token, downloads }
          },
          options
        )
        yield* drain
        return {
          active: subscriptions.active,
          callsAfterClosed,
          closed,
          created,
          failed,
          first,
          releasesAfterFailure,
          releasesAfterRetry,
          listed,
          resolved
        }
      })
    )
  )
  assert.equal(Result.isFailure(checked.failed), true)
  if (Result.isFailure(checked.failed)) {
    assert.equal(checked.failed.failure instanceof DeliveryError, true)
    if (checked.failed.failure instanceof DeliveryError) {
      assert.equal(checked.failed.failure.reason, 'AcquisitionFailed')
    }
  }
  assert.equal(checked.releasesAfterFailure, 0)
  assert.equal(Option.isSome(checked.first), true)
  if (Option.isSome(checked.first)) {
    assert.equal(checked.first.value._tag, 'Registered')
  }
  assert.equal(checked.releasesAfterRetry, 0)
  assert.equal(checked.active, true)
  assert.equal(Result.isFailure(checked.closed), true)
  if (Result.isFailure(checked.closed) && checked.closed.failure instanceof DeliveryError) {
    assert.equal(checked.closed.failure.reason, 'RegistrationClosed')
  }
  assert.equal(checked.callsAfterClosed, 0)
  assert.equal(listCalls.count, 1)
  assert.equal(checked.listed.cuts.length, 0)
  assert.equal(checked.listed.exit._tag, 'Success')
  assert.equal(Result.isSuccess(checked.resolved), true)
  assert.equal(checked.created.exit._tag, 'Failure')
  assert.equal(checked.created.cuts.length, 2)
})

// Foundation already covers the closest IR2 cases. This file does not re-prove them:
// "fix3 reviewer survivors: duplicate logical completion is refused without replacing the first result"
// "review2 finding 7: auth registrations have independent count/byte admission and document retirement"
// "review2 finding 5: same-epoch replacement rejects old repair identity and bounded metadata fails visibly"
// "review2 finding 3: synchronous publication followed by installer defect releases acquired listener"
// "publication ownership: registration snapshots are immutable and share the common account"
// "fix3 R6: consumed RPC values release physical and decoded storage under sustained traffic"
// "fix3 R7: synchronous departure refuses acquisition and failed seventeenth release remains owned"
// None of those is a complete waiter-bounds plus mutation-replay proof.
test('IR1 Update, Remove, Refresh and QueueItem handlers call the matching desktop method', async () => {
  const calls: string[] = []
  const recordedUpdates: unknown[] = []
  const next = UpdateSubscription.make({ title: 'next' })
  const desktop = DesktopSubscriptions.of({
    list: Effect.succeed([typed]),
    resolve: () => Effect.die('unused'),
    create: () => Effect.die('unused'),
    createCompatibility: () => Effect.die('unused'),
    update: (id, patch) =>
      Effect.sync(() => {
        calls.push(`update:${id}`)
        recordedUpdates.push(patch)
        return undefined
      }),
    updateCompatibility: () => Effect.die('unused'),
    remove: (id) =>
      Effect.sync(() => {
        calls.push(`remove:${id}`)
        return true
      }),
    refresh: (id) =>
      Effect.sync(() => {
        calls.push(`refresh:${String(id)}`)
      }),
    queueItem: (id, itemId) =>
      Effect.sync(() => {
        calls.push(`queue:${id}:${itemId}`)
        return false
      }),
    changes: Stream.empty
  })
  const checked = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { documents, downloads, handler, drain } = yield* makeDelivery(desktop)
        const subscriptions = yield* documents.acquire(
          'subscriptions',
          () => undefined,
          (value) => ({ value, bytes: 1 })
        )
        const delivery = { subscriptions: subscriptions.token, downloads }
        const update = yield* handler('Subscriptions.Update')
        const updated = yield* update(
          { id: 's', updates: next, delivery: { subscriptions: subscriptions.token } },
          options
        )
        const remove = yield* handler('Subscriptions.Remove')
        const removed = yield* remove({ id: 's', delivery }, options)
        const refresh = yield* handler('Subscriptions.Refresh')
        const refreshed = yield* refresh({ id: 's', delivery }, options)
        const queueItem = yield* handler('Subscriptions.QueueItem')
        const queued = yield* queueItem({ id: 's', itemId: 'item', delivery }, options)
        yield* drain
        return {
          calls: [...calls],
          recordedUpdates: [...recordedUpdates],
          queued,
          refreshed,
          removed,
          updated
        }
      })
    )
  )
  assert.deepStrictEqual(checked.calls, ['update:s', 'remove:s', 'refresh:s', 'queue:s:item'])
  assert.equal(checked.recordedUpdates[0], next)
  assert.deepStrictEqual(checked.recordedUpdates, [next])
  assert.equal(checked.updated.exit._tag, 'Success')
  assert.equal(checked.removed.exit._tag, 'Success')
  assert.equal(checked.removed.exit.value, true)
  assert.equal(checked.refreshed.exit._tag, 'Success')
  assert.equal(checked.queued.exit._tag, 'Success')
  assert.equal(checked.queued.exit.value, false)
})

test('Changes retains exactly 256 pending snapshots while delivery of the first observation is held', async () => {
  let publish: ((snapshot: readonly (typeof typed)[]) => void) | undefined
  let releases = 0
  const desktop = DesktopSubscriptions.of({
    list: Effect.die('unexpected list'),
    resolve: unused,
    create: unused,
    createCompatibility: unused,
    update: unused,
    updateCompatibility: unused,
    remove: unused,
    refresh: unused,
    queueItem: unused,
    changes: Stream.empty
  })
  const observed = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        const registered = yield* Deferred.make<void>()
        const held = yield* Deferred.make<void>()
        const { handler } = yield* makeDelivery(desktop, (_account, send) => {
          publish = send
          return () => {
            releases += 1
          }
        })
        const changes = yield* handler('Subscriptions.Changes')
        const seen: number[] = []
        yield* changes(undefined, options).pipe(
          Stream.take(258),
          Stream.runForEach((event) => {
            if (event._tag === 'Registered') {
              return Deferred.succeed(registered, undefined)
            }
            return Effect.gen(function* () {
              seen.push(event.sequence)
              if (event.sequence === 1) {
                yield* Deferred.succeed(entered, undefined)
                yield* Deferred.await(resume)
              }
              if (event.sequence === 257) {
                yield* Deferred.succeed(held, undefined)
              }
            })
          }),
          Effect.ensuring(Deferred.succeed(held, undefined)),
          Effect.forkScoped
        )
        yield* Deferred.await(registered)
        assert.ok(publish)
        publish([typed])
        yield* Deferred.await(entered)
        for (let i = 0; i < 256; i++) {
          publish([typed])
        }
        yield* Deferred.succeed(resume, undefined)
        yield* Deferred.await(held)
        return seen
      })
    )
  )
  assert.deepEqual(
    observed,
    Array.from({ length: 257 }, (_, index) => index + 1)
  )
  assert.equal(releases, 1)
})
