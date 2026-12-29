// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as HashMap from 'effect/HashMap'
import * as Option from 'effect/Option'
import { createElement, useEffect, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyFaces } from '../../src/renderer/src/pages/parties/PartyFaces.js'
import {
  faceCounts,
  faceLabels,
  groupFaces
} from '../../src/renderer/src/pages/parties/PartyFaces.model.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'
import { faceLimit } from '../../src/shared/PartyFaces.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => {
  let listeners = []
  return {
    client: {},
    language: '',
    seek: vi.fn(),
    speak: (language) => {
      fixture.language = language
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener) => {
      listeners.push(listener)
      return () => {
        listeners = listeners.filter((other) => other !== listener)
      }
    }
  }
})
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { thumbnail: { getLocalPoster: async () => null } },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => fixture.client
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => {
    const language = useSyncExternalStore(fixture.subscribe, () => fixture.language)
    return { t: (key, values) => [`${language}${key}`, ...Object.values(values ?? {})].join(' ') }
  }
}))
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({ DetailRow: () => null }))
vi.mock('../../src/renderer/src/components/media/ZoomPanImage.js', () => ({
  ZoomPanImage: ({ mark, src }) =>
    createElement('img', { 'data-mark': mark?.join(), 'data-testid': 'faces-image', src })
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
  await wait(() => {
    expect(get(id, root())?.disabled).toBe(false)
    expect(get(id, root()).getAttribute('aria-disabled')).not.toBe('true')
  })
  get(id, root()).click()
}
const openQueue = async (view) => {
  await click(`queue-${view}`, page)
  await wait(() => expect(get(`queue-${view}`).getAttribute('aria-pressed')).toBe('true'))
}
const checkedBoxes = () => all('select').filter((box) => box.checked)
const linkedPerson = () => document.querySelector('.party-notice [data-testid="faces-open"]')
const closeDialog = () =>
  document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  )
const page = () => document
const names = (root) => all('tile', root).map((tile) => tile.getAttribute('aria-label'))
const section = (kind) => () => group(kind) ?? undefined

/** Like the host: a page ends with a complete group, unless that group is over the limit. */
const hostPage = (list, offset, limit) => {
  let end = offset + limit
  while (end < list.length && groupFaces(list.slice(end - 1, end + 1)).length === 1) {
    end += 1
  }
  return list.slice(offset, Math.min(end, offset + faceLimit))
}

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
          fixture.language = ''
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
        totalFiles: faceCounts(state.rows).files,
        rows: action === 'list' ? hostPage(state.rows, offset, limit) : []
      })
      const faces = vi.fn(async (input) => answer(input))
      fixture.client = {
        'Parties.Faces': faces,
        'Parties.FaceMedia': vi.fn(async ({ id }) => ({
          url: `vidbee://${id}`,
          seconds: 0,
          kind: id.startsWith('v') ? 'video' : 'image',
          ...(id.startsWith('v') ? {} : { box: [0.1, 0.2, 0.3, 0.4] }),
          sources: [{ site: 'instagram', account: 'publisher', listing: 'posts' }]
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
        await click(props.suggestions ? 'open-suggestions' : 'open', page)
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

it('counts files once and tells apart the names of faces that look the same', () => {
  const same = { kind: 'video', itemId: 'clip', file: 'clip.mp4', seconds: 5 }
  const faces = [face('a'), face('b', same), face('c', same)]
  expect(faceCounts(faces)).toEqual({ faces: 3, files: 2 })
  const labels = faceLabels(faces, ({ file }) => file)
  expect(faces.map(({ id }) => Option.getOrNull(HashMap.get(labels, id)))).toEqual([
    'a.jpg',
    'clip.mp4 · 1',
    'clip.mp4 · 2'
  ])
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
    expect(get('notice').textContent).toBe('partyFaces.done_assign · 3')
    expect(linkedPerson().textContent).toContain('Mio')
    linkedPerson().click()
    await wait(() => expect(document.body.textContent).toContain('partyFaces.title · Mio'))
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
    let answers = 'first'
    faces.mockImplementation(async (input) => {
      if (input.action === 'correct' && !input.decision) {
        throw PartyFailure.make({ code: 'conflict', answers })
      }
      if (input.action === 'correct' && input.answers !== answers) {
        throw PartyFailure.make({ code: 'changed' })
      }
      return answer(input)
    })
    get('select-all', group('named')).click()
    await click('remove', section('named'))
    await click('review', page)
    await wait(() =>
      expect(edits()).toEqual([
        { action: 'correct', ids: ['n1', 'n2'], from: 'rei' },
        // The choice names the answers that the question was about.
        {
          action: 'correct',
          ids: ['n1', 'n2'],
          from: 'rei',
          decision: 'review',
          answers: 'first'
        }
      ])
    )
    await wait(() => expect(get('review')).toBeUndefined())
    await click('select', section('named'))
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
        decision: 'keep',
        answers: 'first'
      })
    )
    // The question in between does not lose who the faces went to.
    await wait(() => expect(linkedPerson()?.textContent).toContain('Mio'))
    await click('select', section('named'))
    await click('remove', section('named'))
    await wait(() => expect(get('keep')).toBeTruthy())
    // Someone answers for the file while the question is open, so the choice no longer fits.
    answers = 'second'
    await click('keep', page)
    await wait(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toBe('partyFaces.error_changed')
    )
    expect(get('keep')).toBeUndefined()
    await click('remove', section('named'))
    await click('keep', page)
    await wait(() => expect(edits().at(-1)).toMatchObject({ decision: 'keep', answers: 'second' }))
    await wait(() => expect(get('notice')?.textContent).toBe('partyFaces.done_correct · 1'))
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

it.live('keeps the title of an open face in the language of the app', () =>
  scenario({}, {}, async () => {
    const title = () => get('image')?.closest('[role="dialog"]').querySelector('h2').textContent
    await wait(() => expect(group('suggested').textContent).toContain('Rei'))
    for (const [kind, expected] of [
      ['suggested', 'partyFaces.suggestion Rei'],
      ['unnamed', 'partyFaces.unnamed 1'],
      ['named', 'Rei']
    ]) {
      get('tile', group(kind)).click()
      await wait(() => expect(title()).toBe(expected))
      fixture.speak('de:')
      await wait(() => expect(title()).toBe(expected.replace('partyFaces', 'de:partyFaces')))
      fixture.speak('')
      closeDialog()
      await wait(() => expect(get('image')).toBeUndefined())
    }
  })
)

it.live('gives every control of a person and of the suggestions for this person its own name', () =>
  scenario(
    {
      rows: [
        face('s1', { kind: 'video', itemId: 'clip', partyId: 'rei', suggested: true }),
        face('n1', { kind: 'video', itemId: 'clip', partyId: 'rei', confirmed: true })
      ].map((row) => ({ ...row, file: 'clip.mp4' }))
    },
    {},
    async () => {
      await wait(() => expect(group('suggested').textContent).toContain('Rei'))
      const controls = [...document.querySelectorAll('.party-face-group, .party-face-group *')]
      const labels = controls.flatMap((node) => node.getAttribute('aria-label') ?? [])
      expect(all('deep').map((node) => node.getAttribute('aria-label'))).toEqual([
        'partyFaces.deep · clip.mp4 · partyFaces.suggestion Rei',
        'partyFaces.deep · clip.mp4 · Rei'
      ])
      expect(labels.filter((label, index) => labels.indexOf(label) !== index)).toEqual([])
    }
  )
)

it.live('asks once when the list and the state cannot be read, and repeats both', () =>
  scenario({}, {}, async ({ answer, faces }) => {
    const alerts = () => [...document.querySelectorAll('[role="alert"]')]
    faces.mockRejectedValue(new Error('Offline'))
    // The failed action reads the state again. Another view then reads the list and forgets the action.
    await click('scan', page)
    await wait(() => expect(alerts()).toHaveLength(2))
    await openQueue('unassigned')
    // Until the list has failed too, Retry has only the state to repeat.
    await wait(() => expect(document.body.textContent).not.toContain('parties.loading'))
    expect(faces.mock.lastCall[0].action).toBe('list')
    expect(alerts()).toHaveLength(1)
    const before = faces.mock.calls.length
    faces.mockImplementation(async (input) => answer(input))
    alerts()[0].querySelector('button').click()
    await wait(() => expect(alerts()).toHaveLength(0))
    const repeated = faces.mock.calls.slice(before).map(([{ action }]) => action)
    expect(repeated).toContain('list')
    expect(repeated).toContain('status')
  })
)

it.live('limits the list to one person and leaves deleting to the directory', () =>
  scenario({}, { partyId: 'rei', name: 'Rei' }, async ({ faces }) => {
    expect(faces).toHaveBeenCalledWith({ action: 'list', partyId: 'rei', offset: 0, limit: 48 })
    expect(get('delete')).toBeUndefined()
    expect(fixture.client['Parties.Get']).not.toHaveBeenCalled()
  })
)

it.live('says how much of a very large group is on screen, and selects only that', () =>
  scenario(
    { rows: Array.from({ length: 510 }, (_, index) => face(`f${index}`, { groupTotal: 510 })) },
    {},
    async () => {
      await wait(() => expect(all('tile')).toHaveLength(500))
      expect(get('counts').textContent).toContain('partyFaces.total · partyFaces.counts 510 510')
      expect(get('counts').textContent).toContain('partyFaces.loaded · partyFaces.counts 500 500')
      expect(get('group').querySelector('h3').textContent).toContain('partyFaces.shown 500 510')
      expect(get('select-all').getAttribute('aria-label')).toContain('partyFaces.selectShown 500')
      await click('select-all', page)
      await wait(() => expect(checkedBoxes()).toHaveLength(500))
      document.querySelector('.party-page-footer button').click()
      await wait(() => expect(all('tile')).toHaveLength(510))
      expect(checkedBoxes()).toHaveLength(500)
      expect(document.querySelector('.party-page-footer')).toBeNull()
      expect(get('select-all').getAttribute('aria-label')).toContain('partyFaces.selectAll')
    }
  )
)

it.live('shows a group that is larger than a page in one piece', () =>
  scenario(
    { rows: Array.from({ length: 50 }, (_, index) => face(`f${index}`, { groupTotal: 50 })) },
    {},
    async ({ edits }) => {
      await wait(() => expect(all('tile')).toHaveLength(50))
      expect(document.querySelector('.party-page-footer')).toBeNull()
      expect(get('group').querySelector('h3').textContent).not.toContain('partyFaces.shown')
      expect(get('select-all').getAttribute('aria-label')).toContain('partyFaces.selectAll')
      await click('assign', section('unnamed'))
      await wait(() => expect(get('person')).toBeTruthy())
      get('person').click()
      await wait(() => expect(edits().at(-1)?.ids).toHaveLength(50))
    }
  )
)

it.live('asks for names again with every new list, but not for the next page', () =>
  scenario(
    {
      rows: [
        face('n1', { partyId: 'rei', confirmed: true }),
        ...Array.from({ length: 60 }, (_, index) => face(`f${index}`, { groupId: `g${index}` }))
      ]
    },
    {},
    async ({ state }) => {
      const title = () => group('named').querySelector('h3').textContent
      const reads = fixture.client['Parties.Get']
      await wait(() => expect(title()).toContain('Rei'))
      expect(all('tile')).toHaveLength(48)
      document.querySelector('.party-page-footer button').click()
      await wait(() => expect(all('tile')).toHaveLength(61))
      expect(title()).toContain('Rei')
      expect(reads).toHaveBeenCalledExactlyOnceWith({ partyId: 'rei' })
      // Someone renames the person in another window.
      reads.mockImplementation(async ({ partyId }) => ({ id: partyId, name: 'Kaya' }))
      state.revision = 10
      await click('scan', page)
      await click('latest', page)
      await wait(() => expect(title()).toContain('Kaya'))
      expect(reads).toHaveBeenCalledTimes(2)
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

const mixed = Array.from({ length: 12 }, (_, index) =>
  face(`mixed-${index}`, { itemId: index === 0 ? 'solo' : 'shared', groupTotal: 12 })
)
const ids = (rows) => rows.map((row) => row.id)
const included = (faces, files) => `partyFaces.remaining · partyFaces.counts ${faces} ${files}`

it.live('trims a group by detection, resets it, and never assigns an emptied draft', () =>
  scenario({ rows: mixed }, {}, async ({ edits }) => {
    await openQueue('groups')
    await click('exclude', page)
    await wait(() => expect(get('included').textContent).toBe(included(11, 1)))
    await click('assign', page)
    await wait(() => expect(get('person')).toBeTruthy())
    closeDialog()
    await wait(() => expect(get('person')).toBeUndefined())
    expect(edits()).toEqual([])
    await click('reset', page)
    await wait(() => expect(get('included').textContent).toBe(included(12, 2)))
    await click('clear', page)
    await wait(() => expect(get('included').textContent).toBe(included(0, 0)))
    expect(get('assign').disabled).toBe(true)
    await click('reset', page)
    await click('exclude', page)
    await click('assign', page)
    await click('person', page)
    await wait(() =>
      expect(edits()).toEqual([{ action: 'assign', ids: ids(mixed.slice(1)), partyId: 'rei' }])
    )
  })
)

it.live('leaves nothing to name after a cleared selection until the group is reset', () =>
  scenario({ rows: [...mixed, face('other', { groupId: 'other' })] }, {}, async ({ edits }) => {
    const drafts = () => all('included').map((node) => node.textContent)
    await openQueue('groups')
    await click('select-loaded', page)
    await wait(() => expect(checkedBoxes()).toHaveLength(13))
    await click('clear', page)
    await wait(() => expect(drafts()).toEqual([included(0, 0), included(0, 0)]))
    expect(all('assign').map((node) => node.disabled)).toEqual([true, true])
    all('reset')[1].click()
    await wait(() => expect(all('assign').map((node) => node.disabled)).toEqual([true, false]))
    all('assign')[1].click()
    await click('person', page)
    await wait(() =>
      expect(edits()).toEqual([{ action: 'assign', ids: ['other'], partyId: 'rei' }])
    )
  })
)

it.live('keeps what was left out when a scan adds a face to the group', () =>
  scenario({ rows: mixed }, {}, async ({ edits, state }) => {
    await click('exclude', page)
    await wait(() => expect(get('included').textContent).toBe(included(11, 1)))
    state.rows = [...mixed, face('later')]
    state.revision = 10
    await click('scan', page)
    await click('latest', page)
    await wait(() => expect(all('tile')).toHaveLength(13))
    // Nobody has seen the new face yet, so it does not join the draft.
    expect(get('included').textContent).toBe(included(11, 1))
    expect(all('include')).toHaveLength(2)
    await click('assign', page)
    await click('person', page)
    await wait(() => expect(edits().at(-1).ids).toEqual(ids(mixed.slice(1))))
  })
)

it.live('keeps the exclusions of one group after a decision about another', () =>
  scenario({ rows: [...mixed, face('other', { groupId: 'other' })] }, {}, async ({ edits }) => {
    await click('exclude', page)
    await wait(() => expect(get('included').textContent).toBe(included(11, 1)))
    all('assign')[1].click()
    await click('person', page)
    await wait(() => expect(edits()[0].ids).toEqual(['other']))
    await wait(() => expect(get('notice')).toBeTruthy())
    expect(get('included').textContent).toBe(included(11, 1))
    await click('assign', page)
    await click('person', page)
    await wait(() => expect(edits()[1].ids).toEqual(ids(mixed.slice(1))))
    // Named faces leave the draft. A face that stays behind starts a new one.
    await wait(() => expect(get('included').textContent).toBe(included(12, 2)))
  })
)

it.live('keeps a selection of 48 faces across pages and clears it with the queue', () =>
  scenario(
    { rows: Array.from({ length: 1308 }, (_, i) => face(String(i), { groupId: `g${i}` })) },
    {},
    async ({ edits }) => {
      await openQueue('unassigned')
      await click('select-loaded', page)
      await wait(() =>
        expect(get('counts').textContent).toContain(
          'partyFaces.total · partyFaces.counts 1308 1308'
        )
      )
      document.querySelector('.party-page-footer button').click()
      await wait(() => expect(all('tile')).toHaveLength(96))
      expect(checkedBoxes()).toHaveLength(48)
      await click('ignore', page)
      await wait(() =>
        expect(edits()).toEqual([
          { action: 'ignore', ids: Array.from({ length: 48 }, (_, i) => String(i)) }
        ])
      )
      await openQueue('ignored')
      await wait(() => expect(get('restore')?.disabled).toBe(true))
      expect(checkedBoxes()).toHaveLength(0)
      expect(get('assign')).toBeUndefined()
      expect(get('exclude')).toBeUndefined()
      await wait(() => expect(get('select').disabled).toBe(false))
      get('select').click()
      await click('restore', page)
      await wait(() => expect(edits().at(-1)).toEqual({ action: 'restore', ids: ['0'] }))
    }
  )
)

it.live(
  'drops late answers of another queue and tells failure, retry, loading and empty apart',
  () =>
    scenario({}, {}, async ({ answer, faces }) => {
      let release
      const pending = new Promise((resolve) => {
        release = resolve
      })
      let failed = false
      faces.mockImplementation(async (input) => {
        if (input.queue === 'groups') {
          return pending
        }
        if (input.queue === 'suggestions') {
          if (!failed) {
            failed = true
            throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
          }
          return { ...answer(input), rows: [], total: 0, totalFiles: 0 }
        }
        return answer(input)
      })
      await openQueue('groups')
      expect(document.body.textContent).toContain('parties.loading')
      expect(get('tile')).toBeUndefined()
      await openQueue('suggestions')
      await wait(() => expect(document.querySelector('[role="alert"] button')).toBeTruthy())
      document.querySelector('[role="alert"] button').click()
      await wait(() => expect(document.body.textContent).toContain('partyFaces.queueEmpty'))
      release(answer({ action: 'list' }))
      await pending
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(get('tile')).toBeUndefined()
      expect(get('queue-suggestions').getAttribute('aria-pressed')).toBe('true')
    })
)

it.live('returns to the same face and selection after a look at its file', () =>
  scenario({}, { partyId: 'rei', name: 'Rei' }, async ({ faces }) => {
    for (const queue of ['confirmed', 'references', 'suggestions']) {
      await openQueue(queue)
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
    await wait(() => expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(2))
    closeDialog()
    await wait(() => expect(document.activeElement).toBe(source))
    expect(get('select').checked).toBe(true)
  })
)

it.live('leaves the reference picker even when its first read fails', () =>
  scenario({}, { partyId: 'rei', name: 'Rei' }, async ({ answer, faces }) => {
    faces.mockImplementation(async (input) => {
      if (input.unnamedOnly) {
        throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
      }
      return answer(input)
    })
    await click('choose-references', page)
    await wait(() => expect(document.querySelector('[role="alert"]')).toBeTruthy())
    expect(get('queue-history').getAttribute('aria-pressed')).toBe('false')
    await click('choose-references', page)
    await wait(() => expect(get('queue-history').getAttribute('aria-pressed')).toBe('true'))
    await wait(() => expect(get('tile')).toBeTruthy())
  })
)

it.live('names every control apart and keeps the focus on the selection buttons', () =>
  scenario(
    {
      rows: ['a', 'b', 'b'].map((itemId, index) =>
        face(String(index), {
          kind: 'video',
          itemId,
          file: `${itemId}.mp4`,
          seconds: 5,
          groupTotal: 3
        })
      )
    },
    {},
    async ({ edits }) => {
      await openQueue('groups')
      await click('select-loaded', page)
      const selected = (faces, files) =>
        expect(get('counts').textContent).toContain(
          `partyFaces.selected · partyFaces.counts ${faces} ${files}`
        )
      await wait(() => selected(3, 2))
      expect(get('counts').getAttribute('role')).toBe('status')
      for (const key of ['select', 'tile', 'exclude']) {
        const controls = all(key)
        expect(controls).toHaveLength(3)
        expect(controls.every((control) => control.tabIndex === 0)).toBe(true)
        expect(
          faceCounts(controls.map((row) => ({ itemId: row.getAttribute('aria-label') })))
        ).toEqual({ faces: 3, files: 3 })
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
      await openQueue('unassigned')
      await wait(() => selected(0, 0))
      expect(checkedBoxes()).toHaveLength(0)
      expect(edits()).toEqual([])
    }
  )
)

/** Opens a group that fills the largest possible page, then the rest of the list. */
const loadAll = async (count) => {
  const more = () => document.querySelector('.party-page-footer button')
  await openQueue('unassigned')
  await wait(() => expect(all('select')).toHaveLength(faceLimit))
  await wait(() => expect(more().getAttribute('aria-disabled')).toBe('false'))
  more().click()
  await wait(() => expect(all('select')).toHaveLength(count))
}

it.live('refuses more than 500 selected faces and says so until the selection changes', () =>
  scenario(
    {
      rows: Array.from({ length: 501 }, (_, i) =>
        face(String(i), { groupId: i === 500 ? 'last' : 'first', groupTotal: i === 500 ? 1 : 500 })
      )
    },
    {},
    async ({ edits }) => {
      await loadAll(501)
      expect(get('select-loaded').getAttribute('aria-disabled')).toBe('true')
      await click('select-all', page)
      await wait(() => expect(checkedBoxes()).toHaveLength(500))
      all('select').at(-1).click()
      await wait(() => expect(get('notice')?.textContent).toBe('partyFaces.batchLimit'))
      expect(all('select').at(-1).checked).toBe(false)
      expect(checkedBoxes()).toHaveLength(500)
      get('select').click()
      await wait(() => expect(get('notice')).toBeUndefined())
      all('select').at(-1).click()
      await wait(() => expect(all('select').at(-1).checked).toBe(true))
      expect(edits()).toEqual([])
      await click('ignore', page)
      await wait(() =>
        expect(edits()[0].ids).toEqual(Array.from({ length: 500 }, (_, i) => String(i + 1)))
      )
    }
  )
)

it.live('asks for a part of one group that is over the limit', () =>
  scenario(
    { rows: Array.from({ length: 501 }, (_, i) => face(String(i), { groupTotal: 501 })) },
    {},
    async ({ edits }) => {
      await loadAll(501)
      expect(get('select-all').disabled).toBe(true)
      expect(get('assign').disabled).toBe(true)
      all('select').at(-1).click()
      await click('assign', page)
      await click('person', page)
      await wait(() =>
        expect(edits()).toEqual([{ action: 'assign', ids: ['500'], partyId: 'rei' }])
      )
    }
  )
)

it.live(
  'shows the settings while recognition waits for someone, and never closes them itself',
  () =>
    scenario({}, {}, async ({ state }) => {
      const settings = get('settings')
      expect(settings.open).toBe(false)
      state.paused = true
      await click('scan', page)
      await wait(() => expect(settings.open).toBe(true))
      state.paused = false
      await click('resume', page)
      await wait(() => expect(get('pause')).toBeTruthy())
      expect(settings.open).toBe(true)
    })
)

it.live('shows the settings of an index that is still empty', () =>
  scenario({ completed: 0, rows: [] }, {}, async () => {
    expect(get('settings').open).toBe(true)
    expect(get('delete')).toBeUndefined()
  })
)

it.live('reads the state only while the window is on screen', () =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      return vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    }),
    (visibility) =>
      scenario({ pending: 1 }, {}, async ({ faces }) => {
        const reads = () => faces.mock.calls.filter(([{ action }]) => action === 'status').length
        const turn = (state) => {
          visibility.mockReturnValue(state)
          document.dispatchEvent(new Event('visibilitychange'))
        }
        const before = reads()
        await vi.advanceTimersByTimeAsync(2100)
        await wait(() => expect(reads()).toBeGreaterThan(before))
        // The read starts before its reply arms the next poll. Wait for both.
        await wait(() => expect(vi.getTimerCount()).toBeGreaterThan(0))
        const timers = vi.getTimerCount()
        turn('hidden')
        // React drops the next read a moment later. A minute that passes at once must not come first.
        await wait(() => expect(vi.getTimerCount()).toBeLessThan(timers))
        const hidden = reads()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(reads()).toBe(hidden)
        turn('visible')
        await wait(() => expect(reads()).toBe(hidden + 1))
      }),
    (visibility) =>
      Effect.sync(() => {
        visibility.mockRestore()
        vi.useRealTimers()
      })
  )
)

const review = { partyId: 'rei', name: 'Rei', suggestions: true }

const openSuggestion = async () => {
  await wait(() => expect(group('suggested').textContent).toContain('Rei'))
  get('tile', group('suggested')).click()
  await wait(() => expect(get('confirm-one')?.disabled).toBe(false))
}

it.live(
  'goes back from one marked suggestion without an answer, then confirms only that face',
  () => {
    const onShowConfirmed = vi.fn()
    return scenario({}, { ...review, onShowConfirmed }, async ({ edits }) => {
      expect(get('queue-suggestions').getAttribute('aria-pressed')).toBe('true')
      await openSuggestion()
      expect(get('image').dataset.mark).toBe('0.1,0.2,0.3,0.4')
      const dialog = get('confirm-one').closest('[role="dialog"]')
      expect(dialog.textContent).toContain('partyFaces.suggestion Rei')
      expect(dialog.textContent).toContain('s1.jpg')
      expect(dialog.textContent).toContain('publisher')
      get('back').click()
      await wait(() => expect(get('confirm-one')).toBeUndefined())
      expect(edits()).toEqual([])
      await openSuggestion()
      get('confirm-one').click()
      await wait(() => expect(get('confirm-one')).toBeUndefined())
      expect(edits()).toEqual([{ action: 'confirm', ids: ['s1'], partyId: 'rei' }])
      await wait(() => expect(document.activeElement === get('notice')).toBe(true))
      expect(onShowConfirmed).not.toHaveBeenCalled()
      get('show-confirmed').click()
      expect(onShowConfirmed).toHaveBeenCalledOnce()
      await wait(() => expect(get('queue-suggestions')).toBeUndefined())
    })
  }
)

it.live('keeps the photo open when an earlier answer says that the person is absent', () =>
  scenario({}, review, async ({ answer, faces }) => {
    faces.mockImplementation(async (input) => {
      if (input.action === 'confirm') {
        throw PartyFailure.make({ code: 'conflict' })
      }
      return answer(input)
    })
    await openSuggestion()
    get('confirm-one').click()
    const alert = () =>
      get('confirm-one').closest('[role="dialog"]').querySelector('[role="alert"]')
    await wait(() => expect(alert()?.textContent).toBe('partyFaces.error_conflict'))
    expect(get('show-confirmed')).toBeUndefined()
    get('back').click()
    await wait(() => expect(get('confirm-one')).toBeUndefined())
  })
)

it.live('asks nothing about a face that already has a name', () =>
  scenario({}, review, async () => {
    get('tile', group('named')).click()
    await wait(() => expect(get('image')).toBeTruthy())
    expect(get('image').dataset.mark).toBeUndefined()
    expect(get('confirm-one')).toBeUndefined()
  })
)

it.live('asks nothing about an ignored suggestion, because it has to be restored first', () =>
  scenario({ rows: rows.slice(0, 2) }, {}, async () => {
    await openQueue('ignored')
    await wait(() => expect(group('suggested')?.textContent).toContain('Rei'))
    get('tile', group('suggested')).click()
    await wait(() => expect(get('image')).toBeTruthy())
    expect(get('image').dataset.mark).toBeUndefined()
    expect(get('confirm-one')).toBeUndefined()
  })
)

/** Hold back the answer to each decision until the test lets it go. */
const holdDecisions = (faces, answer) => {
  const held = []
  faces.mockImplementation((input) =>
    input.action === 'confirm'
      ? new Promise((resolve, reject) => {
          held.push({ accept: () => resolve(answer(input)), refuse: reject })
        })
      : Promise.resolve(answer(input))
  )
  return held
}

it.live('keeps one photo open until its answer is saved, and the other selection after it', () =>
  scenario({}, review, async ({ answer, edits, faces }) => {
    const held = holdDecisions(faces, answer)
    await wait(() => expect(all('select', group('suggested'))[1]?.disabled).toBe(false))
    all('select', group('suggested'))[1].click()
    await openSuggestion()
    get('confirm-one').click()
    await wait(() => {
      const back = get('back')
      expect(back.disabled || back.getAttribute('aria-disabled') === 'true').toBe(true)
    })
    get('back').click()
    closeDialog()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(get('confirm-one')).toBeTruthy()
    held[0].refuse(PartyFailure.make({ code: 'conflict' }))
    const alert = () =>
      get('confirm-one')?.closest('[role="dialog"]').querySelector('[role="alert"]')
    await wait(() => expect(alert()?.textContent).toBe('partyFaces.error_conflict'))
    await click('confirm-one', page)
    await wait(() => expect(held).toHaveLength(2))
    held[1].accept()
    await wait(() => expect(get('confirm-one')).toBeUndefined())
    expect(edits().map(({ ids }) => ids)).toEqual([['s1'], ['s1']])
    await wait(() => expect(get('notice')?.textContent).toBe('partyFaces.done_confirm · 1'))
    expect(all('select', group('suggested')).map((box) => box.checked)).toEqual([false, true])
  })
)

it.live('opens no photo that the outcome of a running decision would close', () =>
  scenario({}, review, async ({ answer, faces }) => {
    const held = holdDecisions(faces, answer)
    await wait(() => expect(all('select', group('suggested'))[1]?.disabled).toBe(false))
    all('select', group('suggested'))[1].click()
    await click('confirm', section('suggested'))
    await wait(() => expect(held).toHaveLength(1))
    get('tile', group('suggested')).click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(get('confirm-one')).toBeUndefined()
    held[0].accept()
    await wait(() => expect(get('notice')?.textContent).toBe('partyFaces.done_confirm · 1'))
    await openSuggestion()
    expect(get('confirm-one').closest('[role="dialog"]').textContent).toContain('s1.jpg')
  })
)

it.live('takes no second answer once the face has another name', () =>
  scenario({}, review, async ({ answer, edits, faces, state }) => {
    faces.mockImplementation(async (input) => {
      if (input.action === 'confirm') {
        // Another window named the face while its photo was open here.
        state.rows = rows.slice(1)
        throw PartyFailure.make({ code: 'changed' })
      }
      return answer(input)
    })
    await openSuggestion()
    const dialog = get('confirm-one').closest('[role="dialog"]')
    get('confirm-one').click()
    await wait(() =>
      expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('partyFaces.error_changed')
    )
    await wait(() => expect(all('tile', group('suggested'))).toHaveLength(1))
    await wait(() => expect(get('back').disabled).toBe(false))
    expect(get('confirm-one').disabled).toBe(true)
    get('back').click()
    await wait(() => expect(get('confirm-one')).toBeUndefined())
    expect(edits()).toEqual([{ action: 'confirm', ids: ['s1'], partyId: 'rei' }])
    // The next suggestion starts without the refusal of the last one.
    await openSuggestion()
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })
)
