import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { FileSystem } from 'effect/FileSystem'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { transformSync } from 'esbuild'
import { vi } from 'vitest'
import type { KeyedCoalescer } from '../src/main/lib/ipc-coalescer'
import * as connected from '../src/main/lib/legacy/IpcCoalescer.entry'
import { createKeyedCoalescer } from '../src/main/lib/legacy/IpcCoalescer.entry'

interface CoalescerModule {
  LOG_IPC_INTERVAL_MS: number
  PROGRESS_IPC_INTERVAL_MS: number
  createKeyedCoalescer<T>(options: {
    intervalMs: number
    merge: (pending: T | undefined, next: T) => T
    emit: (key: string, value: T) => void
  }): KeyedCoalescer<T>
}

const loadBase = Effect.fnUntraced(function* () {
  const spawner = yield* ChildProcessSpawner
  const source = yield* spawner.string(
    ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/lib/ipc-coalescer.ts'])
  )
  const base: { exports: CoalescerModule } = {
    exports: {
      LOG_IPC_INTERVAL_MS: Number.NaN,
      PROGRESS_IPC_INTERVAL_MS: Number.NaN,
      createKeyedCoalescer: () => {
        throw new Error('Original coalescer export missing')
      }
    }
  }
  vm.runInNewContext(transformSync(source, { loader: 'ts', format: 'cjs' }).code, {
    module: base,
    exports: base.exports,
    setTimeout: (action: () => void, ms: number) => setTimeout(action, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer)
  })
  return base.exports
})

const exercise = (factory: CoalescerModule['createKeyedCoalescer'], append: boolean) => {
  vi.useFakeTimers()
  try {
    const trace: unknown[] = []
    const original = Object.assign(new TypeError('coalescer callback failure'), { code: 'EIO' })
    let reentered = false
    let intervalMs = 200
    const owner = factory<string | undefined>({
      get intervalMs() {
        trace.push(['interval', intervalMs])
        return intervalMs
      },
      merge: (pending, next) => {
        trace.push(['merge', pending, next])
        if (next === 'merge-failure') {
          throw original
        }
        return append ? (pending ?? '') + (next ?? '') : next
      },
      emit: (key, value) => {
        trace.push(['emit', key, value])
        if (key === 'throw') {
          throw original
        }
        if (key === 'reentry' && !reentered) {
          reentered = true
          owner.push(key, 'recursive')
          owner.push('other', 'other')
          owner.flush('other')
          owner.clear(key)
          owner.push(key, 'survives')
        }
      }
    })
    const count = () => trace.push(['timers', vi.getTimerCount()])
    owner.push('first', 'a')
    vi.advanceTimersByTime(100)
    intervalMs = 300
    owner.push('first', 'b')
    owner.push('second', 'c')
    count()
    vi.advanceTimersByTime(99)
    count()
    vi.advanceTimersByTime(1)
    count()
    owner.flush('second')
    intervalMs = 200
    count()
    owner.push('reentry', 'value')
    vi.advanceTimersByTime(200)
    count()
    vi.advanceTimersByTime(200)
    count()
    owner.push('undefined', undefined)
    owner.flush('undefined')
    owner.flush('undefined')
    count()
    owner.push('merge', 'preserved')
    const sameFailure = (action: () => void, label: string) => {
      assert.throws(action, (error: unknown) => {
        expect(error).toBe(original)
        trace.push([label, error])
        return true
      })
    }
    sameFailure(() => owner.push('merge', 'merge-failure'), 'merge-error')
    count()
    owner.flush('merge')
    for (const viaTimer of [false, true]) {
      owner.push('throw', 'value')
      sameFailure(() => {
        if (viaTimer) {
          vi.advanceTimersByTime(200)
        } else {
          owner.flush('throw')
        }
      }, `emit-error:${viaTimer}`)
      owner.flush('throw')
      count()
    }
    const scheduling = vi.spyOn(globalThis, 'setTimeout').mockImplementationOnce(() => {
      throw original
    })
    sameFailure(() => owner.push('schedule-failure', 'preserved'), 'schedule-error')
    scheduling.mockRestore()
    count()
    owner.flush('schedule-failure')
    owner.push('cancel-failure', 'preserved')
    const cancellation = vi.spyOn(globalThis, 'clearTimeout').mockImplementationOnce(() => {
      throw original
    })
    sameFailure(() => owner.flush('cancel-failure'), 'cancel-error')
    cancellation.mockRestore()
    count()
    owner.flush('cancel-failure')
    owner.push('discard-a', 'a')
    owner.push('discard-b', 'b')
    owner.dispose()
    owner.dispose()
    count()
    vi.advanceTimersByTime(1000)
    owner.flush('discard-a')
    // The original API permits reuse after disposal.
    owner.push('reused', 'value')
    vi.advanceTimersByTime(200)
    count()
    const independent = factory<string>({
      intervalMs: 250,
      merge: (_pending, next) => next,
      emit: (key, value) => trace.push(['independent', key, value])
    })
    independent.push('id', 'independent')
    owner.push('id', 'owner')
    owner.clear('id')
    vi.advanceTimersByTime(250)
    count()
    independent.dispose()
    for (let index = 0; index < 1200; index += 1) {
      owner.push(`burst-${index}`, 'pending')
    }
    count()
    owner.dispose()
    count()
    expect(vi.getTimerCount()).toBe(0)
    return trace
  } finally {
    vi.useRealTimers()
  }
}

it.layer(NodeServices.layer)((it) => {
  for (const append of [false, true]) {
    it.effect(
      `connected synchronous owner matches original host timers and failures: append=${append}`,
      () =>
        Effect.gen(function* () {
          const base = yield* loadBase()
          const expected = exercise(base.createKeyedCoalescer, append)
          const actual = exercise(createKeyedCoalescer, append)
          expect(actual).toEqual(expected)
        })
    )
  }
})

interface WiringModule {
  wire: (engine: EventEmitter, send: (channel: string, value: unknown) => void) => void
}

const wire = (source: string, api: CoalescerModule) => {
  const start = source.indexOf('const progressIpc =')
  const end = source.indexOf('const createDownloadId =')
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  const module: { exports: WiringModule } = {
    exports: {
      wire: () => {
        throw new Error('Main wiring export missing')
      }
    }
  }
  const extracted = `import {createKeyedCoalescer,LOG_IPC_INTERVAL_MS,PROGRESS_IPC_INTERVAL_MS} from './lib/ipc-coalescer';export function wire(downloadEngine,sendToRenderer){${source.slice(start, end)};setupDownloadEvents()}`
  vm.runInNewContext(transformSync(extracted, { loader: 'ts', format: 'cjs' }).code, {
    module,
    exports: module.exports,
    require: (id: string) => {
      if (id === './lib/ipc-coalescer') {
        return api
      }
      throw new Error(`Unexpected main wiring import: ${id}`)
    }
  })
  return module.exports.wire
}

const deliver = (install: WiringModule['wire']) => {
  vi.useFakeTimers()
  try {
    const engine = new EventEmitter()
    const trace: unknown[] = []
    install(engine, (channel, value) => trace.push([channel, value]))
    for (const terminal of ['completed', 'error', 'cancelled', 'removed']) {
      engine.emit('download-queued', { id: terminal })
      engine.emit('download-started', terminal)
      engine.emit('download-progress', terminal, { percent: 1 })
      engine.emit('download-progress', terminal, { percent: 2 })
      engine.emit('download-log', terminal, 'first')
      engine.emit('download-log', terminal, 'second')
      engine.emit('download-updated', terminal, { title: '', description: undefined })
      engine.emit(`download-${terminal}`, terminal, new Error('terminal failure'))
      trace.push(['timers', vi.getTimerCount()])
      expect(vi.getTimerCount()).toBe(0)
    }
    engine.emit('download-progress', 'reused', { percent: 9 })
    engine.emit('download-log', 'reused', 'discarded')
    engine.emit('download-queued', { id: 'reused' })
    expect(vi.getTimerCount()).toBe(0)
    engine.emit('download-progress', 'tick', { percent: 3 })
    engine.emit('download-log', 'tick', 'log')
    vi.advanceTimersByTime(199)
    trace.push(['before-log', vi.getTimerCount()])
    vi.advanceTimersByTime(1)
    trace.push(['after-log', vi.getTimerCount()])
    vi.advanceTimersByTime(50)
    trace.push(['after-progress', vi.getTimerCount()])
    engine.emit('download-completed', 'tick')
    expect(vi.getTimerCount()).toBe(0)
    return trace
  } finally {
    vi.useRealTimers()
  }
}

it.layer(NodeServices.layer)((it) => {
  it.effect(
    'main event wiring preserves terminal flush order, queued clears and one coalescing boundary',
    () =>
      Effect.gen(function* () {
        const base = yield* loadBase()
        const spawner = yield* ChildProcessSpawner
        const fs = yield* FileSystem
        const originalMain = yield* spawner.string(
          ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/index.ts'])
        )
        const candidateMain = yield* fs.readFileString('apps/desktop/src/main/index.ts')
        expect(deliver(wire(candidateMain, connected))).toEqual(deliver(wire(originalMain, base)))
      })
  )
})

const propertyScenario = (factory: CoalescerModule['createKeyedCoalescer']) => {
  vi.useFakeTimers()
  try {
    const trace: unknown[] = []
    let owner: KeyedCoalescer<string> | undefined
    let entered = false
    const options = {
      get intervalMs() {
        trace.push(['read', 'interval'])
        return 200
      },
      get merge() {
        trace.push(['read', 'merge'])
        if (!entered) {
          entered = true
          assert.ok(owner)
          owner.push('a', 'inner')
        }
        return function (this: unknown, pending: string | undefined, next: string) {
          trace.push(['merge', this === options, pending, next])
          return (pending ?? '') + next
        }
      },
      get emit() {
        trace.push(['read', 'emit'])
        return function (this: unknown, key: string, value: string) {
          trace.push(['emit', this === options, key, value])
        }
      }
    }
    owner = factory(options)
    trace.push(['constructed'])
    owner.push('a', 'outer')
    owner.flush('a')
    owner.dispose()
    expect(vi.getTimerCount()).toBe(0)
    return trace
  } finally {
    vi.useRealTimers()
  }
}

it.layer(NodeServices.layer)((it) => {
  it.effect(
    'preserves lazy option reads, receiver binding and merge-getter reentry before pending lookup',
    () =>
      Effect.gen(function* () {
        const base = yield* loadBase()
        expect(propertyScenario(createKeyedCoalescer)).toEqual(
          propertyScenario(base.createKeyedCoalescer)
        )
      })
  )
})
