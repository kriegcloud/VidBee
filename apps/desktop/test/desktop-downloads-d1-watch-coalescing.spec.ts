import { strict as assert } from 'node:assert/strict'
import { it } from '@effect/vitest'
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Str from 'effect/String'
import * as TestClock from 'effect/testing/TestClock'
import { makeKeyedCoalescer } from '../src/main/lib/KeyedCoalescer.layer.js'
import {
  LOG_IPC_INTERVAL_MS,
  PROGRESS_IPC_INTERVAL_MS
} from '../src/main/lib/KeyedCoalescer.service.js'

it.effect('Downloads.Watch wiring coalesces progress and logs on stream intervals', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const published: Array<{ readonly _tag: string }> = []
      const progress = yield* makeKeyedCoalescer<unknown>({
        intervalMs: PROGRESS_IPC_INTERVAL_MS,
        merge: (_pending, next) => next,
        emit: (taskId) => {
          published.push({ _tag: `Progress:${taskId}` })
        }
      })
      const log = yield* makeKeyedCoalescer<string>({
        intervalMs: LOG_IPC_INTERVAL_MS,
        merge: (pending, next) => `${pending ?? ''}${next}`,
        emit: (taskId) => {
          published.push({ _tag: `Log:${taskId}` })
        }
      })
      const onProgress = (id: string, value: unknown) => {
        progress.push(id, value)
      }
      const onLog = (id: string, chunk: string) => {
        log.push(id, chunk)
      }
      onProgress('task-1', { percent: 1 })
      onProgress('task-1', { percent: 2 })
      onLog('task-1', 'a')
      onLog('task-1', 'b')
      yield* TestClock.adjust(`${PROGRESS_IPC_INTERVAL_MS} millis`)
      const progressHits = A.filter(published, (event) => Str.startsWith('Progress:')(event._tag))
      assert.equal(A.length(progressHits), 1)
      yield* TestClock.adjust(`${LOG_IPC_INTERVAL_MS} millis`)
      const logHits = A.filter(published, (event) => Str.startsWith('Log:')(event._tag))
      assert.equal(A.length(logHits), 1)
    })
  )
)
