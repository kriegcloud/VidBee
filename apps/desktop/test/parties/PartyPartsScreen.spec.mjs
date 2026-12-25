// @vitest-environment happy-dom
// Every file count of a party and every unfinished account, on the real Parties screen with a real router.

import { it } from '@effect/vitest'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider
} from '@tanstack/react-router'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createElement, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { Parties } from '../../src/renderer/src/pages/Parties.js'
import { validatePartyLinkSearch } from '../../src/renderer/src/pages/parties/PartyShortcuts.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => {
  const listeners = []
  const queue = { state: undefined, start: vi.fn() }
  return {
    client: {},
    listeners,
    queue,
    setQueue: (state) => {
      queue.state = state
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener) => {
      listeners.push(listener)
      return () => {
        listeners.splice(listeners.indexOf(listener), 1)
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
vi.mock('../../src/renderer/src/components/download/DownloadDialog.js', () => ({
  DownloadDialog: () => null
}))
vi.mock('../../src/renderer/src/pages/parties/usePartyPaste.js', () => ({ usePartyPaste: vi.fn() }))
vi.mock('../../src/renderer/src/lib/batch-profile-mapping.js', () => ({
  profileMapBusy: (state) => state?.phase === 'mapping' || state?.phase === 'loading',
  profileMapQueue: {
    start: fixture.queue.start,
    snapshot: () => fixture.queue.state,
    subscribe: fixture.subscribe
  },
  useProfileMapQueue: () => useSyncExternalStore(fixture.subscribe, () => fixture.queue.state)
}))
vi.mock('../../src/renderer/src/lib/map-auto-download.js', () => ({
  useMapAutoDownload: () => false
}))
vi.mock('../../src/renderer/src/components/media/ZoomPanImage.js', () => ({
  ZoomPanImage: () => null
}))
vi.mock('../../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.js', () => ({
  TranscriptVideoJsPlayer: () => null
}))
vi.mock('../../src/renderer/src/store/downloads.js', () => ({ downloadRecordsAtom: null }))
vi.mock('../../src/renderer/src/store/transcripts.js', () => ({ transcriptMapAtom: null }))

const p = en.parties
const review = en.partyAccounts
const find = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
const named = (label) => find(`[aria-label="${label}"]`)
const button = (text) => all('button').find((node) => node.textContent.trim() === text)
const text = (selector) => find(selector)?.textContent.replaceAll(/[\u2068\u2069]/g, '')
const wait = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 5000 })
const page = (rows, total = rows.length) => ({
  rows,
  total,
  next: null,
  partial: false,
  revision: fixture.revision
})
const files = (count, name) =>
  Array.from({ length: count }, (_, index) => ({
    id: `${name}${index}`,
    kind: 'image',
    version: 1,
    verified: true,
    path: `/fixture/${name}${index}.jpg`,
    copies: 1,
    sources: [],
    sourceCount: 0,
    reference: false
  }))
const match = (id) => ({
  id,
  version: 1,
  state: 'uncertain',
  reason: 'account',
  path: `/fixture/${id}.jpg`,
  site: 'instagram',
  account: 'northline.fixture',
  listing: 'posts',
  post: id
})
const mapGap = {
  accountId: 'account-a',
  site: 'instagram',
  account: 'northline.fixture',
  cause: 'map',
  listings: ['posts', 'reels'],
  count: 2
}
const filesGap = {
  accountId: 'account-b',
  site: 'x',
  account: 'northline_two',
  cause: 'files',
  listings: [],
  count: 3
}

const screen = (id, counts, path, check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          document.body.replaceChildren()
          fixture.queue.state = undefined
          fixture.queue.start.mockReset()
        })
      )
      fixture.revision = 1
      const party = {
        id,
        name: 'Northline',
        kind: 'person',
        accounts: 2,
        items: 0,
        waiting: 0,
        unavailable: 0,
        withheld: 0,
        excluded: 0,
        uncertain: counts.waiting ?? 0,
        cover: null,
        gaps: [],
        ...counts
      }
      const client = {
        'Parties.Status': vi.fn(async () => ({
          revision: fixture.revision,
          pending: 0,
          scanning: false,
          partial: true,
          unattributed: 0
        })),
        'Parties.Refresh': vi.fn(async () => ({ revision: fixture.revision, pending: 0 })),
        'Parties.Get': vi.fn(async () => party),
        'Parties.Find': vi.fn(async () => page([party])),
        'Parties.Profiles': vi.fn(async () =>
          page([
            {
              accountId: 'account-a',
              owner: party,
              site: 'instagram',
              account: 'northline.fixture',
              url: 'https://www.instagram.com/northline.fixture/'
            },
            {
              accountId: 'account-b',
              owner: party,
              site: 'x',
              account: 'northline_two',
              url: 'https://x.com/northline_two'
            }
          ])
        ),
        'Parties.Library': vi.fn(async () => page(files(party.items, 'saved'))),
        'Parties.Appearances': vi.fn(async () => page([])),
        'Parties.Mapped': vi.fn(async () => page([])),
        'Parties.Unavailable': vi.fn(async () => page(files(party.unavailable, 'gone'))),
        'Parties.Sources': vi.fn(async ({ waiting }) =>
          waiting ? page([match('one'), match('two')], 19) : page([match('three')], 22)
        ),
        'Parties.Health': vi.fn(async () => new Promise(() => undefined))
      }
      fixture.client = client
      const rootRoute = createRootRoute({ component: Outlet })
      const route = (routePath, component) =>
        createRoute({
          getParentRoute: () => rootRoute,
          path: routePath,
          validateSearch: validatePartyLinkSearch,
          component
        })
      const router = createRouter({
        routeTree: rootRoute.addChildren([
          route('/parties', Parties),
          route('/parties/$partyId', Parties)
        ]),
        history: createMemoryHistory({ initialEntries: [path] })
      })
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        root.render(
          createElement(I18nextProvider, { i18n }, createElement(RouterProvider, { router }))
        )
        await check({ client, party, router })
      })
    })
  )

const mixed = { items: 0, waiting: 16, unavailable: 3 }

it.live('names every group of files in the directory, apart from the link that opens the row', () =>
  screen('row', mixed, '/parties', async ({ client }) => {
    await wait(() => expect(find('.party-directory .party-parts')).toBeTruthy())
    expect(text('.party-directory .party-parts')).toBe(
      '0 in library·16 waiting for you·3 not on disk'
    )
    expect(all('.party-parts [aria-hidden="true"]')).toHaveLength(2)
    expect(all('.party-parts a').map((node) => node.getAttribute('aria-label'))).toEqual([
      '0 files in the library, show them',
      '16 files waiting for you, open review',
      '3 files not on disk, show them'
    ])
    // A link inside a link has no defined behavior for a keyboard or a screen reader.
    expect(find('a a')).toBeNull()
    // The directory names no account and no cause.
    expect(find('.party-gaps')).toBeNull()
    expect(client['Parties.Get']).not.toHaveBeenCalled()
  })
)

it.live('leaves out empty groups, except the library', () =>
  screen('few', { items: 1 }, '/parties', async () => {
    await wait(() => expect(text('.party-directory .party-parts')).toBe('1 in library'))
    expect(named('1 file in the library, show it')).toBeTruthy()
  })
)

for (const [files_, label, opened] of [
  ['waiting', '16 files waiting for you, open review', review.review],
  ['unavailable', '3 files not on disk, show them', p.unavailableFiles]
]) {
  it.live(`opens the ${files_} files from the directory once`, () =>
    screen(`open-${files_}`, mixed, '/parties', async ({ client, router }) => {
      await wait(() => expect(named(label)).toBeTruthy())
      named(label).click()
      await wait(() => expect(find('[role="dialog"]')?.textContent).toContain(opened))
      expect(router.state.location.pathname).toBe(`/parties/open-${files_}`)
      if (files_ === 'waiting') {
        await wait(() =>
          expect(client['Parties.Sources']).toHaveBeenCalledWith(
            expect.objectContaining({ partyId: 'open-waiting', state: 'uncertain', waiting: true })
          )
        )
      } else {
        expect(all('.party-settings-list li')).toHaveLength(3)
      }
      // Coming back to this page must not open the files again.
      await wait(() => expect(router.state.location.state.partyFiles).toBeUndefined())
      expect(router.history.length).toBe(2)
    })
  )
}

it.live('opens each group from the header and shows the whole library without old filters', () =>
  screen(
    'header',
    { items: 2, waiting: 16, unavailable: 3 },
    '/parties/header',
    async ({ client }) => {
      await wait(() => expect(all('.party-tile')).toHaveLength(2))
      expect(text('.party-heading .party-parts')).toBe(
        '2 in library·16 waiting for you·3 not on disk'
      )
      const confirmed = find('.party-library-checks input')
      confirmed.click()
      await wait(() =>
        expect(client['Parties.Library']).toHaveBeenLastCalledWith(
          expect.objectContaining({ confirmed: true })
        )
      )
      button(p.mapped).click()
      await wait(() => expect(find('.party-tile')).toBeNull())
      named('2 files in the library, show them').click()
      await wait(() => expect(all('.party-tile')).toHaveLength(2))
      expect(client['Parties.Library']).toHaveBeenLastCalledWith({ partyId: 'header', limit: 48 })
      await wait(() => expect(document.activeElement).toBe(find('.party-gallery-heading h2')))
      expect(find('.party-library-checks input').checked).toBe(false)

      named('3 files not on disk, show them').click()
      await wait(() => expect(all('.party-settings-list li')).toHaveLength(3))
      named(p.close).click()
      await wait(() => expect(find('[role="dialog"]')).toBeNull())

      named('16 files waiting for you, open review').click()
      await wait(() => expect(text('[role="dialog"]')).toContain('16 files, 19 possible matches'))
      expect(find('[role="dialog"]').textContent).toContain('one.jpg')
      // The other matches belong to files that are in the library already.
      const others = all('[role="dialog"] .party-check').find((node) =>
        node.textContent.includes('Also show 3 matches')
      )
      others.querySelector('input').click()
      await wait(() => expect(find('[role="dialog"]').textContent).toContain('three.jpg'))
      expect(text('[role="dialog"]')).toContain('16 files, 19 possible matches')
      expect(others.isConnected && others.textContent).toContain('Also show 3 matches')
    }
  )
)

for (const [name, counts, parts, empty] of [
  ['only waiting', { waiting: 16 }, '16 waiting for you', p.libraryEmpty],
  ['only missing', { unavailable: 3 }, '3 not on disk', p.libraryEmpty],
  ['only withheld', { withheld: 2 }, '2 being checked', p.libraryEmpty],
  ['no', {}, undefined, p.noMedia]
]) {
  it.live(`explains an empty library with ${name} files`, () =>
    screen(`empty-${name}`, counts, `/parties/empty-${encodeURIComponent(name)}`, async () => {
      await wait(() => expect(find('.party-empty')).toBeTruthy())
      expect(text('.party-empty')).toContain(empty)
      expect(text('.party-empty').includes(p.noMedia)).toBe(parts === undefined)
      expect(text('.party-empty .party-parts')).toBe(parts)
      expect(text('.party-heading .party-parts')).toBe(
        ['0 in library', ...(parts ? [parts] : [])].join('·')
      )
      if (counts.withheld) {
        // Nothing can be opened until these files are verified.
        expect(find('.party-empty .party-parts :is(a, button)')).toBeNull()
      }
      if (counts.waiting) {
        find('.party-empty .party-parts button').click()
        await wait(() => expect(text('[role="dialog"]')).toContain('16 files'))
      }
    })
  )
}

it.live('names the unfinished account, checks only it, and is silent once it is complete', () =>
  screen('one', { items: 1, gaps: [mapGap] }, '/parties/one', async ({ client, party }) => {
    const sentence =
      'The post check of @northline.fixture on Instagram is not finished (Posts, Reels).'
    await wait(() => expect(text('.party-gap > span')).toBe(sentence))
    expect(all('.party-gap')).toHaveLength(1)
    expect(button('1 more')).toBeUndefined()
    const again = button(p.gapCheckAgain)
    expect(document.getElementById(again.getAttribute('aria-describedby'))).toBe(
      find('.party-gap > span')
    )
    again.click()
    expect(fixture.queue.start).toHaveBeenCalledExactlyOnceWith('party:one', expect.any(Function))
    const load = fixture.queue.start.mock.calls[0][1]
    expect((await load(new AbortController().signal)).map((account) => account.url)).toEqual([
      'https://www.instagram.com/northline.fixture/'
    ])

    const running = { scope: 'party:one', phase: 'mapping', processed: 0, total: 1, errors: [] }
    fixture.setQueue(running)
    await wait(() => expect(text('.party-gaps [role="status"]')).toBeTruthy())
    expect(button(p.gapCheckAgain).disabled).toBe(true)
    expect(client['Parties.Refresh']).not.toHaveBeenCalled()

    // The end of the check reads the maps again. The scan then decides.
    client['Parties.Refresh'].mockImplementation(async () => {
      party.gaps = []
      fixture.revision = 2
      return { revision: 2, pending: 0 }
    })
    fixture.setQueue({ ...running, phase: 'finished', processed: 1 })
    await wait(() => expect(client['Parties.Refresh']).toHaveBeenCalledOnce())
    button(p.refresh).click()
    await wait(() => expect(find('.party-gaps')).toBeNull())
    expect(document.body.textContent).not.toContain('is not finished')
  })
)

it.live('names the first of several accounts and opens the list of the others', () =>
  screen(
    'several',
    { items: 1, gaps: [mapGap, filesGap] },
    '/parties/several',
    async ({ client }) => {
      await wait(() => expect(button('1 more')).toBeTruthy())
      const more = button('1 more')
      const list = document.getElementById(more.getAttribute('aria-controls'))
      expect(more.getAttribute('aria-expanded')).toBe('false')
      expect(list.hidden).toBe(true)
      more.click()
      await wait(() => expect(more.getAttribute('aria-expanded')).toBe('true'))
      expect(list.hidden).toBe(false)
      expect(text('.party-gaps li > span')).toBe(
        '3 downloads of @northline_two on X are missing files.'
      )
      list.querySelector('button').click()
      await wait(() =>
        expect(client['Parties.Health']).toHaveBeenCalledWith(
          expect.objectContaining({ partyId: 'several', accountId: 'account-b' })
        )
      )
      expect(text('[role="dialog"]')).toContain('X · northline_two')
    }
  )
)
