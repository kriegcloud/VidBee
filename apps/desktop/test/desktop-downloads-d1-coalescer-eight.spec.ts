import { strict as assert } from 'node:assert/strict'
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { makeKeyedCoalescer } from '../src/main/lib/KeyedCoalescer.layer.js'
import {
  LOG_IPC_INTERVAL_MS,
  PROGRESS_IPC_INTERVAL_MS
} from '../src/main/lib/KeyedCoalescer.service.js'

type Step =
  | { readonly kind: 'push'; readonly key: string; readonly value: number | string }
  | { readonly kind: 'flush'; readonly key: string }
  | { readonly kind: 'clear'; readonly key: string }
  | { readonly kind: 'advance'; readonly millis: number }
  | { readonly kind: 'dispose' }

const runStrictBody = Effect.fn('runStrictBody')(function* (
  steps: readonly Step[],
  intervalMs: number,
  merge: (pending: unknown, next: unknown) => unknown
) {
  const emissions: Array<{ at: number; key: string; value: unknown }> = []
  let at = 0
  const coalescer = yield* makeKeyedCoalescer<unknown>({
    intervalMs,
    merge,
    emit: (key, value) => {
      emissions.push({ at, key, value })
    }
  })
  for (const step of steps) {
    if (step.kind === 'advance') {
      at += step.millis
      yield* TestClock.adjust(`${step.millis} millis`)
    } else if (step.kind === 'push') {
      coalescer.push(step.key, step.value)
    } else if (step.kind === 'flush') {
      coalescer.flush(step.key)
    } else if (step.kind === 'clear') {
      coalescer.clear(step.key)
    } else {
      coalescer.dispose()
    }
    yield* Effect.yieldNow
  }
  return emissions
})

const parity = (
  name: string,
  steps: readonly Step[],
  intervalMs: number,
  merge: (p: unknown, n: unknown) => unknown
) => {
  it.effect(`coalescer parity: ${name}`, () =>
    Effect.gen(function* () {
      const strict = yield* runStrictBody(steps, intervalMs, merge).pipe(Effect.scoped)
      const legacy = yield* Effect.promise(() =>
        import('./desktop-downloads-d1-coalescer-legacy.mjs').then((runner) =>
          runner.runLegacyCoalescerTimeline(steps, intervalMs, merge)
        )
      )
      assert.deepEqual(strict, legacy)
    })
  )
}

parity(
  'burst',
  [
    { kind: 'push', key: 'a', value: 1 },
    { kind: 'push', key: 'a', value: 2 },
    { kind: 'advance', millis: PROGRESS_IPC_INTERVAL_MS }
  ],
  PROGRESS_IPC_INTERVAL_MS,
  (_pending, next) => next
)

parity(
  'interleaved keys',
  [
    { kind: 'push', key: 'a', value: 1 },
    { kind: 'push', key: 'b', value: 10 },
    { kind: 'advance', millis: PROGRESS_IPC_INTERVAL_MS }
  ],
  PROGRESS_IPC_INTERVAL_MS,
  (_pending, next) => next
)

parity(
  'flush mid-interval',
  [
    { kind: 'push', key: 'a', value: 1 },
    { kind: 'advance', millis: 100 },
    { kind: 'flush', key: 'a' }
  ],
  PROGRESS_IPC_INTERVAL_MS,
  (_pending, next) => next
)

parity(
  'clear mid-interval',
  [
    { kind: 'push', key: 'a', value: 1 },
    { kind: 'advance', millis: 100 },
    { kind: 'clear', key: 'a' },
    { kind: 'advance', millis: PROGRESS_IPC_INTERVAL_MS }
  ],
  PROGRESS_IPC_INTERVAL_MS,
  (_pending, next) => next
)

parity(
  'push after flush',
  [
    { kind: 'push', key: 'a', value: 1 },
    { kind: 'flush', key: 'a' },
    { kind: 'push', key: 'a', value: 2 },
    { kind: 'advance', millis: PROGRESS_IPC_INTERVAL_MS }
  ],
  PROGRESS_IPC_INTERVAL_MS,
  (_pending, next) => next
)

parity(
  'log append',
  [
    { kind: 'push', key: 'id', value: 'a' },
    { kind: 'push', key: 'id', value: 'b' },
    { kind: 'advance', millis: LOG_IPC_INTERVAL_MS }
  ],
  LOG_IPC_INTERVAL_MS,
  (pending, next) => `${pending ?? ''}${next}`
)

parity(
  'dispose drops pending',
  [
    { kind: 'push', key: 'a', value: 1 },
    { kind: 'advance', millis: 50 },
    { kind: 'dispose' },
    { kind: 'advance', millis: PROGRESS_IPC_INTERVAL_MS }
  ],
  PROGRESS_IPC_INTERVAL_MS,
  (_pending, next) => next
)

parity(
  'progress latest-wins',
  [
    { kind: 'push', key: 'id', value: 1 },
    { kind: 'push', key: 'id', value: 2 },
    { kind: 'push', key: 'id', value: 3 },
    { kind: 'advance', millis: PROGRESS_IPC_INTERVAL_MS }
  ],
  PROGRESS_IPC_INTERVAL_MS,
  (_pending, next) => next
)
