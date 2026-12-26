// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { TranscriptExportDialog } from '../src/renderer/src/components/transcript/TranscriptExportDialog.js'
import { alignSubtitleCues } from '../src/shared/subtitle-export.js'

/** The alignment before it skipped rows that had already ended. */
const alignEveryRow = (primary, secondary) => {
  const rows = primary
    .map((cue, index) => ({ ...cue, index }))
    .sort((left, right) => left.startMs - right.startMs)
  const result = primary.map(() => [])
  for (const cue of [...secondary].sort((left, right) => left.startMs - right.startMs)) {
    const text = cue.text.trim()
    if (!text) {
      continue
    }
    let best = -1
    let overlap = 0
    for (const row of rows) {
      if (row.startMs >= cue.endMs) {
        break
      }
      const shared = Math.min(row.endMs, cue.endMs) - Math.max(row.startMs, cue.startMs)
      if (shared > overlap) {
        best = row.index
        overlap = shared
      }
    }
    if (best >= 0 && result[best].at(-1) !== text) {
      result[best].push(text)
    }
  }
  return result.map((lines) => lines.join('\n'))
}

/** Repeatable numbers from 0 up to 1. */
const makeRandom = (seed) => {
  let state = seed
  return () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
}

it('two caption tracks align as before on random cues that overlap', () => {
  const random = makeRandom(7)
  const cues = () =>
    Array.from({ length: Math.floor(random() * 12) }, () => {
      const startMs = Math.floor(random() * 60)
      return {
        startMs,
        endMs: startMs + Math.floor(random() * 30),
        text: ['a', 'b', ' ', 'c '][Math.floor(random() * 4)]
      }
    })
  for (let round = 0; round < 5000; round++) {
    const primary = cues()
    const secondary = cues()
    expect(alignSubtitleCues(primary, secondary)).toEqual(alignEveryRow(primary, secondary))
  }
})

it('aligning long tracks reads each line a few times, not once per cue', () => {
  let reads = 0
  const cues = Array.from({ length: 2000 }, (_, index) => ({
    startMs: index * 3000,
    endMs: index * 3000 + 2900,
    text: `line ${index}`
  }))
  const max = vi.spyOn(Math, 'max').mockImplementation((...values) => {
    reads++
    return values.reduce((left, right) => (left > right ? left : right))
  })
  const aligned = alignSubtitleCues(cues, cues)
  max.mockRestore()
  expect(aligned).toEqual(cues.map((cue) => cue.text))
  expect(reads).toBeLessThan(cues.length * 4)
})

const Pass = ({ children }) => createElement('div', null, children)

it.live('a closed export dialog builds no text and opens with the current lines', () =>
  Effect.scoped(
    Effect.gen(function* () {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
      const host = window.document.createElement('div')
      window.document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          act(() => root.unmount())
          host.remove()
          vi.unstubAllGlobals()
        })
      )
      const built = []
      const parts = Object.fromEntries(
        [
          'Badge',
          'Button',
          'Dialog',
          'DialogClose',
          'DialogContent',
          'DialogDescription',
          'DialogFooter',
          'DialogHeader',
          'DialogTitle',
          'Label',
          'Progress',
          'ScrollArea',
          'Select',
          'SelectContent',
          'SelectItem',
          'SelectTrigger',
          'SelectValue',
          'Switch'
        ].map((name) => [name, Pass])
      )
      const ports = {
        ...parts,
        cn: () => '',
        buildUnits: (segments) => segments,
        buildText: ({ segments }) => {
          const text = segments.map((segment) => segment.text).join(' ')
          if (segments.length > 0) {
            built.push(text)
          }
          return text
        },
        onProgress: () => () => {}
      }
      const resolveSpeaker = () => 'A'
      const show = (open, text) =>
        act(() =>
          root.render(
            createElement(TranscriptExportDialog, {
              onOpenChange: () => {},
              open,
              ports,
              resolveSpeaker,
              segments: [{ id: 's', startMs: 0, endMs: 1, text }],
              title: 'Title'
            })
          )
        )
      const preview = () => host.querySelector('pre')?.textContent
      show(false, 'one')
      show(false, 'two')
      expect(built).toEqual([])
      show(true, 'three')
      expect(built).toEqual(['three'])
      expect(preview()).toBe('three')
      // The text stays while the dialog fades out.
      show(false, 'four')
      expect(built).toEqual(['three'])
      expect(preview()).toBe('three')
      show(true, 'five')
      expect(preview()).toBe('five')
    })
  )
)
