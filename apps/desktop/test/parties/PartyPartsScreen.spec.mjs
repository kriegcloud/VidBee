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
import {
  changeStartNotices,
  clearStartFailures,
  reportStartFailure
} from '../../src/renderer/src/store/download-notices.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => {
  const listeners = []
  const queue = { state: null, check: vi.fn() }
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
  bindPartyDocument: () => () => undefined,
  partyClient: async () => fixture.client
}))
vi.mock('../../src/renderer/src/components/download/DownloadDialog.js', () => ({
  DownloadDialog: () => null
}))
vi.mock('../../src/renderer/src/pages/parties/usePartyPaste.js', () => ({ usePartyPaste: vi.fn() }))
vi.mock('../../src/renderer/src/lib/map-queue-client.js', () => ({
  mapPartyAccount: fixture.queue.check,
  profileMapBusy: (state) => state?.phase === 'mapping' || state?.phase === 'loading',
  profileMapQueue: {},
  profileMapScope: (state) => `party:${state.partyId}`,
  useHasProfileCheck: () => false,
  useMapAutoDownload: () => false,
  useProfileMapQueue: () => useSyncExternalStore(fixture.subscribe, () => fixture.queue.state)
}))
vi.mock('../../src/renderer/src/components/media/ZoomPanImage.js', () => ({
  ZoomPanImage: () => null
}))
vi.mock('../../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.js', () => ({
  TranscriptVideoJsPlayer: () => null
}))
vi.mock('../../src/renderer/src/store/downloads.js', async () => ({
  downloadRecordsAtom: null,
  downloadsArrayAtom: (await import('jotai')).atom([])
}))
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
const ask = (key, change) => ({
  key,
  version: `${key}-v1`,
  cause: 'account',
  site: 'instagram',
  account: 'northline.fixture',
  owner: 'northline.fixture',
  listing: 'posts',
  evidence: 'subscription',
  files: 1,
  matches: 1,
  samples: [],
  ...change
})
// The files of a party with 16 waiting files, as one question, and the rows behind each question.
const asked = (count) =>
  count === 0
    ? []
    : [
        ask('subscription', {
          files: count,
          matches: count,
          samples: files(4, 'sample').map(({ id, kind, path }) => ({ id, kind, path }))
        })
      ]
const inFile = (id, itemId, change) => ({ ...match(id), itemId, kind: 'image', ...change })
const rowsOf = {
  subscription: () =>
    Array.from({ length: 16 }, (_, index) => inFile(`match${index}`, `item${index}`)),
  post: () => [
    inFile('left', 'double', { path: '/fixture/double.jpg', post: '101' }),
    inFile('right', 'double', { path: '/fixture/double.jpg', post: '102' })
  ],
  handle: () => [inFile('reused', 'renamed', { path: '/fixture/renamed.jpg' })]
}
const dialogBox = (label) =>
  all('[role="dialog"] label').find((node) => node.textContent.trim() === label)?.control
const showMatches = async (view = 'uncertain') => {
  await wait(() => expect(find('[role="dialog"] select')).toBeTruthy())
  const select = find('[role="dialog"] select')
  select.value = view
  select.dispatchEvent(new Event('change', { bubbles: true }))
}
const openReview = async () => {
  await wait(() => expect(all('.party-heading .party-parts button').length).toBeGreaterThan(1))
  all('.party-heading .party-parts button')
    .find((node) => node.textContent.includes('waiting for you'))
    .click()
}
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
          fixture.queue.state = null
          fixture.queue.check.mockReset()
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
        'Parties.UpdateParty': vi.fn(async () => null),
        'Parties.Get': vi.fn(async () => party),
        'Parties.Find': vi.fn(async () => page([party])),
        'Parties.Websites': async () => page([]),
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
        'Parties.Sources': vi.fn(async ({ waiting, questions, question }) =>
          questions
            ? { ...page([], party.waiting), questions: asked(party.waiting) }
            : question
              ? page(rowsOf[question]?.() ?? [])
              : waiting
                ? page([match('one'), match('two')], 19)
                : page([match('three')], 22)
        ),
        'Parties.ResolveSources': vi.fn(),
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

const typeInto = (input, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

for (const way of ['back', 'breadcrumb']) {
  it.live(`returns to a handle search by ${way}, focusing the party on the right site`, () =>
    screen(
      `iris-${way}`,
      { name: 'Iris Wynn', items: 3 },
      '/parties',
      async ({ party, client, router }) => {
        const hit = (site) => [{ site, account: 'silverpine' }]
        client['Parties.Find'].mockImplementation(async ({ search }) =>
          search === '@silverpine'
            ? page([
                { ...party, name: 'Alder Field', id: 'alder', matchedAccounts: hit('tiktok') },
                { ...party, matchedAccounts: hit('instagram') },
                {
                  ...party,
                  id: 'river',
                  name: 'River Studio',
                  matchedAccounts: [{ ...hit('instagram')[0], standing: 'historical' }]
                }
              ])
            : page([party])
        )
        const field = () => find('.party-directory-toolbar input')
        await wait(() => expect(field()).toBeTruthy())
        typeInto(field(), '@silverpine')
        await wait(() =>
          expect(all('.party-entry-match').map((node) => node.textContent)).toEqual([
            'TikTok @silverpine',
            'Instagram @silverpine',
            `Instagram @silverpine · ${en.partyAccounts.former}`
          ])
        )
        all('.party-entry')[1].click()
        await wait(() => expect(all('.party-masonry .party-tile')).toHaveLength(3))
        expect(router.state.location.pathname).toBe(`/parties/${party.id}`)
        expect(JSON.stringify(router.state.location)).not.toContain('silverpine')
        if (way === 'back') {
          router.history.back()
        } else {
          find('.party-breadcrumb a').click()
        }
        await wait(() => expect(field()?.value).toBe('@silverpine'))
        await wait(() => expect(document.activeElement).toBe(all('.party-entry')[1]))
        expect(all('.party-entry')).toHaveLength(3)
        expect(text('.party-directory')).toContain(en.partyAccounts.former)
        expect(text('.party-directory')).toContain('Iris Wynn')
      }
    )
  )
}

const field = () => find('.party-directory-toolbar input')
const rowOf = (id) => find(`.party-directory [data-party="${id}"] .party-entry`)
/** Long enough for a late focus: the page itself waits up to two frames before it moves one. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 80))
const signal = (name, target = document.body) =>
  target.dispatchEvent(
    name === 'wheel'
      ? new WheelEvent(name, { bubbles: true, deltaY: 120 })
      : name === 'keydown'
        ? new KeyboardEvent(name, { bubbles: true, key: 'PageDown' })
        : new PointerEvent(name, { bubbles: true })
  )

/**
 * Sixty parties on two pages, where row 58 was opened from the scrolled second page. Each row is
 * 100 pixels high, so the scroll position shows where a return went.
 */
const fromRow58 = (id, check) =>
  screen(id, { items: 2 }, '/parties', async ({ client, party, router }) => {
    const parties = Array.from({ length: 60 }, (_, index) => ({
      ...party,
      id: `${id}-${index + 1}`,
      name: `Party ${index + 1}`
    }))
    const read = async ({ search, cursor }) => {
      const found = parties.filter(({ name }) => name.includes(search))
      return cursor
        ? page(found.slice(48), found.length)
        : { ...page(found.slice(0, 48), found.length), next: found.length > 48 ? 'rest' : null }
    }
    client['Parties.Get'].mockImplementation(async ({ partyId }) =>
      parties.find((row) => row.id === partyId)
    )
    const findParties = client['Parties.Find'].mockImplementation(read)
    const pane = () => find('.party-page').parentElement
    const original = Element.prototype.getBoundingClientRect
    const boxes = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function () {
        const index = this.matches('.party-directory > li')
          ? [...this.parentElement.children].indexOf(this)
          : -1
        return index < 0
          ? original.call(this)
          : new DOMRect(0, index * 100 - pane().scrollTop, 800, 100)
      })
    try {
      await wait(() => expect(rowOf(`${id}-1`)?.closest('[inert]')).toBeNull())
      // The directory keeps its loaded pages, so an earlier test may have read both already.
      button(p.loadMore)?.click()
      await wait(() => expect(all('.party-entry')).toHaveLength(60))
      const entry = router.state.location.state.__TSR_key
      const target = `${id}-58`
      pane().scrollTop = 5600
      rowOf(target).click()
      await wait(() => expect(text('.party-heading')).toContain('Party 58'))
      pane().scrollTop = 0
      await check({ client, entry, findParties, pane, read, router, target })
    } finally {
      boxes.mockRestore()
    }
  })

for (const way of ['back', 'breadcrumb']) {
  it.live(`reads on to row 58 of the directory by ${way} and focuses it in place`, () =>
    fromRow58(`long-${way}`, async ({ entry, findParties, pane, read, router, target }) => {
      // A scan refuses the second page once, so the first page comes back alone.
      let refused = false
      findParties.mockClear()
      findParties.mockImplementation(async (query) => {
        if (query.cursor && !refused) {
          refused = true
          throw Object.assign(new Error('fixture'), { code: 'staleCursor' })
        }
        return read(query)
      })
      if (way === 'back') {
        router.history.back()
      } else {
        find('.party-breadcrumb a').click()
      }
      const further = () => findParties.mock.calls.filter(([{ cursor }]) => cursor)
      await wait(() => expect(further()).toHaveLength(2))
      await wait(() => expect(document.activeElement).toBe(rowOf(target)))
      expect(document.activeElement.closest('li').dataset.party).toBe(target)
      expect(all('.party-entry')).toHaveLength(60)
      expect(all('.party-entry').indexOf(document.activeElement)).toBe(57)
      expect(pane().scrollTop).toBe(5600)
      const { pathname, state } = router.state.location
      expect(pathname).toBe('/parties')
      // Back is the same history entry. The breadcrumb makes a new one that names it.
      expect(way === 'back' ? state.__TSR_key : state.partyDirectory).toBe(entry)
      expect(JSON.stringify(router.state.location)).not.toContain('Party 58')
    })
  )
}

/** Goes back while the directory is still being read. The answer comes with `finish`. */
const holdDirectory = async ({ findParties, read, router }) => {
  const held = Promise.withResolvers()
  findParties.mockClear()
  findParties.mockImplementation(async (query) => {
    await held.promise
    return read(query)
  })
  router.history.back()
  await wait(() => expect(findParties).toHaveBeenCalled())
  return async () => {
    held.resolve()
    await wait(() => expect(find('.party-directory').inert).toBe(false))
    await settle()
  }
}

for (const [name, act, focused] of [
  ['someone moves to the search field', () => field().focus(), field],
  ['someone points somewhere', () => signal('pointerdown'), () => document.body],
  ['someone scrolls', () => signal('wheel'), () => document.body],
  ['someone scrolls with a key', () => signal('keydown'), () => document.body]
]) {
  it.live(`leaves focus and scroll alone when ${name} before the directory is back`, () =>
    fromRow58(`yield-${name.replaceAll(' ', '-')}`, async (context) => {
      const { pane, target } = context
      const finish = await holdDirectory(context)
      act()
      pane().scrollTop = 700
      await finish()
      expect(rowOf(target)).toBeTruthy()
      expect(document.activeElement).toBe(focused())
      expect(pane().scrollTop).toBe(700)
    })
  )
}

it.live('leaves a new search alone when the directory comes back', () =>
  fromRow58('yield-typing', async (context) => {
    const { pane, target } = context
    const finish = await holdDirectory(context)
    field().focus()
    // The row to return to is part of this search as well.
    typeInto(field(), 'Party 5')
    await finish()
    await wait(() => expect(all('.party-entry')).toHaveLength(11))
    await settle()
    expect(rowOf(target)).toBeTruthy()
    expect(document.activeElement).toBe(field())
    expect(field().value).toBe('Party 5')
    expect(pane().scrollTop).toBe(0)
  })
)

it.live('keeps the focus in a dialog that opened before the directory is back', () =>
  fromRow58('yield-dialog', async (context) => {
    const { pane, target } = context
    const finish = await holdDirectory(context)
    const create = button(p.create)
    create.focus()
    create.click()
    await wait(() => expect(find('[role="dialog"]')?.contains(document.activeElement)).toBe(true))
    await finish()
    expect(rowOf(target)).toBeTruthy()
    expect(find('[role="dialog"]').contains(document.activeElement)).toBe(true)
    expect(pane().scrollTop).toBe(0)
    named(p.close).click()
    await wait(() => expect(find('[role="dialog"]')).toBeNull())
    await wait(() => expect(document.activeElement).toBe(create))
  })
)

const directoryError = () => find('.party-page > .party-notice[role="alert"]')
/** Goes back to a directory that cannot be read. */
const failDirectory = async ({ findParties, router }, before = () => undefined) => {
  const failed = Promise.withResolvers()
  findParties.mockClear()
  findParties.mockImplementation(() => failed.promise)
  router.history.back()
  await wait(() => expect(findParties).toHaveBeenCalled())
  before()
  failed.reject({ code: 'unavailable' })
  await wait(() => expect(directoryError()).toBeTruthy())
}

it.live('searches after a failed return without going to the old row', () =>
  fromRow58('error-search', async (context) => {
    const { findParties, read, target } = context
    await failDirectory(context)
    findParties.mockImplementation(read)
    field().focus()
    typeInto(field(), 'Party 5')
    await wait(() => expect(all('.party-entry')).toHaveLength(11))
    await settle()
    expect(rowOf(target)).toBeTruthy()
    expect(document.activeElement).toBe(field())
  })
)

for (const wentOn of [false, true]) {
  it.live(
    wentOn
      ? 'does not go back to the row after a retry when someone had scrolled on before the failure'
      : 'goes back to the row after a retry',
    () =>
      fromRow58(`retry-${wentOn}`, async (context) => {
        const { findParties, pane, read, target } = context
        await failDirectory(context, () => {
          if (wentOn) {
            signal('wheel')
          }
        })
        findParties.mockImplementation(read)
        // Reaching the button takes a key or the pointer.
        signal('keydown')
        const retry = button(p.retry)
        retry.focus()
        retry.click()
        await wait(() => expect(find('.party-directory').inert).toBe(false))
        await settle()
        expect(document.activeElement === rowOf(target)).toBe(!wentOn)
        expect(pane().scrollTop).toBe(wentOn ? 0 : 5600)
      })
  )
}

it.live('keeps the focus in a shared download that opens over a remembered directory', () =>
  fromRow58('shared', async ({ client, entry, findParties, pane, read, router, target }) => {
    const batch = {
      id: 'shared-batch',
      createdAt: 1000,
      phase: 'paused',
      scope: {
        partyIds: [target, 'shared-1'],
        accountIds: [],
        listings: [],
        policy: 'new',
        media: 'all'
      },
      total: 2,
      active: 0,
      pending: 2,
      completed: 0,
      failed: 0,
      skipped: 0
    }
    client['Parties.DownloadBatches'] = vi.fn(async () => [batch])
    client['Parties.Health'].mockImplementation(async () => ({ sources: [] }))
    expect(router.state.location.state.partyDirectory).toBe(entry)
    find('[data-testid="downloads-open"]').click()
    await wait(() => expect(button(en.partyDownloads.viewShared)).toBeTruthy())
    const held = Promise.withResolvers()
    findParties.mockClear()
    findParties.mockImplementation(async (query) => {
      await held.promise
      return read(query)
    })
    button(en.partyDownloads.viewShared).click()
    await wait(() => expect(router.state.location.pathname).toBe('/parties'))
    await wait(() => expect(find('[data-testid="downloads-resume"]')).toBeTruthy())
    await wait(() => expect(findParties).toHaveBeenCalled())
    expect(router.state.location.state.partyDirectory).toBeUndefined()
    held.resolve()
    await wait(() => expect(find('.party-directory').inert).toBe(false))
    await settle()
    expect(rowOf(target)).toBeTruthy()
    expect(find('[role="dialog"]').contains(document.activeElement)).toBe(true)
    expect(pane().scrollTop).toBe(0)
    named(p.close).click()
    await wait(() => expect(find('[role="dialog"]')).toBeNull())
    await wait(() => expect(document.activeElement).toBe(find('[data-testid="downloads-open"]')))
  })
)

for (const way of ['back', 'breadcrumb']) {
  it.live(`shows an edited search again on a later visit after a return by ${way}`, () =>
    fromRow58(`edited-${way}`, async ({ router, target }) => {
      const goBack = () =>
        way === 'back' ? router.history.back() : find('.party-breadcrumb a').click()
      goBack()
      await wait(() => expect(document.activeElement).toBe(rowOf(target)))
      typeInto(field(), 'Party 58')
      await wait(() => expect(all('.party-entry')).toHaveLength(1))
      rowOf(target).click()
      await wait(() => expect(text('.party-heading')).toContain('Party 58'))
      goBack()
      await wait(() => expect(field()?.value).toBe('Party 58'))
      await wait(() => expect(document.activeElement).toBe(rowOf(target)))
      field().focus()
      typeInto(field(), 'Party 5')
      await wait(() => expect(all('.party-entry')).toHaveLength(11))
      // Another part of the app opens a party without a word about the directory.
      await router.navigate({ to: '/parties/$partyId', params: { partyId: target } })
      await wait(() => expect(text('.party-heading')).toContain('Party 58'))
      router.history.back()
      await wait(() => expect(field()?.value).toBe('Party 5'))
      await wait(() => expect(all('.party-entry')).toHaveLength(11))
      await settle()
      // Nobody opened a row from this search, so no row takes the focus.
      expect(document.activeElement).toBe(document.body)
      expect(JSON.stringify(router.state.location)).not.toContain('Party 5')
    })
  )
}

const directoryPage = (matches, cursor, limit) => {
  const start = Number(cursor ?? '0')
  const next = start + limit
  return {
    ...page(matches.slice(start, next), matches.length),
    next: next < matches.length ? String(next) : null
  }
}

for (const [change, expectedIndex] of [
  ['insert', 48],
  ['rename', 48],
  ['rename-and-removal', 48],
  ['earlier-removal', 46],
  ['remove', -1],
  ['replacement', -1]
]) {
  const query = `Edge ${change}`
  it.live(`restores a directory page boundary after a concurrent ${change}`, () =>
    screen(`edge-${change}`, { name: `${query} 147` }, '/parties', async ({ client, party }) => {
      const matches = Array.from({ length: 141 }, (_, index) =>
        index === 47
          ? party
          : { ...party, id: `neighbor-${index}`, name: `${query} ${100 + index}` }
      )
      const requests = client['Parties.Find'].mockImplementation(
        async ({ search, cursor, limit }) =>
          directoryPage(search === query ? matches : [], cursor, limit)
      )
      await wait(() => expect(field()).toBeTruthy())
      typeInto(field(), query)
      await wait(() => expect(rowOf(party.id)?.closest('[inert]')).toBeNull())
      expect(all('.party-entry')).toHaveLength(48)
      rowOf(party.id).click()
      await wait(() => expect(text('.party-heading')).toContain(party.name))
      if (change === 'rename-and-removal') {
        // This row leaves as the next one moves up, so the total falls while the party moves down.
        matches.pop()
      }
      if (change === 'rename' || change === 'rename-and-removal') {
        matches.unshift({ ...matches.pop(), name: `${query} 099` })
      }
      if (change === 'earlier-removal') {
        matches.shift()
      }
      if (change === 'remove' || change === 'replacement') {
        matches.splice(47, 1)
      }
      if (change === 'insert' || change === 'replacement') {
        matches.unshift({ ...party, id: 'new-first', name: `${query} 099` })
      }
      requests.mockClear()
      find('.party-breadcrumb a').click()
      await wait(() => expect(field()?.value).toBe(query))
      await wait(() =>
        expect(document.activeElement).toBe(expectedIndex < 0 ? field() : rowOf(party.id))
      )
      expect(all('.party-entry').indexOf(rowOf(party.id))).toBe(expectedIndex)
      // A party on the first page needs no second read, and a missing one gets no third.
      expect(requests.mock.calls.map(([request]) => request.cursor)).toEqual(
        change === 'earlier-removal' ? [undefined] : [undefined, '48']
      )
    })
  )
}

for (const [previous, interrupt] of [
  [0, false],
  [97, false],
  [97, true]
]) {
  const outcome = interrupt ? 'keeps a newer search' : 'finds the new row'
  it.live(
    `creates a group without an account and ${outcome} after ${previous} earlier matches`,
    () =>
      screen(
        `cedar-${previous}-${interrupt}`,
        { name: interrupt ? 'Cedar Hills' : 'Cedar Trail', accounts: 0, kind: 'collective' },
        '/parties',
        async ({ client, party }) => {
          const matches = Array.from({ length: previous }, (_, index) => ({
            ...party,
            id: `archive-${index}`,
            name: `Archive ${index} ${party.name}`
          }))
          matches.push(party)
          const held = Promise.withResolvers()
          const requests = client['Parties.Find'].mockImplementation(
            async ({ search, cursor, limit }) => {
              if (interrupt && cursor === '48') {
                await held.promise
              }
              return directoryPage(search === party.name ? matches : [], cursor, limit)
            }
          )
          client['Parties.Profiles'].mockImplementation(async () => page([]))
          client['Parties.Create'] = vi.fn(async () => party)
          await wait(() => expect(field()).toBeTruthy())
          typeInto(field(), '@silverpine')
          await wait(() => expect(text('.party-page')).toContain(p.noMatches))
          button(p.create).click()
          await wait(() => expect(find('[role="dialog"] input')).toBeTruthy())
          typeInto(find('[role="dialog"] input'), party.name)
          const kind = find('[role="dialog"] select')
          kind.value = party.kind
          kind.dispatchEvent(new Event('change', { bubbles: true }))
          await wait(() => expect(find('[type="submit"]').disabled).toBe(false))
          find('[type="submit"]').click()
          await wait(() => expect(text('.party-heading')).toContain(party.name))
          expect(client['Parties.Create']).toHaveBeenCalledTimes(1)
          expect(client['Parties.Create']).toHaveBeenCalledWith({
            name: party.name,
            kind: party.kind,
            requestId: expect.any(String)
          })
          expect(find('[role="dialog"]')).toBeNull()
          find('.party-breadcrumb a').click()
          await wait(() => expect(field()?.value).toBe(party.name))
          if (interrupt) {
            await wait(() =>
              expect(requests).toHaveBeenCalledWith(expect.objectContaining({ cursor: '48' }))
            )
            field().focus()
            typeInto(field(), '@elsewhere')
            held.resolve()
            await wait(() => expect(text('.party-page')).toContain(p.noMatches))
            expect(document.activeElement).toBe(field())
            expect(field().value).toBe('@elsewhere')
            expect(requests).not.toHaveBeenCalledWith(expect.objectContaining({ cursor: '96' }))
            return
          }
          await wait(() => expect(document.activeElement).toBe(rowOf(party.id)))
          expect(rowOf(party.id).textContent).toContain(party.name)
          expect(all('.party-entry')).toHaveLength(previous + 1)
        }
      )
  )
}

it.live('keeps file order, keyboard navigation and selection while switching the layout', () =>
  screen('masonry', { items: 3, mapped: 2 }, '/parties/masonry', async ({ client }) => {
    await wait(() => expect(all('.party-masonry .party-tile')).toHaveLength(3))
    expect(button(p.library).getAttribute('aria-label')).toBe(`${p.library} 3`)
    expect(button(p.mapped).getAttribute('aria-label')).toBe(`${p.mapped} 2`)
    expect(named(en.partyGallery.masonry).getAttribute('aria-pressed')).toBe('true')
    expect(named(en.partyGallery.grid).getAttribute('aria-pressed')).toBe('false')
    const ids = () => all('.party-tile').map((tile) => tile.dataset.item)
    const expected = ['saved0', 'saved1', 'saved2']
    expect(ids()).toEqual(expected)
    const move = (key) =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      )
    const tiles = all('.party-tile')
    tiles[0].focus()
    move('End')
    expect(document.activeElement).toBe(tiles[2])
    move('Home')
    expect(document.activeElement).toBe(tiles[0])
    find('.party-file-select').click()
    named(en.partyGallery.grid).click()
    await wait(() => expect(find('.party-masonry')).toBeNull())
    expect(named(en.partyGallery.masonry).getAttribute('aria-pressed')).toBe('false')
    expect(named(en.partyGallery.grid).getAttribute('aria-pressed')).toBe('true')
    expect(ids()).toEqual(expected)
    expect(find('.party-file-select').checked).toBe(true)
    named(en.partyGallery.masonry).click()
    await wait(() => expect(find('.party-masonry')).toBeTruthy())
    expect(find('.party-file-select').checked).toBe(true)
    expect(client['Parties.Library']).toHaveBeenCalledTimes(1)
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
      '0 in library, show files',
      '16 waiting for you, open review',
      '3 not on disk, show files'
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
    expect(named('1 in library, show files')).toBeTruthy()
  })
)

for (const [files_, label, opened] of [
  ['waiting', '16 waiting for you, open review', review.review],
  ['unavailable', '3 not on disk, show files', p.unavailableFiles]
]) {
  it.live(`opens the ${files_} files from the directory once`, () =>
    screen(`open-${files_}`, mixed, '/parties', async ({ client, router }) => {
      // Rows of an earlier visit are inert until the directory was read again.
      await wait(() => expect(named(label)?.closest('[inert]')).toBeNull())
      named(label).click()
      await wait(() => expect(find('[role="dialog"]')?.textContent).toContain(opened))
      expect(router.state.location.pathname).toBe(`/parties/open-${files_}`)
      if (files_ === 'waiting') {
        await wait(() =>
          expect(client['Parties.Sources']).toHaveBeenCalledWith(
            expect.objectContaining({ partyId: 'open-waiting', questions: true })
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
      named('2 in library, show files').click()
      await wait(() => expect(all('.party-tile')).toHaveLength(2))
      expect(client['Parties.Library']).toHaveBeenLastCalledWith({ partyId: 'header', limit: 48 })
      await wait(() => expect(document.activeElement).toBe(find('.party-gallery-heading h2')))
      expect(find('.party-library-checks input').checked).toBe(false)

      named('3 not on disk, show files').click()
      await wait(() => expect(all('.party-settings-list li')).toHaveLength(3))
      named(p.close).click()
      await wait(() => expect(find('[role="dialog"]')).toBeNull())

      named('16 waiting for you, open review').click()
      await wait(() => expect(text('[role="dialog"]')).toContain('16 files, 1 question'))
      await showMatches()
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

it.live('counts the waiting files on Accounts, not every possible match', () =>
  screen('badge', { waiting: 2, uncertain: 19 }, '/parties/badge', async () => {
    await wait(() => expect(text('.party-accounts-trigger')).toBe('Accounts 2 to review'))
  })
)

it.live('shows no number on Accounts while no file waits', () =>
  screen('settled', { items: 2, uncertain: 19 }, '/parties/settled', async () => {
    await wait(() => expect(text('.party-accounts-trigger')).toBe('Accounts '))
  })
)

it.live('names the link that a party is chosen for above the directory', () =>
  screen('chosen', {}, '/parties?link=https://x.com/northline', async () => {
    await wait(() =>
      expect(text('.party-notice')).toBe('Choose or create a party for https://x.com/northline.')
    )
  })
)

it.live('takes a long answer back in bounded requests and says what stays', () =>
  screen('long', { waiting: 250 }, '/parties/long', async ({ client }) => {
    const undo = Array.from({ length: 250 }, (_, index) => ({ id: `row${index}`, version: 2 }))
    const done = { revision: 1, changed: [], skipped: [], conflicted: [] }
    const resolve = client['Parties.ResolveSources']
    resolve
      .mockResolvedValueOnce({ ...done, undo })
      .mockResolvedValueOnce(done)
      .mockRejectedValueOnce({ code: 'unavailable' })
      .mockResolvedValueOnce({ ...done, conflicted: ['row120'] })
      .mockResolvedValueOnce(done)
    const sent = () =>
      resolve.mock.calls.slice(1).map(([{ action, rows }]) => [action, rows[0].id, rows.length])
    await openReview()
    await wait(() => expect(button('Yes, add 250 files')).toBeTruthy())
    button('Yes, add 250 files').click()
    await wait(() => expect(button(en.partyMedia.undo)?.disabled).toBe(false))
    button(en.partyMedia.undo).click()
    await wait(() => expect(text('[role="dialog"]')).toContain(review.writeFailed))
    // The button stays for the rest, and what was taken back already is not sent again.
    await wait(() => expect(button(en.partyMedia.undo)?.disabled).toBe(false))
    button(en.partyMedia.undo).click()
    await wait(() => expect(text('[role="dialog"]')).toContain(review.undoPartly))
    expect(sent()).toEqual([
      ['reopen', 'row0', 100],
      ['reopen', 'row100', 100],
      ['reopen', 'row100', 100],
      ['reopen', 'row200', 50]
    ])
    expect(button(en.partyMedia.undo)).toBeUndefined()
  })
)

it.live('takes an answered question away before the library has answered again', () =>
  screen('gone', { waiting: 16 }, '/parties/gone', async ({ client }) => {
    const read = client['Parties.Sources'].getMockImplementation()
    client['Parties.ResolveSources'].mockImplementation(async () => {
      client['Parties.Sources'].mockImplementation(() => new Promise(() => undefined))
      return { revision: 1, changed: ['match1'], skipped: [], conflicted: [], undo: [] }
    })
    await openReview()
    await wait(() => expect(button('Yes, add 16 files')).toBeTruthy())
    button('Yes, add 16 files').click()
    await wait(() => expect(text('[role="dialog"]')).toContain('Added 16 files to the library.'))
    expect(all('.party-question')).toHaveLength(0)
    client['Parties.Sources'].mockImplementation(read)
  })
)

it.live('asks one question for sixteen files, leaves one out and takes the answer back', () =>
  screen('ask', { items: 2, waiting: 16 }, '/parties/ask', async ({ client, party }) => {
    client['Parties.ResolveSources'].mockImplementation(async ({ rows }) => {
      party.waiting = rows ? 16 : 1
      fixture.revision += 1
      return {
        revision: fixture.revision,
        changed: ['match1'],
        skipped: [],
        conflicted: [],
        ...(rows ? {} : { undo: [{ id: 'match1', version: 2 }] })
      }
    })
    await openReview()
    await wait(() => expect(all('.party-question')).toHaveLength(1))
    expect(text('.party-question h4')).toBe(
      'Do these 16 files belong to northline.fixture on Instagram?'
    )
    expect(text('.party-question')).toContain(review.evidence.subscription)
    expect(all('.party-question-pictures img')).toHaveLength(4)
    expect(client['Parties.Sources']).not.toHaveBeenCalledWith(
      expect.objectContaining({ question: 'subscription' })
    )
    button(review.showQuestionFiles).click()
    await wait(() => expect(all('.party-question-file')).toHaveLength(16))
    all('.party-question-file input')[3].click()
    await wait(() => expect(button('Yes, add 15 files')).toBeTruthy())
    expect(text('.party-question')).toContain('1 file left out keeps waiting.')
    button('Yes, add 15 files').click()
    await wait(() => expect(text('[role="dialog"]')).toContain('Added 15 files to the library.'))
    expect(client['Parties.ResolveSources']).toHaveBeenLastCalledWith({
      partyId: 'ask',
      action: 'attach',
      question: { key: 'subscription', version: 'subscription-v1', except: ['match3'] }
    })
    await wait(() => expect(document.activeElement.textContent).toContain('Added 15 files'))
    button(en.partyMedia.undo).click()
    await wait(() => expect(text('[role="dialog"]')).toContain(review.answerUndone))
    expect(client['Parties.ResolveSources']).toHaveBeenLastCalledWith({
      partyId: 'ask',
      action: 'reopen',
      rows: [{ id: 'match1', version: 2 }]
    })
    await wait(() =>
      expect(button('Yes, add 15 files') ?? button('Yes, add 16 files')).toBeTruthy()
    )
  })
)

it.live(
  'asks again about a left out file, also when the new question comes before the answer',
  () =>
    screen('again', { waiting: 2 }, '/parties/again', async ({ client }) => {
      let question = ask('subscription', { files: 2, matches: 2 })
      client['Parties.Sources'].mockImplementation(async ({ questions, question: key }) =>
        questions
          ? { ...page([], question.files), questions: [question] }
          : page(key ? [inFile('one', 'a'), inFile('two', 'b')].slice(-question.files) : [])
      )
      client['Parties.ResolveSources'].mockImplementation(async () => {
        question = ask('subscription', { version: 'subscription-v2' })
        fixture.revision += 1
        await wait(() => expect(all('.party-question-file')).toHaveLength(1))
        return {
          revision: fixture.revision,
          changed: ['one'],
          skipped: [],
          conflicted: [],
          undo: []
        }
      })
      await openReview()
      await wait(() => expect(button(review.showQuestionFiles)).toBeTruthy())
      button(review.showQuestionFiles).click()
      await wait(() => expect(all('.party-question-file')).toHaveLength(2))
      all('.party-question-file input')[1].click()
      await wait(() => expect(button('Yes, add 1 file')).toBeTruthy())
      button('Yes, add 1 file').click()
      await wait(() => expect(text('[role="dialog"]')).toContain('Added 1 file to the library.'))
      await wait(() => expect(button('Yes, add 1 file')?.disabled).toBe(false))
    })
)

it.live('stays open until an answer is saved, so its Undo is not lost', () =>
  screen('saving', { waiting: 16 }, '/parties/saving', async ({ client }) => {
    const saved = Promise.withResolvers()
    client['Parties.ResolveSources'].mockReturnValueOnce(saved.promise)
    await openReview()
    await wait(() => expect(button('Yes, add 16 files')).toBeTruthy())
    button('Yes, add 16 files').click()
    await wait(() => expect(client['Parties.ResolveSources']).toHaveBeenCalledOnce())
    named(p.close).click()
    find('[role="dialog"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
    saved.resolve({
      revision: 1,
      changed: ['match1'],
      skipped: [],
      conflicted: [],
      undo: [{ id: 'match1', version: 2 }]
    })
    await wait(() => expect(button(en.partyMedia.undo)?.disabled).toBe(false))
    named(p.close).click()
    await wait(() => expect(find('[role="dialog"]')).toBeNull())
  })
)

it.live('keeps a file left out when a change moves it behind the loaded files', () =>
  screen('behind', { waiting: 4 }, '/parties/behind', async ({ client }) => {
    let rows = ['b', 'c', 'd'].map((id) => inFile(id, id))
    client['Parties.Sources'].mockImplementation(async ({ questions, question, cursor }) =>
      questions
        ? {
            ...page([], 4),
            questions: [
              ask('subscription', { version: `v${fixture.revision}`, files: 4, matches: 4 })
            ]
          }
        : question
          ? { ...page(cursor ? [inFile('e', 'e')] : rows, 4), next: cursor ? null : 'next' }
          : page([])
    )
    client['Parties.ResolveSources'].mockRejectedValue({ code: 'conflict' })
    await openReview()
    await wait(() => expect(button(review.showQuestionFiles)).toBeTruthy())
    button(review.showQuestionFiles).click()
    await wait(() => expect(all('.party-question-file')).toHaveLength(2))
    all('.party-question-file input')[1].click()
    await wait(() => expect(button('Yes, add 3 files')).toBeTruthy())
    rows = ['a', 'b', 'c'].map((id) => inFile(id, id))
    fixture.revision = 2
    await wait(() => expect(text('.party-question-files')).toContain('a.jpg'))
    expect(text('.party-question-files')).not.toContain('c.jpg')
    expect(button('Yes, add 3 files')).toBeTruthy()
    button('Yes, add 3 files').click()
    await wait(() =>
      expect(client['Parties.ResolveSources']).toHaveBeenLastCalledWith({
        partyId: 'behind',
        action: 'attach',
        question: { key: 'subscription', version: 'v2', except: ['c'] }
      })
    )
  })
)

it.live('lets a person answer each file where one answer cannot fit all', () =>
  screen('each', { waiting: 2 }, '/parties/each', async ({ client }) => {
    const read = client['Parties.Sources'].getMockImplementation()
    client['Parties.Sources'].mockImplementation(async (input) =>
      input.questions
        ? {
            ...page([], 2),
            questions: [
              ask('post', { cause: 'post', matches: 2, evidence: 'ambiguous-native-id' }),
              ask('handle', { cause: 'reused-handle', owner: 'northline_new' })
            ]
          }
        : read(input)
    )
    client['Parties.ResolveSources'].mockRejectedValueOnce({ code: 'conflict' })
    await openReview()
    await wait(() => expect(all('.party-question fieldset')).toHaveLength(2))
    expect(all('.party-question h4').map((node) => node.textContent)).toEqual([
      review.questionPost_one,
      review.questionHandle_one
    ])
    expect(text('[role="dialog"]')).toContain('This account is now called northline_new.')
    expect(button('Save 0 answers').disabled).toBe(true)
    dialogBox('Posts · Post 102').click()
    await wait(() => expect(button('Save 1 answer')).toBeTruthy())
    button('Save 1 answer').click()
    await wait(() =>
      expect(client['Parties.ResolveSources']).toHaveBeenLastCalledWith({
        partyId: 'each',
        action: 'choose',
        question: { key: 'post', version: 'post-v1', chosen: ['right'], none: [] }
      })
    )
    // Nothing was applied, so the choice stays for a second look.
    await wait(() => expect(text('[role="dialog"]')).toContain(review.questionChanged))
    expect(dialogBox('Posts · Post 102').checked).toBe(true)
  })
)

it.live('drops the answer for a file whose match changed since it was seen', () =>
  screen('stale', { waiting: 1 }, '/parties/stale', async ({ client }) => {
    let version = 1
    client['Parties.Sources'].mockImplementation(async ({ questions, question }) =>
      questions
        ? { ...page([], 1), questions: [ask('handle', { cause: 'reused-handle' })] }
        : page(question ? [inFile('reused', 'renamed', { version })] : [])
    )
    await openReview()
    await wait(() => expect(all('.party-question fieldset')).toHaveLength(1))
    dialogBox(review.theirs).click()
    await wait(() => expect(button('Save 1 answer')).toBeTruthy())
    version = 2
    fixture.revision = 2
    await wait(() => expect(button('Save 0 answers')?.disabled).toBe(true))
    expect(dialogBox(review.theirs).checked).toBe(false)
  })
)

it.live('selects at most 100 matches for one correction and says so', () =>
  screen('limit', { waiting: 101 }, '/parties/limit', async ({ client }) => {
    const rows = Array.from({ length: 101 }, (_, index) => match(`row${index}`))
    client['Parties.Sources'].mockImplementation(async ({ questions }) =>
      questions ? { ...page([], 101), questions: asked(101) } : page(rows)
    )
    await openReview()
    await showMatches()
    const boxes = () => all('.party-account-choice input')
    await wait(() => expect(boxes()).toHaveLength(101))
    for (const box of boxes().slice(0, 100)) {
      box.click()
    }
    await wait(() => expect(text('[role="dialog"]')).toContain('100 selected'))
    expect(text('[role="dialog"]')).toContain(review.selectionLimit.replace('{{limit}}', '100'))
    expect(boxes().map(({ disabled }) => disabled)).toEqual([...new Array(100).fill(false), true])
    boxes()[0].click()
    await wait(() => expect(boxes()[100].disabled).toBe(false))
  })
)

it.live('keeps the ticks of a review through a background change, except on changed files', () =>
  screen('ticks', { waiting: 3 }, '/parties/ticks', async ({ client }) => {
    let rows = [
      match('one'),
      match('two'),
      { ...match('three'), listing: 'unresolved', post: 'task:3f2a' }
    ]
    client['Parties.Sources'].mockImplementation(async ({ questions, cursor }) => {
      if (cursor && cursor !== `next-${fixture.revision}`) {
        throw Object.assign(new Error('fixture'), { code: 'staleCursor' })
      }
      return questions
        ? { ...page([], 3), questions: asked(3) }
        : cursor
          ? page([match('four')], 4)
          : { ...page(rows, 4), next: `next-${fixture.revision}` }
    })
    await openReview()
    await showMatches()
    const boxes = () => all('.party-account-choice input')
    await wait(() => expect(boxes()).toHaveLength(3))
    // A code word of the library says nothing to a person.
    expect(text('[role="dialog"]')).not.toMatch(/unresolved|task/)
    boxes()[0].click()
    boxes()[1].click()
    await wait(() => expect(text('[role="dialog"]')).toContain('2 selected'))
    rows = [match('one'), { ...match('two'), version: 2 }, match('three')]
    fixture.revision = 2
    await wait(() => expect(text('[role="dialog"]')).toContain('1 selected'))
    expect(boxes().map((box) => [box.checked, box.disabled])).toEqual([
      [true, false],
      [false, false],
      [false, false]
    ])
    // The cursor of the next page is outdated by now, so the list starts again and keeps the tick.
    fixture.revision = 3
    button(p.loadMore).click()
    await wait(() => expect(boxes()).toHaveLength(4))
    expect(boxes()[0].checked).toBe(true)
    expect(find('[role="dialog"] [role="alert"]')).toBeNull()
  })
)

it.live('warns once that a review is not complete', () =>
  screen('warn', { waiting: 16, gaps: [mapGap] }, '/parties/warn', async () => {
    await openReview()
    await wait(() => expect(text('[role="dialog"]')).toContain('16 files, 1 question'))
    expect(text('[role="dialog"]').split(review.gaps)).toHaveLength(2)
    await showMatches()
    await wait(() => expect(text('[role="dialog"]')).toContain('one.jpg'))
    expect(text('[role="dialog"]').split(review.gaps)).toHaveLength(2)
  })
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
  screen('one', { items: 1, gaps: [mapGap] }, '/parties/one', async ({ party }) => {
    const sentence =
      'The post check of @northline.fixture on Instagram is not finished (Posts, Reels).'
    await wait(() => expect(text('.party-accounts-trigger')).toBe('Accounts Needs attention · 1'))
    expect(document.body.textContent).not.toContain('is not finished')
    find('.party-accounts-trigger').click()
    await wait(() => expect(text('.party-gap > span')).toBe(sentence))
    expect(all('.party-gap')).toHaveLength(1)
    const again = button(p.gapCheckAgain)
    expect(document.getElementById(again.getAttribute('aria-describedby'))).toBe(
      find('.party-gap > span')
    )
    again.click()
    expect(fixture.queue.check).toHaveBeenCalledExactlyOnceWith('one', mapGap.accountId, null)

    const running = {
      runId: 'run',
      partyId: 'one',
      url: null,
      phase: 'mapping',
      processed: 0,
      total: 1,
      errors: [],
      errorCount: 0
    }
    fixture.setQueue(running)
    await wait(() => expect(button(p.gapCheckAgain).disabled).toBe(true))

    // The main process scans again after the check. That scan decides, not the end of the run.
    fixture.setQueue({ ...running, phase: 'finished', processed: 1 })
    await wait(() => expect(button(p.gapCheckAgain).disabled).toBe(false))
    party.gaps = []
    fixture.revision = 2
    button(p.refresh).click()
    await wait(() => expect(find('.party-gap')).toBeNull())
    expect(text('.party-accounts-trigger')).toBe('Accounts ')
  })
)

it.live('says on the page of a party which of its accounts have downloads that did not start', () =>
  screen('stuck', {}, '/parties/stuck', async ({ client, party }) => {
    const notice = () => find('[data-download-notice]')
    const profile = (url, owner, accountId) => ({ url, owner, accountId })
    client['Parties.ResolveAccounts'] = vi.fn(async ({ urls }) =>
      urls.map((url) =>
        url.includes('/northline_')
          ? profile(url, party, 'account-b')
          : profile(url, { ...party, id: 'other' }, 'account-c')
      )
    )
    const report = (name, owner) =>
      reportStartFailure({ name, owner, message: 'The folder is gone' })
    try {
      await wait(() => expect(find('.party-heading')).toBeTruthy())
      report('x:northline_two:media', '@northline_two')
      report('x:someone:media', '@someone')
      // A chat belongs to no profile that a party can hold.
      report('onlyfans:chat/7:messages', 'a chat')
      await wait(() => expect(notice()).toBeTruthy())
      expect(all('[data-download-notice]')).toHaveLength(1)
      expect(notice().textContent).toContain(
        'Could not start the new downloads from @northline_two (X)'
      )
      expect(notice().textContent).toContain('The folder is gone')
      expect(client['Parties.ResolveAccounts']).toHaveBeenLastCalledWith({
        urls: ['https://x.com/northline_two', 'https://x.com/someone']
      })
      button(p.gapCheckAgain).click()
      expect(fixture.queue.check).toHaveBeenCalledExactlyOnceWith('stuck', 'account-b', null)
      // One check runs at a time.
      fixture.setQueue({ partyId: 'stuck', phase: 'mapping', results: [] })
      await wait(() => expect(button(p.gapCheckAgain).disabled).toBe(true))
      expect(notice().textContent).toContain(review.checkBusy)
      expect(button(review.openChecks)).toBeTruthy()
      report('x:northline_three:media', '@northline_three')
      await wait(() => expect(all('[data-download-notice]')).toHaveLength(2))
      // The other notice stays while the accounts of a shorter list are looked up.
      const resolve = vi.fn(() => new Promise(() => undefined))
      client['Parties.ResolveAccounts'] = resolve
      clearStartFailures(['x:northline_two:media'])
      await wait(() => expect(resolve).toHaveBeenCalled())
      expect(all('[data-download-notice]')).toHaveLength(1)
      expect(notice().textContent).toContain('@northline_three')
      // Home and the party share the notice, so its end reaches both.
      clearStartFailures(['x:northline_three:media'])
      await wait(() => expect(notice()).toBeNull())
    } finally {
      changeStartNotices(() => ({ failures: [], seen: 0 }))
    }
  })
)

it.live('names the downloads with missing files in Check files and opens their account', () =>
  screen(
    'several',
    { items: 1, gaps: [mapGap, filesGap] },
    '/parties/several',
    async ({ client }) => {
      await wait(() => expect(button(en.partyHealth.title)).toBeTruthy())
      expect(find('.party-gaps')).toBeNull()
      button(en.partyHealth.title).click()
      await wait(() =>
        expect(text('.party-gaps')).toContain(
          '3 downloads of @northline_two on X are missing files.'
        )
      )
      expect(all('.party-gaps li')).toHaveLength(1)
      const open = find('[data-testid="health-gap"]')
      expect(open.getAttribute('aria-label')).toBe('Account · X · northline_two')
      open.click()
      await wait(() =>
        expect(client['Parties.Health']).toHaveBeenCalledWith(
          expect.objectContaining({ partyId: 'several', accountId: 'account-b' })
        )
      )
      expect(text('[role="dialog"] h3')).toBe('X · northline_two')
      expect(find('.party-gaps')).toBeNull()
    }
  )
)
