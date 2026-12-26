import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Result from 'effect/Result'
import * as Stream from 'effect/Stream'
import { makeSubscriptions } from '../../src/main/ipc/DocumentSubscriptions.service.js'
import { snapshotPublication } from '../../src/main/ipc/Publication.service.js'
import {
  makeRetentionLedger,
  measureValue
} from '../../src/renderer/src/transport/ElectronRpc.model.js'
import { sameObservation } from '../../src/renderer/src/transport/RpcCensus.model.js'
import * as Reference from './observation-reference.mjs'
import { random, randomValue } from './random-values.mjs'

const deepFrozen = (value) =>
  value === null ||
  typeof value !== 'object' ||
  (Object.isFrozen(value) && Reflect.ownKeys(value).every((key) => deepFrozen(value[key])))

// Before, an event was packed, unpacked and compared with the original.
const reference = (value) => {
  const exit = Effect.runSyncExit(Effect.flatMap(Reference.pack(value), Reference.unpack))
  return Exit.isSuccess(exit) && sameObservation({ left: value, right: exit.value })
    ? { value: exit.value }
    : undefined
}

it('copies and refuses random events exactly as the wire round trip did', () => {
  const rng = random(11)
  const ledger = makeRetentionLedger()
  const account = ledger.forWindow('w')
  let refused = 0
  for (let round = 0; round < 1500; round++) {
    const value = randomValue(rng, round % 2 === 0 ? 0 : 0.04)
    const expected = reference(value)
    const actual = snapshotPublication({ value, account })
    assert.equal(Result.isSuccess(actual), expected !== undefined, `round ${round}`)
    if (expected === undefined) {
      refused++
      assert.equal(actual.failure.reason, 'ObservationEncodingFailed')
    } else {
      const copy = actual.success
      assert(sameObservation({ left: copy.value, right: expected.value }), `value ${round}`)
      assert(isDeepStrictEqual(copy.value, expected.value), `prototypes ${round}`)
      assert(deepFrozen(copy.value))
      assert.equal(copy.bytes, measureValue(value))
      assert.equal(ledger.stats().data, copy.bytes)
      copy.release()
    }
    assert.equal(ledger.stats().data, 0)
  }
  assert(refused > 50)
})

it('refuses too deep events and does not run a getter', () => {
  const account = makeRetentionLedger().forWindow('w')
  const nested = (depth) => Array.from({ length: depth }).reduce((value) => [value], null)
  assert(Result.isSuccess(snapshotPublication({ value: nested(64), account })))
  assert(Result.isFailure(snapshotPublication({ value: nested(65), account })))
  const value = {
    get key() {
      throw new Error('a getter must not run')
    }
  }
  assert(Result.isFailure(snapshotPublication({ value: [value], account })))
})

const partial = (segments, words) => ({
  kind: 'partial',
  segments: Array.from({ length: segments }, (_, segment) => ({
    start: segment * 4.5,
    end: segment * 4.5 + 4.25,
    text: 'synthetic words '.repeat(5),
    words: Array.from({ length: words }, (_, word) => ({
      text: ` word${word}`,
      start: segment * 4.5 + word * 0.35,
      end: segment * 4.5 + word * 0.35 + 0.3
    }))
  }))
})

// Publishes the events and returns the values that arrive, or the reason the stream ended.
const deliver = (events) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const ended = []
        const owner = makeSubscriptions({
          identity: { document: 'd', client: 'c', generation: 1, epoch: 'e' },
          resources: {
            account: makeRetentionLedger().forWindow('w'),
            claim: (_kind, bytes) => makeRetentionLedger().forWindow('w').reserve(bytes)
          },
          onTerminal: (_token, error) => ended.push(error.reason)
        })
        let publish
        const sub = yield* owner.acquire(
          'transcript.changes',
          (send) => {
            publish = send
          },
          (value) => ({ value, bytes: 0 })
        )
        for (const event of events) {
          publish(event)
        }
        yield* Effect.yieldNow
        if (ended.length > 0) {
          return ended
        }
        const seen = yield* Stream.runCollect(owner.watch(sub).pipe(Stream.take(events.length + 1)))
        return Array.from(seen)
          .slice(1)
          .map((event) => event.value)
      })
    )
  )

it('keeps the live stream open for a transcript partial of 18,000 timed words', async () => {
  const event = partial(1500, 12)
  const seen = await deliver([event, { kind: 'done' }])
  assert.deepEqual(seen, [event, { kind: 'done' }])
})

it('keeps the live stream open for an event of short keys and numbers', async () => {
  const event = Array.from({ length: 50 }, (_, index) => ({ a: index, b: 2 }))
  assert.deepEqual(await deliver([event]), [event])
})

it('still ends the stream for a bad value, a too large event and too many waiting events', async () => {
  assert.deepEqual(await deliver([{ at: new Date(0) }]), ['ObservationEncodingFailed'])
  assert.deepEqual(await deliver(['x'.repeat(16 * 1024 * 1024)]), ['ObservationEncodingFailed'])
  const large = 'x'.repeat(9 * 1024 * 1024)
  assert.deepEqual(await deliver([large, large, large]), ['StreamOverflow'])
})

it('refuses text that the wire form has no room for', () => {
  const account = makeRetentionLedger().forWindow('w')
  const room = Math.floor((64 * 1024 * 1024) / 6)
  const outcomes = ['x'.repeat(room), { ['k'.repeat(room)]: 1 }, ['x'.repeat(room - 100)]].map(
    (value) => {
      const expected = Exit.isSuccess(Effect.runSyncExit(Reference.pack(value)))
      const actual = snapshotPublication({ value, account })
      assert.equal(Result.isSuccess(actual), expected)
      if (expected) {
        actual.success.release()
      }
      return expected
    }
  )
  assert.deepEqual(outcomes, [false, false, true])
})
