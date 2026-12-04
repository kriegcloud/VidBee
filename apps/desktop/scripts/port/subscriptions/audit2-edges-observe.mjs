import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Logger from 'effect/Logger'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as References from 'effect/References'
import * as Tracer from 'effect/Tracer'
import { main, retained, sourceLoader, transformer } from './harness.mjs'
import { kernelLoader } from './kernel-harness.mjs'
import { nativeError } from './native-error.mjs'
export async function observe(mutation) {
  const rows = []
  for (const mode of ['flush', 'timer', 'cross-key', 'throw', 'dispose']) {
    const trace = [],
      timers = [],
      original = new Error('emit failure', { cause: null })
    const load = sourceLoader({
      'coalescer-clock': {
        setTimeout: (fn, ms) => {
          timers.push({ fn, live: true })
          trace.push(['schedule', timers.length, ms])
          return timers.length
        },
        clearTimeout: (id) => {
          trace.push(['clear', id])
          timers[id - 1].live = false
        }
      },
      $transform: (source, file) => {
        const changed = transformer(mutation)(source, file)
        return file === `${main}lib/ipc-coalescer.ts`
          ? `import {setTimeout,clearTimeout} from 'coalescer-clock';\n${changed}`
          : changed
      }
    })
    let entered = false,
      c
    c = load(`${main}lib/ipc-coalescer.ts`).createKeyedCoalescer({
      intervalMs: 5,
      merge: (previous, next) => {
        trace.push(['merge', previous, next])
        return next
      },
      emit: (key, value) => {
        trace.push(['emit', key, value])
        if (!entered) {
          entered = true
          c.push(mode === 'cross-key' ? 'other' : key, 'second')
          trace.push(['reentered'])
          if (mode === 'throw') {
            throw original
          }
          if (mode === 'dispose') {
            c.dispose()
          }
        }
      }
    })
    c.push('key', 'first')
    let caught
    try {
      if (mode === 'timer') {
        timers[0].live = false
        timers[0].fn()
      } else {
        c.flush('key')
      }
    } catch (error) {
      caught = error
    }
    trace.push(['after-first', timers.map((t) => t.live)])
    c.flush('key')
    c.flush('other')
    for (const t of timers.filter((t) => t.live)) {
      t.live = false
      t.fn()
    }
    c.dispose()
    trace.push(['disposed', timers.map((t) => t.live)])
    rows.push({
      case: 'reentrant-coalescer',
      mode,
      trace,
      error: caught ? nativeError(caught, original) : null
    })
  }
  for (const mode of ['live', 'unsubscribe', 'dispose', 'preaborted']) {
    for (const reason of [{ fixture: 'reason' }, null, undefined, 0]) {
      const controller = new AbortController(),
        trace = [],
        registrations = []
      if (mode === 'preaborted') {
        controller.abort(reason)
      }
      const signal = {
        get aborted() {
          trace.push(['read', 'aborted'])
          return controller.signal.aborted
        },
        get reason() {
          trace.push(['read', 'reason'])
          return controller.signal.reason
        },
        addEventListener(type, fn, options) {
          const row = {
            type,
            fn,
            active: true,
            wrapped: (event) => {
              if (options?.once) {
                row.active = false
              }
              fn(event)
            }
          }
          registrations.push(row)
          trace.push(['add', type, options, registrations.length - 1])
          controller.signal.addEventListener(type, row.wrapped, options)
        },
        removeEventListener(type, fn) {
          const row = registrations.find((r) => r.type === type && r.fn === fn)
          trace.push(['remove', type, row ? registrations.indexOf(row) : -1])
          if (row) {
            row.active = false
            controller.signal.removeEventListener(type, row.wrapped)
          }
        }
      }
      const { feedCancellationHost } = kernelLoader(mutation)(
        'packages/subscriptions-core-legacy/src/FeedCancellation.driver.ts'
      )
      const bridge = feedCancellationHost((operation) => {
        trace.push(['enter'])
        Effect.runSync(operation)
      })
      const owned = bridge.borrow(signal),
        sink = {
          emit: (value) =>
            Effect.sync(() => trace.push(['delivered', value, value === controller.signal.reason]))
        }
      const unsubscribe = Effect.runSync(owned.token.subscribe(sink))
      trace.push([
        'snapshot',
        Effect.runSync(owned.token.snapshot),
        'same-signal',
        bridge.signalFor(owned.token) === signal
      ])
      if (mode === 'unsubscribe') {
        trace.push(['unsubscribe-before', Effect.runSync(unsubscribe), Effect.runSync(unsubscribe)])
      }
      if (mode === 'dispose') {
        Effect.runSync(owned.dispose)
      }
      if (mode !== 'preaborted') {
        controller.abort(reason)
      }
      const checked = Effect.runSync(Effect.result(owned.token.check))
      trace.push([
        'check',
        checked._tag,
        checked._tag === 'Failure' ? checked.failure.reason === controller.signal.reason : null
      ])
      trace.push(['active-after-abort', registrations.filter((r) => r.active).length])
      trace.push(['unsubscribe-after', Effect.runSync(unsubscribe), Effect.runSync(unsubscribe)])
      Effect.runSync(owned.dispose)
      Effect.runSync(owned.dispose)
      trace.push(['active-after-dispose', registrations.filter((r) => r.active).length])
      rows.push({
        case: 'cancellation-bridge',
        mode,
        reason: reason instanceof Error ? nativeError(reason) : reason,
        trace
      })
    }
  }
  for (const mode of ['manual-id', 'manual-all', 'forced-all', 'scheduled']) {
    const spans = [],
      logs = [],
      callbacks = []
    const tracer = Tracer.make({
      span(options) {
        const span = Tracer.nativeTracer.span(options)
        spans.push(['start', options.name, options.kind])
        const end = span.end.bind(span)
        span.end = (time, exit) => {
          spans.push(['end', options.name, exit._tag])
          return end(time, exit)
        }
        return span
      }
    })
    const logger = Logger.make((options) =>
      logs.push({ level: options.logLevel, message: options.message })
    )
    const instrumentation = Layer.mergeAll(
      Logger.layer([logger]),
      Layer.succeed(Tracer.Tracer, tracer),
      Layer.succeed(References.MinimumLogLevel, 'Debug')
    )
    const load = kernelLoader(mutation, {
      'node:crypto': { randomUUID: () => 'fixture-uuid' },
      ulid: { ulid: () => 'fixture-lease' },
      'effect/ManagedRuntime': {
        ...ManagedRuntime,
        make: (layer) => ManagedRuntime.make(layer.pipe(Layer.provideMerge(instrumentation)))
      }
    })
    const { host } = load('packages/subscriptions-core-legacy/test/fixtures/api-host.ts')
    const h = host({
      scheduler: {
        setTimeoutImpl: (fn) => {
          callbacks.push(fn)
          return callbacks.length
        },
        clearTimeoutImpl: () => {}
      },
      leader: { scheduleInterval: () => 1, clearInterval: () => {} }
    })
    if (mode === 'manual-id') {
      await h.api.refresh({ id: 'sub' })
      await h.api.refresh({ id: 'sub' })
    }
    if (mode === 'manual-all') {
      await h.api.refreshAll()
    }
    if (mode === 'forced-all') {
      await h.api.refreshAll({ force: true })
    }
    if (mode === 'scheduled') {
      await h.api.start()
      callbacks[0]?.()
      await h.api.refreshAll()
      await h.api.stop()
    }
    rows.push({ case: 'scheduler-diagnostics', mode, spans, logs, trace: h.trace })
  }
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'apps/desktop/scripts/port/subscriptions/edge-expanded-worker.mjs',
      'feed-boundaries'
    ],
    {
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        ...(mutation ? { SUBSCRIPTION_EDGE_MUTATION: JSON.stringify(mutation) } : {})
      }
    }
  )
  assert.equal(child.status, 0, `Native provider child failed: ${child.stderr}`)
  const output = JSON.parse(child.stdout.trim())
  if (output.mutationApplied && mutation) {
    mutation.applied = true
  }
  rows.push({ case: 'native-http-errors', errors: output.nativeErrors })
  return retained(rows)
}
