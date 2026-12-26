import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Result from 'effect/Result'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as S from 'effect/Schema'
import {
  ObservedValue,
  pack,
  unpack
} from '../../src/renderer/src/transport/RpcObservation.model.js'
import * as Reference from './observation-reference.mjs'
import { random, randomText, randomValue } from './random-values.mjs'

// The outcome with its failure reason, so that both sides must refuse for the same reason.
const outcome = (exit) =>
  Exit.isSuccess(exit)
    ? { value: exit.value }
    : { reasons: exit.cause.reasons.map((reason) => reason.error?.reason ?? String(reason.defect)) }
const run = (effect) => outcome(Effect.runSyncExit(effect))
const codecs = (schema) => {
  const codec = RpcSerialization.json.codecFor(schema)
  return { encode: S.encodeUnknownResult(codec), decode: S.decodeUnknownResult(codec) }
}
const now = codecs(ObservedValue)
const before = codecs(Reference.ObservedValue)
// Compares key order as well, which deep equality ignores.
const same = (left, right) =>
  isDeepStrictEqual(left, right) && isDeepStrictEqual(keyOrder(left), keyOrder(right))
const keyOrder = (value) =>
  value === null || typeof value !== 'object'
    ? null
    : Reflect.ownKeys(value).map((key) => [key, keyOrder(value[key])])

it('packs, writes and reads random values exactly as before', () => {
  const rng = random(6)
  let refused = 0
  for (let round = 0; round < 1500; round++) {
    const value = randomValue(rng, round % 2 === 0 ? 0 : 0.04)
    const expected = run(Reference.pack(value))
    const actual = run(pack(value))
    assert(same(actual, expected), `pack ${round}`)
    const expectedWire = before.encode(value)
    const wire = now.encode(value)
    assert.equal(wire._tag, expectedWire._tag, `encode ${round}`)
    if (Result.isFailure(expectedWire)) {
      refused++
      continue
    }
    const text = JSON.stringify(wire.success)
    assert.equal(text, JSON.stringify(expectedWire.success), `wire ${round}`)
    const parsed = JSON.parse(text)
    const decoded = now.decode(parsed)
    assert(Result.isSuccess(decoded))
    assert(same(decoded.success, before.decode(parsed).success), `decode ${round}`)
    assert(same(run(unpack(parsed)), run(Reference.unpack(parsed))), `unpack ${round}`)
  }
  assert(refused > 50)
})

it('accepts and refuses damaged wire trees exactly as before', () => {
  const rng = random(7)
  const junk = [
    undefined,
    null,
    1,
    true,
    '',
    '01',
    '-0',
    'NaN',
    ' 1',
    '0x1',
    [],
    {},
    [[]],
    ['a'],
    [['a']],
    [['a', { t: 'u' }]],
    [['a', { t: 'u' }, 1]],
    [
      ['a', { t: 'u' }],
      ['a', { t: 'null' }]
    ],
    [{ t: 'u' }]
  ]
  const tags = ['u', 'null', 's', 'b', 'n', 'i', 'a', 'o', 'x', 'constructor', undefined, 1]
  const damage = (node) => {
    if (node === null || typeof node !== 'object') {
      return rng.next() < 0.05 ? rng.pick(junk) : node
    }
    if (Array.isArray(node)) {
      const items = node.map(damage)
      if (rng.next() < 0.03) {
        items.push(rng.pick(junk))
      }
      if (rng.next() < 0.03) {
        items.push(items[0])
      }
      return items
    }
    const changed = { ...node }
    if (rng.next() < 0.04) {
      changed.t = rng.pick(tags)
    }
    if (rng.next() < 0.04) {
      changed.v = rng.pick(junk)
    }
    if (rng.next() < 0.1) {
      changed[randomText(rng, 3)] = rng.pick(junk)
    }
    if ('v' in changed && rng.next() < 0.9) {
      changed.v = damage(changed.v)
    }
    return changed
  }
  const counts = { Success: 0, Failure: 0 }
  for (let round = 0; round < 4000; round++) {
    const tree = damage(Effect.runSync(Reference.pack(randomValue(rng))))
    const wire = JSON.parse(JSON.stringify(tree) ?? 'null')
    const expected = before.decode(wire)
    const actual = now.decode(wire)
    counts[expected._tag]++
    assert.equal(actual._tag, expected._tag, JSON.stringify(wire))
    if (Result.isSuccess(expected)) {
      assert(same(actual.success, expected.success))
    } else {
      assert.equal(String(actual.failure), String(expected.failure))
    }
  }
  assert(counts.Success > 500 && counts.Failure > 500, JSON.stringify(counts))
})

it('refuses at the same depth and text size as before', () => {
  const nested = (depth) => {
    let value = null
    for (let index = 0; index < depth; index++) {
      value = index % 2 === 0 ? [value] : { v: value }
    }
    return value
  }
  const limit = 64 * 1024 * 1024
  for (const value of [
    nested(64),
    nested(65),
    'x'.repeat(Math.floor((limit - 32) / 6)),
    'x'.repeat(Math.floor((limit - 32) / 6) + 1),
    { ['k'.repeat(Math.floor((limit - 64) / 6))]: 1 },
    { ['k'.repeat(Math.floor((limit - 64) / 6) + 1)]: 1 }
  ]) {
    const expected = run(Reference.pack(value))
    assert.deepEqual(run(pack(value)), expected)
    if ('value' in expected) {
      assert.deepEqual(run(unpack(expected.value)), { value })
    }
  }
  // The smallest tree over the depth limit, and too much text spread over a list.
  const deep = Array.from({ length: 65 }).reduce((v) => ({ t: 'a', v: [v] }), { t: 'u' })
  const wide = {
    t: 'a',
    v: Array.from({ length: 7 }, () => ({ t: 's', v: 'x'.repeat(limit / 40) }))
  }
  for (const wire of [deep, deep.v[0], wide, { t: 'a', v: wide.v.slice(1) }]) {
    assert.deepEqual(run(unpack(wire)), run(Reference.unpack(wire)))
    assert.equal(now.decode(wire)._tag, before.decode(wire)._tag)
  }
})

it('refuses a getter at any depth without running it', () => {
  const value = {
    get key() {
      throw new Error('a getter must not run')
    }
  }
  for (const input of [value, [value], { list: [value] }]) {
    assert.deepEqual(run(pack(input)), { reasons: ['UnsupportedDescriptor'] })
  }
})
