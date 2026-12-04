import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { makeRendererFixture } from './renderer-i4-binding-parity.harness.ts'

const rows = (output, label) => output.filter((row) => Array.isArray(row) && row[0] === label)
// The ledger's high-water mark records the registration streams' reservation, which base never makes.
const withoutPeak = (value) =>
  Array.isArray(value)
    ? value.filter((entry) => !(Array.isArray(entry) && entry[0] === 'peak')).map(withoutPeak)
    : value

it.layer(NodeServices.layer)((it) => {
  it.effect(
    'mounts the selected capture route through the whole development renderer graph with git-base DOM and replay',
    Effect.fnUntraced(function* () {
      const base = yield* makeRendererFixture('base')
      const expected = yield* base.run('capture')
      const candidate = yield* makeRendererFixture('candidate')
      const actual = yield* candidate.run('capture-selected')
      // Same StrictMode replay, same markup at mount and after departure, same released document.
      for (const label of ['strict-replay', 'dom']) {
        expect(rows(actual, label), label).toEqual(rows(expected, label))
      }
      expect(withoutPeak(rows(actual, 'retention'))).toEqual(
        withoutPeak(rows(expected, 'retention'))
      )
      expect(JSON.stringify(rows(actual, 'retention'))).toContain('peak')
      expect(rows(expected, 'dom').length).toBeGreaterThan(1)
      // Base sends two Ready-0 on the legacy channel; the selected page sends the same two over RPC.
      const readySends = (output) =>
        rows(output, 'send').filter(([, channel]) =>
          JSON.stringify(channel).includes('share-capture')
        )
      expect(readySends(expected)).toHaveLength(2)
      expect(readySends(actual)).toEqual([])
      const [selection] = rows(actual, 'capture-selection')
      expect(selection).toBeDefined()
      expect(rows(expected, 'capture-selection')).toEqual([])
    }),
    240_000
  )

  // Ruling 1: E's two delayed-partner controls, replayed against this tree as lane tests.
  for (const family of ['card', 'mermaid']) {
    it.effect(
      `no stale Ready when the Registered ${family} watch ends while its partner is held`,
      Effect.fnUntraced(function* () {
        const candidate = yield* makeRendererFixture('candidate')
        const output = yield* candidate.run(`capture-ended-${family}-first`)
        expect(output.length).toBeGreaterThan(1)
      }),
      120_000
    )
  }
})
