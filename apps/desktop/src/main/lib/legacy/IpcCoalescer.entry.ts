import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { makeIpcCoalescer } from '../IpcCoalescer.layer'
import type { IpcCoalescerTimers } from '../IpcCoalescer.service'
import { ipcCoalescerTimersLayer } from '../IpcCoalescerTimers.driver'
import type { KeyedCoalescer as LegacyKeyedCoalescer } from '../ipc-coalescer'
import {
  LOG_IPC_INTERVAL_MS as logInterval,
  PROGRESS_IPC_INTERVAL_MS as progressInterval
} from '../ipc-coalescer'

export type KeyedCoalescer<T> = LegacyKeyedCoalescer<T>
/** Historical log flush interval, preserved at the compatibility boundary. */
export const LOG_IPC_INTERVAL_MS: typeof logInterval = logInterval
/** Historical progress flush interval, preserved at the compatibility boundary. */
export const PROGRESS_IPC_INTERVAL_MS: typeof progressInterval = progressInterval

const runtime = ManagedRuntime.make(
  ipcCoalescerTimersLayer({
    run: (action) => run(action),
    after: (ms, action) => {
      const timer = setTimeout(action, ms)
      return () => clearTimeout(timer)
    }
  })
)
const run = <A>(action: Effect.Effect<A, never, IpcCoalescerTimers>): A =>
  runLegacySync(runtime, action, Cause.squash)

/** Attach the synchronous API to one strict pending/timer owner per call. */
export const createKeyedCoalescer = <T>(options: {
  intervalMs: number
  merge: (pending: T | undefined, next: T) => T
  emit: (key: string, value: T) => void
}): KeyedCoalescer<T> => {
  const owner = run(
    makeIpcCoalescer({
      get intervalMs() {
        return options.intervalMs
      },
      get merge() {
        const merge = options.merge
        return (pending: T | undefined, next: T) => merge.call(options, pending, next)
      },
      get emit() {
        const emit = options.emit
        return (key: string, value: T) => Effect.sync(() => emit.call(options, key, value))
      }
    })
  )
  return {
    push: (key, value) => run(owner.push(key, value)),
    flush: (key) => run(owner.flush(key)),
    clear: (key) => run(owner.clear(key)),
    dispose: () => run(owner.dispose)
  }
}
