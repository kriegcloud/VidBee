// Seeded random values, so that a failure can be repeated.
export const random = (seed) => {
  let state = seed
  const next = () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
  const below = (limit) => Math.floor(next() * limit)
  const pick = (values) => values[below(values.length)]
  return { next, below, pick }
}

// Quotes, backslashes, control characters, JSON structure, 2 and 3 byte
// characters, surrogate pairs and lone surrogates.
const units = [
  34, 92, 0, 5, 10, 31, 32, 44, 58, 65, 91, 93, 123, 125, 127, 128, 233, 2047, 2048, 0x6f_22,
  0xd7_ff, 0xd8_00, 0xd8_3c, 0xdb_ff, 0xdc_00, 0xdf_0d, 0xdf_ff, 0xe0_00, 0xff_ff
]
export const randomText = (rng, limit = 14) =>
  String.fromCharCode(...Array.from({ length: rng.below(limit) }, () => rng.pick(units)))

const keys = ['a', 'b', 'v', 't', '0', '7', '10', '__proto__', 'constructor', 'toJSON', '']
const numbers = [
  0,
  -0,
  1,
  -1.5,
  1e21,
  5e-324,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  1.7e12
]
const define = (target, key, value) =>
  Object.defineProperty(target, key, {
    value,
    configurable: true,
    enumerable: true,
    writable: true
  })

const refused = [
  () => new Date(0),
  () => new Uint8Array(3),
  () => new Float64Array(2),
  () => new Map([[1, 2]]),
  () => new Error('outer', { cause: new Error('inner') }),
  () =>
    new (class Kind {
      a = 1
    })(),
  () => () => 1,
  () => Symbol('refused'),
  () => new Array(2),
  () => Object.assign([1], { extra: 1 }),
  () => Object.assign(new Array(1), { extra: 1 }),
  () => ({ [Symbol('key')]: 1 }),
  () => Object.defineProperty({}, 'hidden', { value: 1 }),
  () => Object.defineProperty([1], '0', { enumerable: false }),
  () => ({
    get value() {
      return 1
    }
  }),
  () => {
    const cycle = {}
    cycle.self = [cycle]
    return cycle
  }
]

/** A nested value; `refusal` is the chance that a leaf is a value the codec refuses. */
export const randomValue = (rng, refusal = 0, depth = 0) => {
  if (rng.next() < refusal) {
    return rng.pick(refused)()
  }
  const kind = rng.below(depth > 4 ? 6 : 10)
  if (kind === 0) {
    return undefined
  }
  if (kind === 1) {
    return null
  }
  if (kind === 2) {
    return randomText(rng)
  }
  if (kind === 3) {
    return rng.next() < 0.5
  }
  if (kind === 4) {
    return rng.next() < 0.6 ? rng.pick(numbers) : (rng.next() - 0.5) * 1e6
  }
  if (kind === 5) {
    return BigInt(rng.below(1e9)) * BigInt(rng.pick([-1, 0, 1, 1e15]))
  }
  const size = rng.below(rng.next() < 0.05 ? 130 : 6)
  if (kind < 8) {
    return Array.from({ length: size }, () => randomValue(rng, refusal, depth + 1))
  }
  const target = rng.next() < 0.1 ? Object.create(null) : {}
  for (let index = 0; index < size; index++) {
    define(
      target,
      rng.next() < 0.6 ? rng.pick(keys) : randomText(rng, 5),
      randomValue(rng, refusal, depth + 1)
    )
  }
  // The same object twice is not a cycle.
  if (size > 2 && rng.next() < 0.2) {
    define(target, 'shared', target[Object.keys(target)[0]])
  }
  return target
}
