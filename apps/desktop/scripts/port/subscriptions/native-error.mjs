import { retained } from './harness.mjs'
// Stack text is host-location dependent; its own key and descriptor are retained.
// Class identity, every prototype, descriptors, and cause are separate observations.
export function nativeError(error, original) {
  const key = (value) => (typeof value === 'symbol' ? String(value) : value)
  const descriptors = (object) =>
    Reflect.ownKeys(object).map((k) => {
      const d = Object.getOwnPropertyDescriptor(object, k)
      return [
        key(k),
        {
          enumerable: d.enumerable,
          configurable: d.configurable,
          ...('writable' in d ? { writable: d.writable } : {}),
          kind: 'value' in d ? typeof d.value : 'accessor'
        }
      ]
    })
  const chain = []
  for (let proto = Object.getPrototypeOf(error); proto; proto = Object.getPrototypeOf(proto)) {
    chain.push({
      constructor: proto.constructor?.name,
      builtin:
        proto === Error.prototype
          ? 'Error'
          : proto === TypeError.prototype
            ? 'TypeError'
            : proto === RangeError.prototype
              ? 'RangeError'
              : proto === SyntaxError.prototype
                ? 'SyntaxError'
                : proto === Object.prototype
                  ? 'Object'
                  : null,
      keys: descriptors(proto)
    })
  }
  const cause = Object.getOwnPropertyDescriptor(error, 'cause')
  return {
    class: Object.prototype.toString.call(error),
    constructor: error.constructor?.name,
    name: error.name,
    message: error.message,
    chain,
    own: descriptors(error),
    cause: cause
      ? cause.value instanceof Error
        ? nativeError(cause.value)
        : retained(cause.value)
      : ['absent'],
    sameOriginal: original === undefined ? null : error === original
  }
}
