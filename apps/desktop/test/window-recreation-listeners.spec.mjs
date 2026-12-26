import { expect, it } from '@effect/vitest'
import { bootObservations } from '../../../scripts/desktop-foundation/boot-observe.mjs'

it('keeps one listener per download event and one renderer error log after the window is created again', async () => {
  const [{ first, second }] = await bootObservations('recreate-window')
  expect(new Set(first[0]).size).toBe(first[0].length)
  expect(first[0]).toContain('download-log')
  expect(first[1]).toBe(1)
  expect(second).toEqual(first)
})
