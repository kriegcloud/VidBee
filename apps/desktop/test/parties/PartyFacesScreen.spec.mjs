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
    t: (key, values) => [key, ...Object.values(values ?? {})].join(' ')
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
  file: `${id}.jpg`,
  groupTotal: 1,
  ...changes
})
// The host sends suggestions first, then unnamed groups, then named people.
const rows = [
  face('s1', { partyId: 'rei', suggested: true, groupTotal: 2 }),
  face('s2', { partyId: 'rei', suggested: true, groupTotal: 2 }),
  face('u1', { groupTotal: 3 }),
  face('v1', { kind: 'video', itemId: 'clip', file: 'clip.mp4', seconds: 7, groupTotal: 3 }),
  face('v2', { kind: 'video', itemId: 'clip', file: 'clip.mp4', seconds: 42, groupTotal: 3 }),
  face('n1', { partyId: 'rei', confirmed: true, reference: true, groupTotal: 2 }),
  face('n2', { partyId: 'rei', confirmed: true, groupTotal: 2 })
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
const names = (root) => all('tile', root).map((tile) => tile.getAttribute('aria-label'))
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
        stopped: false,
        pending: 0,
        waiting: 0,
        completed: 5,
        failed: 0,
        failures: [],
        rows,
        revision: 9,
        ...report
      }
      const answer = ({ action, limit = 48, offset = 0 }) => ({
        ...state,
        total: state.rows.length,
        rows: action === 'list' ? state.rows.slice(offset, offset + limit) : []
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
        'Parties.Find': vi.fn(async ({ kind }) => ({
          rows: [
            { id: 'band', name: 'Northline', kind: 'organization' },
            { id: 'rei', name: 'Rei', kind: 'person' },
            { id: 'mio', name: 'Mio', kind: 'person' }
          ].filter((party) => kind === undefined || party.kind === kind),
          next: null,
          total: 3,
          revision: 1,
          partial: false
        })),
        'Parties.Create': vi.fn(async ({ name }) => ({ id: 'new', name, kind: 'person' }))
      }
      const edits = () =>
        faces.mock.calls
          .map(([input]) => input)
          .filter(({ action }) => action !== 'list' && action !== 'status')
      root.render(createElement(PartyFaces, props))
      yield* fromPromise(async () => {
        await click('open', page)
        await wait(() =>
          expect(
            document.querySelector('.party-health-progress, [data-testid="faces-enable"]')
          ).toBeTruthy()
        )
        if (state.enabled && state.rows.length > 0) {
          await wait(() => expect(get('tile')).toBeTruthy())
        }
        await test({ answer, edits, faces, state })
      })
    })
  )

it('keeps the order of the host, with the moments of one video together', () => {
  const groups = groupFaces(rows)
  expect(groups.map(({ kind }) => kind)).toEqual(['suggested', 'unnamed', 'named'])
  expect(groups[1].images.map(({ id }) => id)).toEqual(['u1'])
  expect(groups[1].videos).toHaveLength(1)
  expect(groups[1].videos[0].file).toBe('clip.mp4')
  expect(groups[1].videos[0].moments.map(({ id }) => id)).toEqual(['v1', 'v2'])
})

it('counts the faces of a group that later pages still hold', () => {
  const [group] = groupFaces([face('u1', { groupTotal: 60 }), face('u2', { groupTotal: 60 })])
  expect(group.faces).toHaveLength(2)
  expect(group.total).toBe(60)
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
    await wait(() => expect(edits()).toEqual([{ action: 'delete', confirmed: true }]))
    await wait(() => expect(get('delete-confirm')).toBeUndefined())
    await click('enable', page)
    await wait(() => expect(edits().at(-1)).toEqual({ action: 'enable' }))
  })
)

it.live('offers no deletion while nothing is stored', () =>
  scenario({ enabled: false, completed: 0, rows: [] }, {}, async () => {
    expect(get('enable')).toBeTruthy()
    expect(get('delete')).toBeUndefined()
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

it.live('offers the control that fits the state of the search', () =>
  scenario({ pending: 3 }, {}, async ({ edits, state }) => {
    expect(document.querySelector('progress').max).toBe(8)
    expect(document.querySelector('progress').value).toBe(5)
    state.paused = true
    await click('pause', page)
    await wait(() => expect(edits()).toEqual([{ action: 'pause' }]))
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
      expect(edits()).toEqual([{ action: 'assign', ids: ['u1', 'v1', 'v2'], partyId: 'mio' }])
    )
    expect(fixture.client['Parties.Find']).toHaveBeenCalledWith({
      search: '',
      kind: 'person',
      limit: 48
    })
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
    await wait(() => expect(edits()).toEqual([{ action: 'assign', ids: ['u1'], partyId: 'new' }]))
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
        { action: 'confirm', ids: ['s1', 's2'], partyId: 'rei' },
        { action: 'reject', ids: ['s1'], partyId: 'rei' },
        // n1 is already a reference.
        { action: 'approve', ids: ['n2'], partyId: 'rei' }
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
        { action: 'correct', ids: ['n1', 'n2'], from: 'rei' },
        { action: 'correct', ids: ['n1', 'n2'], from: 'rei', decision: 'review' }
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
        from: 'rei',
        partyId: 'mio',
        decision: 'keep'
      })
    )
  })
)

it.live('says what a refused decision means and keeps the selection', () =>
  scenario({}, {}, async ({ answer, edits, faces }) => {
    faces.mockImplementation(async (input) => {
      if (input.action === 'confirm') {
        throw Object.assign(new Error('missing'), { code: 'missing' })
      }
      return answer(input)
    })
    get('select-all', group('suggested')).click()
    await click('confirm', section('suggested'))
    await wait(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toBe('partyFaces.error_missing')
    )
    expect(get('keep')).toBeUndefined()
    await click('reject', section('suggested'))
    await wait(() =>
      expect(edits().at(-1)).toEqual({ action: 'reject', ids: ['s1', 's2'], partyId: 'rei' })
    )
    await wait(() => expect(document.querySelector('[role="alert"]')).toBeNull())
  })
)

it.live('keeps the list still during a scan until someone asks for the new faces', () =>
  scenario({ pending: 1 }, {}, async ({ state }) => {
    const before = names()
    expect(get('latest').getAttribute('aria-disabled')).toBe('true')
    get('latest').focus()
    state.rows = [face('s0', { partyId: 'rei', suggested: true, groupTotal: 3 }), ...rows]
    state.revision = 10
    // Any answer from the host brings the new revision, here the one after a command.
    await click('scan', page)
    await wait(() => expect(get('latest').getAttribute('aria-disabled')).toBe('false'))
    expect(names()).toEqual(before)
    get('latest').click()
    await wait(() => expect(all('tile')).toHaveLength(8))
    await wait(() => expect(get('latest').getAttribute('aria-disabled')).toBe('true'))
    expect(document.activeElement).toBe(get('latest'))
  })
)

it.live('fills an empty list by itself once a scan finds the first face', () =>
  scenario({ pending: 1, rows: [] }, {}, async ({ state }) => {
    await wait(() => expect(document.body.textContent).toContain('partyFaces.waiting'))
    state.rows = [face('u1')]
    state.revision = 10
    await click('scan', page)
    await wait(() => expect(all('tile')).toHaveLength(1))
  })
)

it.live('names the files that failed and counts those that are missing', () =>
  scenario(
    {
      completed: 5,
      failed: 25,
      waiting: 2,
      failures: [
        { id: 'item-a', file: 'a.jpg', reason: 'unreadable' },
        { id: 'item-b', file: 'b.mp4', reason: 'large' }
      ]
    },
    {},
    async () => {
      expect(get('state').textContent).toContain('partyFaces.problems')
      expect(document.querySelector('progress').value).toBe(5)
      expect(document.querySelector('progress').max).toBe(32)
      expect(get('waiting').textContent).toBe('partyFaces.waitingFiles 2')
      expect(get('failures').textContent).toContain('partyFaces.failures 25')
      expect(get('failures').textContent).toContain('partyFaces.shown 2 25')
      expect([...get('failures').querySelectorAll('li')].map((row) => row.textContent)).toEqual([
        'a.jpgpartyFaces.reason_unreadable',
        'b.mp4partyFaces.reason_large'
      ])
      expect(get('stopped')).toBeUndefined()
    }
  )
)

it.live('says that the engine did not start and how to try again', () =>
  scenario({ paused: true, stopped: true, pending: 4 }, {}, async ({ edits }) => {
    expect(get('stopped').textContent).toBe('partyFaces.stopped partyHealth.resume')
    await click('resume', page)
    await wait(() => expect(edits()).toEqual([{ action: 'resume' }]))
  })
)

it.live('opens a video at the chosen moment, jumps between moments and scans it deeply', () =>
  scenario({}, {}, async ({ edits }) => {
    await click('deep', section('unnamed'))
    await wait(() => expect(edits()).toEqual([{ action: 'deep', itemId: 'clip' }]))
    all('tile', group('unnamed'))[2].click()
    await wait(() => expect(get('video')?.dataset.src).toBe('vidbee://v2'))
    expect(document.body.textContent).toContain('clip.mp4 · partyFaces.viewerHelp')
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

it.live('says how much of a large group is on screen, and selects only that', () =>
  scenario(
    { rows: Array.from({ length: 50 }, (_, index) => face(`f${index}`, { groupTotal: 50 })) },
    {},
    async ({ edits }) => {
      await wait(() => expect(all('tile')).toHaveLength(48))
      expect(get('shown').textContent).toBe('partyFaces.shown 48 50')
      expect(get('group').querySelector('h3').textContent).toContain('partyFaces.shown 48 50')
      expect(get('select-all').getAttribute('aria-label')).toContain('partyFaces.selectShown 48')
      document.querySelector('.party-page-footer button').click()
      await wait(() => expect(all('tile')).toHaveLength(50))
      expect(document.querySelector('.party-page-footer')).toBeNull()
      expect(get('select-all').getAttribute('aria-label')).toContain('partyFaces.selectAll')
      await click('assign', section('unnamed'))
      await wait(() => expect(get('person')).toBeTruthy())
      get('person').click()
      await wait(() => expect(edits().at(-1)?.ids).toHaveLength(50))
    }
  )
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
      root.render(createElement(PartyFaces, {}))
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

it.live('starts a person with selected unnamed references without confirming files', () =>
  scenario(
    { rows: [face('u1', { groupTotal: 2 }), face('u2', { groupTotal: 2 })] },
    { partyId: 'rei', name: 'Rei' },
    async ({ faces, edits }) => {
      const choose = get('choose-references')
      choose.focus()
      choose.click()
      await wait(() =>
        expect(faces).toHaveBeenCalledWith({
          action: 'list',
          partyId: 'rei',
          unnamedOnly: true,
          offset: 0,
          limit: 48
        })
      )
      await wait(() => expect(get('select', group('unnamed'))?.disabled).toBe(false))
      expect(document.activeElement).toBe(choose)
      get('select', group('unnamed')).click()
      await click('approve', section('unnamed'))
      await wait(() =>
        expect(edits()).toEqual([{ action: 'approve', ids: ['u1'], partyId: 'rei' }])
      )
      await wait(() => expect(get('choose-references').checked).toBe(false))
    }
  )
)
