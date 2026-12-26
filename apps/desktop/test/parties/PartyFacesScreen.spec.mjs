// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyFaces } from '../../src/renderer/src/pages/parties/PartyFaces.js'
import { groupFaces } from '../../src/renderer/src/pages/parties/PartyFaces.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({ client: {}, seek: vi.fn() }))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { thumbnail: { getLocalPoster: async () => null } },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => fixture.client
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, values) =>
      key === 'partyFaces.counts'
        ? `${values.faces} faces ${values.files} files`
        : values?.name
          ? `${key} ${values.name}`
          : key
  })
}))
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({ DetailRow: () => null }))
vi.mock('../../src/renderer/src/components/media/ZoomPanImage.js', () => ({
  ZoomPanImage: ({ src }) => createElement('img', { 'data-testid': 'faces-image', src })
}))
vi.mock('../../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.js', () => ({
  TranscriptVideoJsPlayer: ({ onSeekReady, onTime, src }) => {
    useEffect(() => {
      onSeekReady(fixture.seek)
      // The first clock report comes before the length is known.
      onTime(0, 0)
      onTime(0, 90)
    }, [onSeekReady, onTime])
    return createElement('div', { 'data-testid': 'faces-video', 'data-src': src })
  }
}))
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
}

const face = (id, changes) => ({
  id,
  itemId: `item-${id}`,
  groupId: 'g1',
  partyId: null,
  kind: 'image',
  crop: 'AAAA',
  seconds: 0,
  reference: false,
  confirmed: false,
  suggested: false,
  score: 0.5,
  ...changes
})
const rows = [
  face('n1', { partyId: 'rei', confirmed: true, reference: true }),
  face('n2', { partyId: 'rei', confirmed: true }),
  face('u1'),
  face('v2', { kind: 'video', itemId: 'clip', seconds: 42 }),
  face('v1', { kind: 'video', itemId: 'clip', seconds: 7 }),
  face('s1', { partyId: 'rei', suggested: true }),
  face('s2', { partyId: 'rei', suggested: true })
]
const all = (id, root = document) => [...root.querySelectorAll(`[data-testid="faces-${id}"]`)]
const get = (id, root) => all(id, root)[0]
const group = (kind) => document.querySelector(`[data-kind="${kind}"]`)
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })
const click = async (id, root) => {
  await wait(() => expect(get(id, root())?.disabled).toBe(false))
  get(id, root()).click()
}
const page = () => document
const section = (kind) => () => group(kind) ?? undefined

const scenario = (report, props, test) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          vi.clearAllMocks()
        })
      )
      const state = {
        enabled: true,
        paused: false,
        pending: 0,
        completed: 5,
        failed: 0,
        total: report.rows?.length ?? rows.length,
        totalFiles: 6,
        rows,
        revision: 9,
        error: null,
        ...report
      }
      const answer = (input) => ({
        ...state,
        rows: state.rows.slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 48))
      })
      const faces = vi.fn(async (input) => answer(input))
      fixture.client = {
        'Parties.Faces': faces,
        'Parties.FaceMedia': vi.fn(async ({ id }) => ({
          url: `vidbee://${id}`,
          seconds: 0,
          kind: id.startsWith('v') ? 'video' : 'image'
        })),
        'Parties.Get': vi.fn(async ({ partyId }) => ({ id: partyId, name: 'Rei' })),
        'Parties.Find': vi.fn(async () => ({
          rows: [
            { id: 'band', name: 'Northline', kind: 'organization' },
            { id: 'rei', name: 'Rei', kind: 'person' },
            { id: 'mio', name: 'Mio', kind: 'person' }
          ],
          next: null,
          total: 3,
          revision: 1,
          partial: false
        })),
        'Parties.Create': vi.fn(async ({ name }) => ({ id: 'new', name, kind: 'person' }))
      }
      const edits = () =>
        faces.mock.calls.map(([input]) => input).filter((input) => input.action !== 'list')
      root.render(createElement(PartyFaces, { revision: 1, ...props }))
      yield* fromPromise(async () => {
        await click('open', page)
        await wait(() =>
          expect(
            document.querySelector('.party-health-progress, [data-testid="faces-enable"]')
          ).toBeTruthy()
        )
        await test({ answer, edits, faces, state })
      })
    })
  )

it('groups suggestions, unnamed people and named people, with video moments in order', () => {
  const groups = groupFaces(rows)
  expect(groups.map(({ kind }) => kind)).toEqual(['suggested', 'unnamed', 'named'])
  expect(groups[1].images.map(({ id }) => id)).toEqual(['u1'])
  expect(groups[1].videos).toHaveLength(1)
  expect(groups[1].videos[0].moments.map(({ id }) => id)).toEqual(['v1', 'v2'])
})

it.live('explains the stored data before turning on, and deletes only after agreement', () =>
  scenario({ enabled: false }, {}, async ({ edits }) => {
    expect(document.body.textContent).toContain('partyFaces.offHelp')
    expect(get('group')).toBeUndefined()
    await click('delete', page)
    await wait(() => expect(get('delete-confirm')).toBeTruthy())
    expect(get('delete-confirm').disabled).toBe(true)
    get('delete-agree').click()
    await click('delete-confirm', page)
    await wait(() => expect(edits()).toEqual([{ action: 'delete', revision: 9, confirmed: true }]))
    await wait(() => expect(get('delete-confirm')).toBeUndefined())
    await click('enable', page)
    await wait(() => expect(edits().at(-1)).toEqual({ action: 'enable', revision: 9 }))
  })
)

it.live('keeps the idle pause button in place when the first job arrives', () =>
  scenario({}, {}, async ({ state }) => {
    const pause = get('pause')
    const scan = get('scan')
    expect(pause.disabled).toBe(true)
    expect(pause.nextElementSibling).toBe(scan)
    state.pending = 1
    await click('scan', page)
    await wait(() => expect(get('pause').disabled).toBe(false))
    expect(get('pause')).toBe(pause)
    expect(pause.nextElementSibling).toBe(scan)
  })
)

it.live('sends each control with the revision current at that moment', () =>
  scenario({ pending: 3 }, {}, async ({ edits, state }) => {
    expect(document.querySelector('progress').max).toBe(8)
    state.revision = 12
    await click('pause', page)
    await wait(() => expect(edits()).toEqual([{ action: 'pause', revision: 12 }]))
    state.paused = true
    await click('scan', page)
    await click('resume', page)
    await click('disable', page)
    await wait(() =>
      expect(edits().map(({ action }) => action)).toEqual(['pause', 'scan', 'resume', 'disable'])
    )
  })
)

it.live('names a whole unnamed group, and offers only people', () =>
  scenario({}, {}, async ({ edits }) => {
    await click('assign', section('unnamed'))
    await wait(() => expect(all('person')).toHaveLength(2))
    all('person')[1].click()
    await wait(() =>
      expect(edits()).toEqual([
        { action: 'assign', ids: ['u1', 'v1', 'v2'], partyId: 'mio', revision: 9 }
      ])
    )
    await wait(() => expect(document.activeElement).toBe(get('notice')))
  })
)

it.live('names only the selected faces with a person created on the way', () =>
  scenario({}, {}, async ({ edits }) => {
    get('select', group('unnamed')).click()
    await click('assign', section('unnamed'))
    await click('new-person', page)
    await wait(() => expect(document.querySelector('.party-form input')).toBeTruthy())
    const input = document.querySelector('.party-form input')
    expect(document.querySelector('.party-form select')).toBeNull()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Aki')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(() =>
      expect(document.querySelector('.party-form [type="submit"]').disabled).toBe(false)
    )
    document.querySelector('.party-form [type="submit"]').click()
    await wait(() =>
      expect(edits()).toEqual([{ action: 'assign', ids: ['u1'], partyId: 'new', revision: 9 }])
    )
  })
)

it.live('keeps confirming, rejecting and approving references apart', () =>
  scenario({}, {}, async ({ edits }) => {
    await wait(() => expect(group('suggested').textContent).toContain('Rei'))
    expect(get('confirm', group('suggested')).disabled).toBe(true)
    get('select-all', group('suggested')).click()
    await click('confirm', section('suggested'))
    await wait(() => expect(edits()).toHaveLength(1))
    await wait(() => expect(get('select-all', group('suggested')).disabled).toBe(false))
    get('select', group('suggested')).click()
    await click('reject', section('suggested'))
    await wait(() => expect(edits()).toHaveLength(2))
    await wait(() => expect(get('select-all', group('named')).disabled).toBe(false))
    get('select-all', group('named')).click()
    await click('approve', section('named'))
    await wait(() =>
      expect(edits()).toEqual([
        { action: 'confirm', ids: ['s1', 's2'], partyId: 'rei', revision: 9 },
        { action: 'reject', ids: ['s1'], partyId: 'rei', revision: 9 },
        // n1 is already a reference.
        { action: 'approve', ids: ['n2'], partyId: 'rei', revision: 9 }
      ])
    )
  })
)

it.live('asks what happens to the last supporting appearance, then resubmits the batch', () =>
  scenario({}, {}, async ({ answer, edits, faces }) => {
    faces.mockImplementation(async (input) => {
      if (input.action === 'correct' && !input.decision) {
        throw Object.assign(new Error('conflict'), { code: 'conflict' })
      }
      return answer(input)
    })
    get('select-all', group('named')).click()
    await click('remove', section('named'))
    await click('review', page)
    await wait(() =>
      expect(edits()).toEqual([
        { action: 'correct', ids: ['n1', 'n2'], revision: 9 },
        { action: 'correct', ids: ['n1', 'n2'], revision: 9, decision: 'review' }
      ])
    )
    await wait(() => expect(get('review')).toBeUndefined())
    get('select', group('named')).click()
    await click('move', section('named'))
    // The person the faces already have is not a destination.
    await wait(() => expect(all('person')).toHaveLength(1))
    get('person').click()
    await click('keep', page)
    await wait(() =>
      expect(edits().at(-1)).toEqual({
        action: 'correct',
        ids: ['n1'],
        partyId: 'mio',
        revision: 9,
        decision: 'keep'
      })
    )
  })
)

it.live('shows other failures without asking for a decision', () =>
  scenario({}, {}, async ({ answer, faces }) => {
    faces.mockImplementation(async (input) => {
      if (input.action === 'confirm') {
        throw Object.assign(new Error('conflict'), { code: 'conflict' })
      }
      return answer(input)
    })
    get('select-all', group('suggested')).click()
    await click('confirm', section('suggested'))
    await wait(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        'parties.error_conflict'
      )
    )
    expect(get('keep')).toBeUndefined()
  })
)

it.live('opens a video at the chosen moment, jumps between moments and scans it deeply', () =>
  scenario({}, {}, async ({ edits }) => {
    await click('deep', section('unnamed'))
    await wait(() => expect(edits()).toEqual([{ action: 'deep', ids: ['v2'], revision: 9 }]))
    all('tile', group('unnamed'))[2].click()
    await wait(() => expect(get('video')?.dataset.src).toBe('vidbee://v2'))
    await wait(() => expect(fixture.seek.mock.calls).toEqual([[42]]))
    get('jump').click()
    expect(fixture.seek).toHaveBeenLastCalledWith(7)
  })
)

it.live('limits the list to one person and leaves deleting to the directory', () =>
  scenario({}, { partyId: 'rei', name: 'Rei' }, async ({ faces }) => {
    expect(faces).toHaveBeenCalledWith({ action: 'list', partyId: 'rei', offset: 0, limit: 48 })
    expect(get('delete')).toBeUndefined()
    expect(fixture.client['Parties.Get']).not.toHaveBeenCalled()
  })
)

it.live('loads further pages without repeating a face', () =>
  scenario({ rows: Array.from({ length: 50 }, (_, index) => face(`f${index}`)) }, {}, async () => {
    await wait(() => expect(all('tile')).toHaveLength(48))
    document.querySelector('.party-page-footer button').click()
    await wait(() => expect(all('tile')).toHaveLength(50))
    expect(document.querySelector('.party-page-footer')).toBeNull()
  })
)

it.live('reports a host without face recognition', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
        })
      )
      fixture.client = {}
      root.render(createElement(PartyFaces, { revision: 1 }))
      yield* fromPromise(async () => {
        await click('open', page)
        await wait(() =>
          expect(document.querySelector('[role="alert"]')?.textContent).toContain(
            'parties.error_unavailable'
          )
        )
      })
    })
  )
)

it('groups nearby detections into reviewable video moments and jumps to a real detection', () => {
  const entries = [0, 1, 3.9, 42].map((seconds, i) =>
    face(String(i), { kind: 'video', itemId: 'clip', seconds, score: i === 1 ? 0.99 : 0.8 })
  )
  const [visit] = groupFaces(entries)
  expect(visit.videos[0].moments.map((row) => row.seconds)).toEqual([1, 42])
  expect(visit.faces.map((row) => row.seconds)).toEqual([1, 42])
})

it.live('starts a person with selected unnamed references without confirming files', () =>
  scenario(
    { rows: [face('u1'), face('u2')] },
    { partyId: 'rei', name: 'Rei' },
    async ({ faces, edits }) => {
      await click('choose-references', page)
      await wait(() =>
        expect(faces).toHaveBeenCalledWith({
          action: 'list',
          partyId: 'rei',
          unnamedOnly: true,
          offset: 0,
          limit: 48
        })
      )
      await wait(() => expect(get('select', group('unnamed'))).toBeTruthy())
      get('select', group('unnamed')).click()
      await click('approve', section('unnamed'))
      await wait(() =>
        expect(edits()).toEqual([{ action: 'approve', ids: ['u1'], partyId: 'rei', revision: 9 }])
      )
      await wait(() => expect(get('choose-references').checked).toBe(false))
    }
  )
)

const mixed = Array.from({ length: 12 }, (_, index) =>
  face(`mixed-${index}`, { itemId: index === 0 ? 'solo' : 'shared' })
)
const escapeDialog = () =>
  document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  )

it.live('trims a group by detection, resets it, and never assigns an emptied draft', () =>
  scenario({ rows: mixed, total: 12, totalFiles: 2 }, {}, async ({ edits }) => {
    await click('queue-groups', page)
    await click('exclude', page)
    await wait(() => expect(get('included').textContent).toContain('11 faces 1 files'))
    await click('assign', page)
    await wait(() => expect(get('person')).toBeTruthy())
    escapeDialog()
    await wait(() => expect(get('person')).toBeUndefined())
    expect(edits()).toEqual([])
    await click('reset', page)
    await wait(() => expect(get('included').textContent).toContain('12 faces 2 files'))
    await click('clear', page)
    await wait(() => expect(get('assign').disabled).toBe(true))
    await click('reset', page)
    await click('exclude', page)
    await click('assign', page)
    await click('person', page)
    await wait(() =>
      expect(edits()).toEqual([
        {
          action: 'assign',
          ids: mixed.slice(1).map((row) => row.id),
          partyId: 'rei',
          revision: 9
        }
      ])
    )
  })
)

it.live('keeps a 48-face selection fixed across pages and clears it across queues', () =>
  scenario(
    {
      rows: Array.from({ length: 1308 }, (_, i) => face(String(i))),
      total: 1308,
      totalFiles: 1308
    },
    {},
    async ({ edits }) => {
      await click('queue-unassigned', page)
      await click('select-loaded', page)
      await wait(() => expect(get('counts').textContent).toContain('1308 faces 1308 files'))
      document.querySelector('.party-page-footer button').click()
      await wait(() => expect(all('tile')).toHaveLength(96))
      expect(all('select').filter((box) => box.checked)).toHaveLength(48)
      await click('ignore', page)
      await wait(() =>
        expect(edits()).toEqual([
          { action: 'ignore', ids: Array.from({ length: 48 }, (_, i) => String(i)), revision: 9 }
        ])
      )
      await click('queue-ignored', page)
      await wait(() => expect(get('restore')?.disabled).toBe(true))
      expect(get('assign')).toBeUndefined()
      await click('select', page)
      await click('restore', page)
      await wait(() =>
        expect(edits().at(-1)).toEqual({ action: 'restore', ids: ['0'], revision: 9 })
      )
    }
  )
)

it.live('discards late queue results and distinguishes failure, retry, loading and empty', () =>
  scenario({}, {}, async ({ faces, answer }) => {
    let release
    const pending = new Promise((resolve) => {
      release = resolve
    })
    let failed = false
    faces.mockImplementation(async (input) => {
      if (input.queue === 'groups') {
        return pending
      }
      if (!failed) {
        failed = true
        throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
      }
      return { ...answer(input), rows: [], total: 0, totalFiles: 0 }
    })
    await click('queue-groups', page)
    await wait(() => expect(document.body.textContent).toContain('parties.loading'))
    expect(get('tile')).toBeUndefined()
    await click('queue-suggestions', page)
    await wait(() => expect(document.querySelector('[role="alert"] button')).toBeTruthy())
    document.querySelector('[role="alert"] button').click()
    await wait(() => expect(document.body.textContent).toContain('partyFaces.queueEmpty'))
    release(answer({}))
    await pending
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(get('tile')).toBeUndefined()
    expect(get('queue-suggestions').getAttribute('aria-pressed')).toBe('true')
  })
)

it.live('keeps source focus and selected evidence when checking person history', () =>
  scenario({}, { partyId: 'rei', name: 'Rei' }, async ({ faces }) => {
    for (const queue of ['confirmed', 'references', 'suggestions']) {
      await click(`queue-${queue}`, page)
      await wait(() =>
        expect(faces).toHaveBeenCalledWith({
          action: 'list',
          queue,
          partyId: 'rei',
          offset: 0,
          limit: 48
        })
      )
    }
    await click('select', page)
    const source = get('tile')
    source.focus()
    source.click()
    await wait(() => expect(document.querySelectorAll('[role="dialog"]').length).toBe(2))
    escapeDialog()
    await wait(() => expect(document.activeElement).toBe(source))
    expect(get('select').checked).toBe(true)
  })
)

it.live('keeps an edited group empty after the host invalidates its membership', () =>
  scenario({ rows: mixed }, {}, async ({ state, edits }) => {
    await click('exclude', page)
    await wait(() => expect(get('included').textContent).toContain('11 faces'))
    state.revision += 1
    state.rows = [...mixed, face('later')]
    await click('scan', page)
    await wait(() => expect(get('notice').textContent).toContain('partyFaces.stale'))
    expect(get('assign').disabled).toBe(true)
    expect(all('select').some((box) => box.checked)).toBe(false)
    expect(edits()).toEqual([{ action: 'scan', revision: 10 }])
  })
)

it.live('does not revive a different group’s exclusions after a successful write', () =>
  scenario({ rows: [...mixed, face('other', { groupId: 'other' })] }, {}, async ({ edits }) => {
    await click('exclude', page)
    await wait(() => expect(all('assign')[1]).toBeTruthy())
    all('assign')[1].click()
    await click('person', page)
    await wait(() => expect(edits()[0].ids).toEqual(['other']))
    await wait(() => expect(get('assign').disabled).toBe(true))
    expect(get('included').textContent).toContain('0 faces 0 files')
    await click('include', page)
    await click('assign', page)
    await click('person', page)
    await wait(() => expect(edits()[1].ids).toEqual(['mixed-0']))
  })
)

it.live('allows leaving the reference picker even when its first load fails', () =>
  scenario({}, { partyId: 'rei', name: 'Rei' }, async ({ faces, answer }) => {
    faces.mockImplementation(async (input) => {
      if (input.unnamedOnly) {
        throw Object.assign(new Error('read failed'), { code: 'unavailable' })
      }
      return answer(input)
    })
    await click('choose-references', page)
    await wait(() => expect(document.querySelector('[role="alert"]')).toBeTruthy())
    await click('choose-references', page)
    await wait(() => expect(get('queue-history').getAttribute('aria-pressed')).toBe('true'))
    await wait(() => expect(get('tile')).toBeTruthy())
  })
)

it.live(
  'reports selection by file, clears overlapping selections and distinguishes identical timecodes',
  () =>
    scenario(
      {
        rows: ['a', 'b', 'b'].map((itemId, i) =>
          face(String(i), { kind: 'video', itemId, seconds: 5 })
        )
      },
      {},
      async ({ edits }) => {
        await click('queue-groups', page)
        await click('select-loaded', page)
        await wait(() =>
          expect(get('counts').textContent).toContain('partyFaces.selected · 3 faces 2 files')
        )
        expect(get('counts').getAttribute('role')).toBe('status')
        for (const key of ['select', 'tile', 'exclude']) {
          const controls = all(key)
          expect(controls).toHaveLength(3)
          expect(controls.every((control) => control.tabIndex === 0)).toBe(true)
          expect(new Set(controls.map((control) => control.getAttribute('aria-label'))).size).toBe(
            3
          )
        }
        expect(get('select-loaded').getAttribute('aria-disabled')).toBe('true')
        get('clear').focus()
        await click('clear', page)
        await wait(() => expect(get('clear').getAttribute('aria-disabled')).toBe('true'))
        expect(document.activeElement).toBe(get('clear'))
        get('select-loaded').focus()
        await click('select-loaded', page)
        await wait(() => expect(get('select-loaded').getAttribute('aria-disabled')).toBe('true'))
        expect(document.activeElement).toBe(get('select-loaded'))
        await click('queue-unassigned', page)
        await wait(() =>
          expect(get('counts')?.textContent).toContain('partyFaces.selected · 0 faces 0 files')
        )
        expect(all('select').some((box) => box.checked)).toBe(false)
        expect(edits()).toEqual([])
      }
    )
)

async function loadOversizedQueue() {
  await click('queue-unassigned', page)
  for (let index = 1; index <= 10; index++) {
    await wait(() =>
      expect(document.querySelector('.party-page-footer button')?.disabled).toBe(false)
    )
    document.querySelector('.party-page-footer button').click()
    await wait(() => expect(all('select').length).toBe(Math.min(501, 48 * (index + 1))))
  }
  expect(get('select-loaded').disabled).toBe(true)
}

it.live('refuses to expand a 500-detection selection across groups', () =>
  scenario(
    {
      rows: Array.from({ length: 501 }, (_, i) =>
        face(String(i), { groupId: i === 500 ? 'last' : 'first' })
      )
    },
    {},
    async ({ edits }) => {
      await loadOversizedQueue()
      await click('select-all', page)
      await wait(() => expect(all('select').filter((box) => box.checked)).toHaveLength(500))
      all('select').at(-1).click()
      await wait(() => expect(get('notice')?.textContent).toContain('partyFaces.batchLimit'))
      expect(all('select').at(-1).checked).toBe(false)
      expect(edits()).toEqual([])
      await click('ignore', page)
      await wait(() =>
        expect(edits()[0].ids).toEqual(Array.from({ length: 500 }, (_, i) => String(i)))
      )
    }
  )
)

it.live('requires an explicit subset to name a single group over the batch limit', () =>
  scenario(
    { rows: Array.from({ length: 501 }, (_, i) => face(String(i), { groupId: 'one' })) },
    {},
    async ({ edits }) => {
      await loadOversizedQueue()
      expect(all('select-all')).toHaveLength(1)
      expect(get('select-all').disabled).toBe(true)
      expect(get('assign').disabled).toBe(true)
      all('select').at(-1).click()
      await wait(() => expect(get('assign').disabled).toBe(false))
      await click('assign', page)
      await click('person', page)
      await wait(() =>
        expect(edits()).toEqual([{ action: 'assign', ids: ['500'], partyId: 'rei', revision: 9 }])
      )
    }
  )
)
