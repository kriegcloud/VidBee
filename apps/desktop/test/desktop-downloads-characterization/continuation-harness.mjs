import * as crypto from 'node:crypto'
import * as Effect from 'effect/Effect'
import { sourceLoader } from '../../../../scripts/desktop-foundation/source-harness.mjs'
import {
  recordConsumerError,
  recordLoggerOverrides,
  rememberOriginalError
} from './fix1-errors.mjs'

export { Effect }
export const lib = 'apps/desktop/src/main/lib/'
export const turns = async (n = 80) => {
  for (let i = 0; i < n; i++) {
    await Promise.resolve()
  }
}
export const deferred = () => {
  let resolve, reject
  const promise = new Promise((a, b) => {
    resolve = a
    reject = b
  })
  return { promise, resolve, reject }
}
export const outcome = async (p) => {
  try {
    return { value: await p }
  } catch (error) {
    recordConsumerError(error)
    return { error: { name: error.name, message: error.message, code: error.code } }
  }
}
export const change = (needle, replacement) => (text) => {
  if (!text.includes(needle)) {
    throw rememberOriginalError(new Error(`Mutation setup: absent ${needle}`))
  }
  return text.replace(needle, replacement)
}
export const mutation = (name, file, needle, replacement, regression = needle) => ({
  name,
  file,
  regression,
  apply: change(needle, replacement)
})
export function loader(overrides, mutant, instrument) {
  let uuid = 0
  const load = sourceLoader({
    'node:crypto': { ...crypto, randomUUID: () => `fixture-${++uuid}` },
    ...recordLoggerOverrides(overrides),
    $transform: (source, file) => {
      const changed = instrument ? instrument(source, file) : source
      return mutant?.file === file ? mutant.apply(changed) : changed
    }
  })
  load.inRealm('(host=>Object.assign(globalThis,host))')({
    structuredClone,
    setImmediate,
    clearImmediate,
    AbortSignal,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    ArrayBuffer
  })
  return load
}
export function queueHarness(mutant, opts = {}) {
  const trace = [],
    runs = [],
    timers = []
  const load = loader({}, mutant, (s, f) =>
    f === 'packages/task-queue/src/TaskQueue.layer.ts'
      ? s.replace('return TaskQueue.of({', 'return TaskQueue.of({ __transition: applyTransition,')
      : s
  )
  const { MemoryPersistAdapter } = load('packages/task-queue-legacy/src/persist/memory.ts')
  const { TaskQueueAPI } = load('packages/task-queue-legacy/src/api/index.ts')
  const persist = new MemoryPersistAdapter()
  const queue = new TaskQueueAPI({
    persist,
    clock: () => 1000,
    rng: () => 0.5,
    filePresent: () => true,
    idleQueueKickMs: 0,
    setTimer: (fn, ms) => {
      const timer = { fn, ms }
      timers.push(timer)
      return timer
    },
    clearTimer: (timer) => {
      const index = timers.indexOf(timer)
      if (index >= 0) {
        timers.splice(index, 1)
      }
    },
    executor: {
      run: (ctx, events) => {
        runs.push({ ctx, events })
        trace.push(['acquire', ctx.taskId])
        opts.onAcquire?.(ctx, events, queue)
        return {
          cancel: async () => {
            trace.push(['executor-cancel', queue.get(ctx.taskId)?.status])
            await opts.cancelGate?.promise
          },
          pause: async () => {
            trace.push(['executor-pause', queue.get(ctx.taskId)?.status])
            await opts.pauseGate?.promise
          }
        }
      }
    },
    ...opts.queueOptions
  })
  queue.subscribe((e) => trace.push(['event', e.type, e.taskId, e.from, e.to]))
  return { queue, persist, runs, trace, timers, load }
}
export const finish = (run, type = 'success') =>
  run.events.onFinish({
    ...run.ctx,
    closedAt: 1000,
    stdoutTail: '',
    stderrTail: '',
    result:
      type === 'success'
        ? {
            type,
            output: {
              filePath: '/fixture/output.mp4',
              size: 10,
              durationMs: null,
              sha256: null,
              formatId: null
            }
          }
        : { type: 'cancelled' }
  })
