import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import * as Stream from 'effect/Stream'
import { makeSubscriptions } from '../src/main/ipc/DocumentSubscriptions.service'
import { subscriptionDeliveryLayer } from '../src/main/ipc/SubscriptionDelivery.layer'
import { DesktopSubscriptions } from '../src/main/lib/DesktopSubscriptions.service'
import { OriginalFailure } from '../src/main/lib/OriginalFailure.errors'
import { DeliveryError } from '../src/renderer/src/transport/DocumentDelivery.errors'
import {
  CreateSubscription,
  DesktopSubscription
} from '../src/shared/subscriptions/Subscription.model'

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

const handlerOf = (context, tag) => {
  const raw = context.mapUnsafe.get(`effect/rpc/Rpc/${tag}`)
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('handler' in raw) ||
    typeof raw.handler !== 'function'
  ) {
    throw new Error(`missing ${tag}`)
  }
  return raw.handler
}

test('IR2 install failure before ownRelease keeps failed releases empty and later registration succeeds', async () => {
  const documents = makeSubscriptions({
    identity: { document: 'document', client: 'client', generation: 1, epoch: 'epoch' },
    onTerminal: () => undefined
  })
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
        const built = yield* Layer.build(
          subscriptionDeliveryLayer({
            documents,
            install: (_publish, ownRelease) => {
              installs += 1
              if (installs === 1) {
                throw new Error('probe')
              }
              ownRelease(() => undefined)
            }
          }).pipe(Layer.provide(Layer.succeed(DesktopSubscriptions, desktop)))
        )
        const changes = handlerOf(built, 'Subscriptions.Changes')
        const failed = yield* Stream.runCollect(Stream.take(changes(), 1)).pipe(Effect.result)
        const releasesAfterFailure = documents.stats().failedReleases
        const first = yield* Stream.runHead(changes())
        const releasesAfterRetry = documents.stats().failedReleases
        const subscriptions = yield* documents.acquire(
          'subscriptions',
          () => undefined,
          (value) => ({
            value,
            bytes: 1
          })
        )
        const downloads = yield* documents.acquire(
          'downloads',
          () => undefined,
          (value) => ({ value, bytes: 1 })
        )
        const list = handlerOf(built, 'Subscriptions.List')
        const closed = yield* list({ token: { ...subscriptions.token, serial: 99 } }).pipe(
          Effect.result
        )
        const callsAfterClosed = listCalls.count
        const listed = yield* list({ token: subscriptions.token })
        const resolved = yield* handlerOf(
          built,
          'Subscriptions.Resolve'
        )({ url: 'https://fixture.invalid' }).pipe(Effect.result)
        const created = yield* handlerOf(
          built,
          'Subscriptions.Create'
        )({
          input: CreateSubscription.make({ url: 'https://fixture.invalid' }),
          delivery: { subscriptions: subscriptions.token, downloads: downloads.token }
        })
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
