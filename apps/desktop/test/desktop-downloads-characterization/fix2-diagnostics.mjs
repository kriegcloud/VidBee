import { AsyncLocalStorage } from 'node:async_hooks'
import { createRequire } from 'node:module'
import * as Logger from 'effect/Logger'
import * as Tracer from 'effect/Tracer'
import { errorShape, installScopedDiagnosticTap } from './fix1-errors.mjs'

const storage = new AsyncLocalStorage()
const require = createRequire(import.meta.url)
const runtimeLogger = require('effect/Logger')
const runtimeTracer = require('effect/Tracer')
installScopedDiagnosticTap(
  () => Boolean(storage.getStore()),
  (level, args) => storage.getStore().rows.push(['scoped-log', level, value(args)])
)
function value(input, seen = []) {
  if (input && typeof input === 'object') {
    if (seen.includes(input)) {
      return { cycle: true }
    }
    if (input instanceof Error) {
      return { error: errorShape(input) }
    }
    if (Array.isArray(input)) {
      return input.map((item) => value(item, [...seen, input]))
    }
    return Object.fromEntries(
      Object.keys(input).map((key) => [key, value(input[key], [...seen, input])])
    )
  }
  return input
}
function log(options) {
  const context = storage.getStore()
  if (context) {
    context.rows.push([
      'effect-log',
      options.logLevel,
      value(options.message),
      value(options.cause)
    ])
  }
}
// Forward the real logger and tracer. Inactive outside the census; no runtime policy changes.
for (const logger of new Set([Logger.defaultLogger, runtimeLogger.defaultLogger])) {
  const defaultLog = logger.log
  logger.log = function (options) {
    log(options)
    return defaultLog.call(this, options)
  }
}
for (const tracer of new Set([Tracer.nativeTracer, runtimeTracer.nativeTracer])) {
  const nativeSpan = tracer.span
  tracer.span = function (options) {
    const span = nativeSpan.call(this, options),
      context = storage.getStore()
    if (context) {
      const id = ++context.next
      context.spans.set(span, id)
      const parent = options.parent._tag === 'Some' ? options.parent.value : undefined
      context.rows.push([
        'span-start',
        id,
        options.name,
        parent ? [context.spans.get(parent) ?? 'external', parent.name] : null
      ])
      const end = span.end
      span.end = function (...args) {
        context.rows.push(['span-end', id, options.name, args[1]?._tag])
        return end.apply(this, args)
      }
    }
    return span
  }
}
export function diagnosticOverrides(overrides = {}) {
  if (!storage.getStore()) {
    return overrides
  }
  return {
    ...overrides,
    'effect/Logger': {
      ...runtimeLogger,
      make: (body) =>
        runtimeLogger.make((options) => {
          log(options)
          return body(options)
        })
    }
  }
}
export const collectNativeDiagnostics = (action) =>
  storage.run({ rows: [], next: 0, spans: new WeakMap() }, async () => {
    const context = storage.getStore()
    await action()
    return context.rows
  })
