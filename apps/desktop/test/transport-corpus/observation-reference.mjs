// The observation codec as it was before the runtime performance work, without
// its spans. The parity tests compare the present code with it.
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as P from 'effect/Predicate'
import * as R from 'effect/Record'
import * as S from 'effect/Schema'
import * as Getter from 'effect/SchemaGetter'
import * as Issue from 'effect/SchemaIssue'
import { failure } from '../../src/renderer/src/transport/DocumentDelivery.errors.js'

export const WireValue = S.suspend(() =>
  S.Union([
    S.Struct({ t: S.Literal('u') }),
    S.Struct({ t: S.Literal('null') }),
    S.Struct({ t: S.Literal('s'), v: S.String }),
    S.Struct({ t: S.Literal('b'), v: S.Boolean }),
    S.Struct({ t: S.Literal('n'), v: S.String }),
    S.Struct({ t: S.Literal('i'), v: S.String }),
    S.Struct({ t: S.Literal('a'), v: S.Array(WireValue) }),
    S.Struct({ t: S.Literal('o'), v: S.Array(S.Tuple([S.String, WireValue])) })
  ])
)
const numericToken = (value) => (Object.is(value, -0) ? '-0' : value.toString())
const observationBytes = 64 * 1024 * 1024
const minimumNodeBytes = 32
const makeBudget = () => {
  let nodes = 0
  let bytes = 0
  return (depth, textBytes = 32) => {
    nodes++
    bytes += textBytes < minimumNodeBytes ? minimumNodeBytes : textBytes
    return depth <= 64 && nodes <= observationBytes / minimumNodeBytes && bytes <= observationBytes
  }
}
export const pack = Effect.fnUntraced(function* (input) {
  const budget = makeBudget()
  const visit = Effect.fnUntraced(function* (value, ancestors, depth) {
    if (!budget(depth)) {
      return yield* failure('ObservationCapacity')
    }
    if (value === undefined) {
      return { t: 'u' }
    }
    if (value === null) {
      return { t: 'null' }
    }
    if (P.isString(value)) {
      if (!budget(depth, value.length * 6)) {
        return yield* failure('ObservationCapacity')
      }
      return { t: 's', v: value }
    }
    if (P.isBoolean(value)) {
      return { t: 'b', v: value }
    }
    if (P.isNumber(value)) {
      return { t: 'n', v: numericToken(value) }
    }
    if (P.isBigInt(value)) {
      return { t: 'i', v: value.toString() }
    }
    if (!P.isObjectOrArray(value) || A.contains(ancestors, value)) {
      return yield* failure('UnsupportedObservation')
    }
    const next = A.append(ancestors, value)
    if (A.isArray(value)) {
      if (Reflect.ownKeys(value).length !== value.length + 1) {
        return yield* failure('UnsupportedArrayProperties')
      }
      for (let i = 0; i < value.length; i++) {
        const descriptor = Reflect.getOwnPropertyDescriptor(value, i.toString())
        if (
          descriptor === undefined ||
          !('value' in descriptor) ||
          descriptor.enumerable !== true
        ) {
          return yield* failure('UnsupportedArrayIndex')
        }
      }
      return {
        t: 'a',
        v: yield* Effect.forEach(value, (child) => visit(child, next, depth + 1), {
          concurrency: 1
        })
      }
    }
    const prototype = Reflect.getPrototypeOf(value)
    if (prototype !== null && prototype !== Object.prototype) {
      return yield* failure('UnsupportedPrototype')
    }
    const entries = []
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key)
      if (
        !P.isString(key) ||
        descriptor === undefined ||
        !('value' in descriptor) ||
        descriptor.enumerable !== true
      ) {
        return yield* failure('UnsupportedDescriptor')
      }
      if (!budget(depth, key.length * 6)) {
        return yield* failure('ObservationCapacity')
      }
      const child = descriptor.value
      entries.push([key, yield* visit(child, next, depth + 1)])
    }
    return { t: 'o', v: entries }
  })
  return yield* visit(input, [], 0)
})
export const unpack = Effect.fnUntraced(function* (input) {
  const budget = makeBudget()
  const visit = Effect.fnUntraced(function* (node, depth) {
    if (!budget(depth)) {
      return yield* failure('ObservationCapacity')
    }
    if (node.t === 'u') {
      return
    }
    if (node.t === 'null') {
      return null
    }
    if (node.t === 's') {
      if (!budget(depth, node.v.length * 6)) {
        return yield* failure('ObservationCapacity')
      }
      return node.v
    }
    if (node.t === 'b') {
      return node.v
    }
    if (node.t === 'n') {
      const value = Number(node.v)
      if (numericToken(value) !== node.v) {
        return yield* failure('NoncanonicalNumber')
      }
      return value
    }
    if (node.t === 'i') {
      const value = yield* Effect.try({
        try: () => BigInt(node.v),
        catch: () => failure('NoncanonicalBigInt')
      })
      if (value.toString() !== node.v) {
        return yield* failure('NoncanonicalBigInt')
      }
      return value
    }
    if (node.t === 'a') {
      return yield* Effect.forEach(node.v, (child) => visit(child, depth + 1), { concurrency: 1 })
    }
    const keys = A.map(node.v, ([key]) => key)
    if (A.dedupe(keys).length !== keys.length) {
      return yield* failure('DuplicateObservationKey')
    }
    const entries = yield* Effect.forEach(
      node.v,
      Effect.fnUntraced(function* ([key, child]) {
        if (!budget(depth, key.length * 6)) {
          return yield* failure('ObservationCapacity')
        }
        const value = yield* visit(child, depth + 1)
        const entry = [key, value]
        return entry
      }),
      { concurrency: 1 }
    )
    return R.fromEntries(entries)
  })
  return yield* visit(input, 0)
})
export const ObservedValue = WireValue.pipe(
  S.decodeTo(S.Unknown, {
    decode: Getter.transformEffect((input, options) =>
      unpack(input).pipe(
        Effect.mapError(
          () =>
            new Issue.InvalidValue({ expected: 'canonical bounded observation' }, input, options)
        )
      )
    ),
    encode: Getter.transformEffect((input, options) =>
      pack(input).pipe(
        Effect.mapError(
          () =>
            new Issue.InvalidValue({ expected: 'supported bounded observation' }, input, options)
        )
      )
    )
  })
)
