let scopedTap,
  scopedTapEnabled = () => false
export function installScopedDiagnosticTap(enabled, tap) {
  scopedTapEnabled = enabled
  scopedTap = tap
}
let sink
export function errorShape(error, ancestors = []) {
  if (error === null || (typeof error !== 'object' && typeof error !== 'function')) {
    return { thrownType: typeof error, value: error }
  }
  if (ancestors.includes(error)) {
    return { cycle: true }
  }
  const chain = []
  let prototype = Object.getPrototypeOf(error)
  while (prototype) {
    chain.push(
      Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value?.name ?? '<anonymous>'
    )
    prototype = Object.getPrototypeOf(prototype)
  }
  const descriptors = Reflect.ownKeys(error).map((key) => {
    const d = Object.getOwnPropertyDescriptor(error, key)
    return {
      key: String(key),
      enumerable: d.enumerable,
      configurable: d.configurable,
      writable: d.writable,
      accessor: !('value' in d)
    }
  })
  return {
    constructor: error.constructor?.name,
    prototypeChain: chain,
    name: error.name,
    message: error.message,
    code: error.code,
    ownKeys: Reflect.ownKeys(error).map(String),
    descriptors,
    cause: Object.hasOwn(error, 'cause')
      ? errorShape(error.cause, [...ancestors, error])
      : undefined,
    stackHeader: typeof error.stack === 'string' ? error.stack.split('\n')[0] : undefined
  }
}
export const recordConsumerError = (error) => {
  if (sink) {
    sink.push(
      rejectionErrors
        ? { ...errorShape(error), originalIdentity: origins.get(error) ?? null }
        : errorShape(error)
    )
  }
}
export async function collectConsumerErrors(action) {
  const values = []
  if (sink) {
    throw new Error('Nested error recorder')
  }
  sink = values
  try {
    await action()
    return values
  } finally {
    sink = undefined
  }
}
export const recordingLogger = (trace) =>
  Object.fromEntries(
    ['trace', 'debug', 'info', 'warn', 'error', 'fatal'].map((level) => [
      level,
      (...args) =>
        trace.push({
          level,
          args: args.map((value) =>
            value instanceof Error || (value && typeof value === 'object' && 'message' in value)
              ? { error: errorShape(value) }
              : value
          )
        })
    ])
  )
let logErrors = false
export async function collectLoggedConsumerErrors(action) {
  logErrors = true
  try {
    return await collectConsumerErrors(action)
  } finally {
    logErrors = false
  }
}
export function recordLoggerOverrides(overrides = {}) {
  const wrap = (logger) =>
    new Proxy(logger, {
      get(target, key) {
        const value = Reflect.get(target, key)
        if (!(logErrors || diagnostics || scopedTapEnabled()) || typeof value !== 'function') {
          return value
        }
        return (...args) => {
          if (scopedTapEnabled()) {
            scopedTap(String(key), args)
          }
          if (diagnostics) {
            diagnostics.push({
              level: String(key),
              args: args.map((value) => diagnosticValue(value))
            })
          }
          for (const arg of args) {
            if (arg && typeof arg === 'object' && 'message' in arg) {
              recordConsumerError(arg)
            }
          }
          return Reflect.apply(value, target, args)
        }
      }
    })
  return Object.fromEntries(
    Object.entries(overrides).map(([key, module]) => {
      if (!(key.endsWith('/logger') && module) || typeof module !== 'object') {
        return [key, module]
      }
      return [
        key,
        {
          ...module,
          ...(module.logger ? { logger: wrap(module.logger) } : {}),
          ...(module.scopedLoggers
            ? {
                scopedLoggers: Object.fromEntries(
                  Object.entries(module.scopedLoggers).map(([scope, logger]) => [
                    scope,
                    wrap(logger)
                  ])
                )
              }
            : {})
        }
      ]
    })
  )
}
let rejectionErrors = false
export const recordRejectionError = (error) => {
  if (rejectionErrors) {
    recordConsumerError(error)
  }
}
export async function collectAllConsumerErrors(action) {
  rejectionErrors = true
  origins = new WeakMap()
  originSerial = 0
  try {
    return await collectLoggedConsumerErrors(action)
  } finally {
    rejectionErrors = false
  }
}
let origins = new WeakMap(),
  originSerial = 0
export const rememberOriginalError = (error) => {
  if (rejectionErrors && error && typeof error === 'object') {
    origins.set(error, ++originSerial)
  }
  return error
}
export const recordEffectConsumerError = (reason) => {
  if (rejectionErrors && sink) {
    sink.push({
      effectFailure: errorShape(reason.error ?? reason.defect ?? reason),
      tag: reason.error?._tag,
      legacyMessage: reason.error?.legacyMessage
    })
  }
}
let diagnostics
function diagnosticValue(value, seen = []) {
  if (value && typeof value === 'object') {
    if (seen.includes(value)) {
      return { cycle: true }
    }
    if ('message' in value) {
      return { error: errorShape(value) }
    }
    if (Array.isArray(value)) {
      return value.map((x) => diagnosticValue(x, [...seen, value]))
    }
    return Object.fromEntries(
      Object.keys(value).map((key) => [key, diagnosticValue(value[key], [...seen, value])])
    )
  }
  return value
}
export async function collectDiagnosticLines(action) {
  const rows = []
  diagnostics = rows
  try {
    await action()
    return rows
  } finally {
    diagnostics = undefined
  }
}
