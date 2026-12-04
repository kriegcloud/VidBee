import * as Layer from 'effect/Layer'
import * as Logger from 'effect/Logger'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as References from 'effect/References'
import * as Tracer from 'effect/Tracer'
import { desktopHost, retained } from './harness.mjs'
import { kernelLoader } from './kernel-harness.mjs'
import { nativeError } from './native-error.mjs'
import { parserDiagnostics } from './parser-diagnostics.mjs'
export async function observe(mutation) {
  const rows = []
  for (const level of ['info', 'warn', 'error', 'debug', undefined]) {
    for (const meta of [undefined, null, false, 0, '', { key: 'value' }]) {
      const calls = [],
        h = desktopHost(mutation, { onLog: (...args) => calls.push(args) })
      h.host.getDesktopSubscriptions()
      h.captured.log(level, 'message', meta)
      rows.push({ level, meta, calls })
    }
  }
  for (const mode of ['json-getter', 'toJSON', 'circular', 'logger-throws']) {
    const calls = [],
      reads = [],
      sentinel = new RangeError('logging failed', { cause: 'fixture' })
    const h = desktopHost(mutation, {
      onLog: (...args) => {
        calls.push(args)
        if (mode === 'logger-throws') {
          throw sentinel
        }
      }
    })
    h.host.getDesktopSubscriptions()
    const meta =
      mode === 'circular'
        ? {}
        : mode === 'toJSON'
          ? {
              toJSON() {
                reads.push('toJSON')
                throw sentinel
              }
            }
          : {
              get key() {
                reads.push('key')
                return 'value'
              }
            }
    if (mode === 'circular') {
      meta.self = meta
    }
    let error
    try {
      h.captured.log('error', 'message', meta)
    } catch (e) {
      error = e
    }
    rows.push({ mode, calls, reads, error: error ? nativeError(error, sentinel) : null })
  }
  const spans = [],
    logs = [],
    forwarded = []
  const tracer = Tracer.make({
    span(options) {
      const span = Tracer.nativeTracer.span(options)
      const parent = options.parent._tag === 'Some' ? options.parent.value.name : null
      spans.push(['start', options.name, parent, options.kind])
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
    'effect/ManagedRuntime': {
      ...ManagedRuntime,
      make: (layer) => ManagedRuntime.make(layer.pipe(Layer.provideMerge(instrumentation)))
    }
  })
  const { host } = load('packages/subscriptions-core-legacy/test/fixtures/api-host.ts')
  const h = host({ log: (...args) => forwarded.push(args) })
  const unsubscribe = h.api.on('changed', () => {
    throw new Error('sink fixture')
  })
  const second = h.api.on('changed', () => forwarded.push(['second-sink']))
  await h.api.list()
  await h.api.get({ id: 'sub' })
  await h.api.update({ id: 'sub', title: 'updated' })
  await h.api.refreshOne('sub')
  await h.api.itemsList({ subscriptionId: 'sub' })
  await h.api.itemsQueue({ subscriptionId: 'sub', itemId: 'item' })
  unsubscribe()
  unsubscribe()
  second()
  rows.push({ case: 'native-operation-diagnostics', spans, logs, forwarded })
  rows.push(...(await parserDiagnostics(mutation)))
  return retained(rows)
}
