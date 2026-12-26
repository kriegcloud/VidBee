import assert from 'node:assert/strict'
import { it } from '@effect/vitest'
import { measureFrame, measureValue } from '../../src/renderer/src/transport/ElectronRpc.model.js'
import * as Reference from './measure-reference.mjs'
import { random, randomText, randomValue } from './random-values.mjs'

it('measures every string exactly as before', () => {
  const rng = random(4)
  for (let round = 0; round < 20_000; round++) {
    const text = randomText(rng)
    assert.deepEqual(measureFrame(text), Reference.measureFrame(text), JSON.stringify(text))
    assert.equal(measureValue(text), Reference.measureValue(text), JSON.stringify(text))
  }
})

it('measures and refuses every value exactly as before', () => {
  const rng = random(5)
  let refused = 0
  for (let round = 0; round < 6000; round++) {
    const value = randomValue(rng, round % 2 === 0 ? 0 : 0.03)
    const expected = Reference.measureValue(value)
    if (expected === undefined) {
      refused++
    }
    assert.equal(measureValue(value), expected, `round ${round}`)
  }
  assert(refused > 100)
})

it('stops at the same depth and size as before', () => {
  const nested = (depth, leaf) => {
    let value = leaf
    for (let index = 0; index < depth; index++) {
      value = index % 2 === 0 ? [value] : { v: value }
    }
    return value
  }
  for (const depth of [255, 256, 257]) {
    for (const leaf of [1, 1n, 'text', new Uint8Array(1)]) {
      const value = nested(depth, leaf)
      assert.equal(measureValue(value), Reference.measureValue(value), `${depth} ${typeof leaf}`)
    }
  }
  assert.equal(measureValue(nested(256, 1)) === undefined, false)
  assert.equal(measureValue(nested(257, 1)), undefined)
  // Each entry counts 2^25 bytes, so the 1 GiB limit lies between two list lengths.
  const block = new Uint8Array(2 ** 24)
  const lists = Array.from({ length: 6 }, (_, index) =>
    Array.from({ length: 28 + index }, () => block)
  )
  const measured = lists.map(measureValue)
  assert.deepEqual(measured, lists.map(Reference.measureValue))
  assert(measured.includes(undefined))
  assert(measured.some((size) => size !== undefined))
})

it('measures a long text in short parts and never cuts a character', () => {
  // Chromium copies the whole source of each call, which Node does not show in its timing.
  const original = TextEncoder.prototype.encodeInto
  let longest = 0
  TextEncoder.prototype.encodeInto = function (source, target) {
    longest = Math.max(longest, source.length)
    return original.call(this, source, target)
  }
  try {
    const limit = Math.floor((16 * 1024) / 3)
    const parts = ['a', '\u4e2d', '\u{1f600}', '"\u{1f600}\\', '\ud83d', '\ude00\ud83d']
    for (const part of parts) {
      for (let before = limit - 3; before <= limit + 1; before++) {
        const long = '\u00e9'.repeat(before) + part.repeat(limit)
        assert.deepEqual(measureFrame(long), Reference.measureFrame(long))
        assert.equal(measureValue(long), Reference.measureValue(long))
      }
    }
    assert(longest > 0 && longest <= limit)
  } finally {
    TextEncoder.prototype.encodeInto = original
  }
})
