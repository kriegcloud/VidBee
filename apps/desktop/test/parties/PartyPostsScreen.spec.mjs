// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { Parties } from '../../src/renderer/src/pages/Parties.js'
import { PartyMapped } from '../../src/renderer/src/pages/parties/PartyMapped.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({ client: {}, partyId: '' }))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { thumbnail: { getLocalPoster: vi.fn() } },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  bindPartyDocument: () => () => undefined,
  partyClient: async () => fixture.client
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }) => createElement('a', { href: '/parties' }, children),
  useLocation: ({ select }) => select({ state: { key: 'entry' } }),
  useNavigate: () => vi.fn(),
  useParams: () => ({ partyId: fixture.partyId }),
  useSearch: () => ({})
}))
vi.mock('../../src/renderer/src/components/download/DownloadDialog.js', () => ({
  DownloadDialog: () => null
}))
vi.mock('../../src/renderer/src/pages/parties/usePartyPaste.js', () => ({ usePartyPaste: vi.fn() }))
vi.mock('../../src/renderer/src/lib/map-queue-client.js', () => ({
  profileMapScope: () => '',
  useMapAutoDownload: () => false,
  useProfileMapQueue: () => null
}))

const p = en.parties
const d = en.partyPostDetail
const url = 'https://tiktok.example/moth'
const origin = { site: 'tiktok', account: 'moth', listing: 'posts' }
const row = (id, rest = {}) => ({
  ...origin,
  id,
  post: id,
  url,
  profileUrl: url,
  standing: 'live',
  author: null,
  expected: 2,
  saved: 0,
  coverage: 'missing',
  ...rest
})
const page = (rows, rest = {}) => ({
  rows,
  total: rows.length,
  next: null,
  partial: false,
  revision: 1,
  ...rest
})
const record = (post, rest = {}) => ({
  revision: 1,
  post,
  checked: true,
  recorded: true,
  waiting: 0,
  files: [],
  total: 0,
  transfer: null,
  account: { id: 'tt', files: 0, posts: 4 },
  ...rest
})
const trail = row('trail', { saved: 1, coverage: 'partial', repair: 'repeat' })
const posts = [
  row('zero'),
  trail,
  row('open', { coverage: 'unknown' }),
  row('uncounted', { coverage: 'unknown', saved: 1, expected: null })
]
const trailRecord = record(trail, {
  files: [
    {
      itemId: 'a',
      name: 'Sunlit trail.jpg',
      kind: 'image',
      state: 'present',
      excluded: false
    },
    { itemId: 'b', name: 'Trail bend.jpg', kind: 'image', state: 'missing', excluded: false }
  ],
  total: 2,
  transfer: 2
})
const find = (selector) => document.querySelector(selector)
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === text)
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })
const choose = (select, value) => {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Any procedure that this list leaves out fails the test, so reading cannot start work unnoticed. */
const reads = (id) => {
  const owner = {
    id,
    name: 'Moth',
    kind: 'collective',
    accounts: 1,
    items: 1,
    mapped: 4,
    partialPosts: 1,
    waiting: 0,
    cover: null,
    unavailable: 0,
    withheld: 0,
    excluded: 0,
    gaps: []
  }
  const profile = { ...origin, accountId: 'tt', owner, url, standing: 'live', files: 0, posts: 4 }
  const photo = {
    id: 'photo',
    kind: 'image',
    version: 1,
    verified: true,
    path: '/fixture/photo.jpg',
    copies: 1,
    sources: [origin],
    sourceCount: 1,
    partialPost: { id: 'trail', expected: 2, saved: 1 },
    verdict: 'unjudged',
    reference: false
  }
  return {
    'Parties.Status': async () => ({ revision: 1, pending: 0 }),
    'Parties.UpdateParty': vi.fn(async () => null),
    'Parties.Get': async () => owner,
    'Parties.Profiles': async () => page([profile]),
    'Parties.Websites': async () => page([]),
    'Parties.Folders': async () => ({
      partyId: id,
      general: '/fixture',
      directory: null,
      accounts: []
    }),
    'Parties.Library': vi.fn(async ({ accountId }) => page(accountId ? [] : [photo])),
    'Parties.Mapped': vi.fn(async ({ cursor, ids, status }) => {
      if (ids) {
        return page(posts.filter((post) => ids.includes(post.id)))
      }
      if (status) {
        return page(posts.filter((post) => post.coverage === status))
      }
      return cursor
        ? page(posts.slice(2), { total: 4 })
        : page(posts.slice(0, 2), { total: 4, next: 'more' })
    }),
    'Parties.Post': vi.fn(async ({ mappedId }) =>
      mappedId === 'trail' ? trailRecord : record(posts.find((post) => post.id === mappedId))
    )
  }
}
const screen = (id, check, element = () => createElement(Parties)) =>
  fromPromise(async () => {
    fixture.partyId = id
    const requested = vi.fn()
    const known = reads(id)
    fixture.client = new Proxy(known, {
      get: (target, name) => {
        if (typeof name === 'string' && name.startsWith('Parties.') && !(name in target)) {
          requested(name)
        }
        return target[name]
      }
    })
    const i18n = createInstance()
    await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const render = (props) => root.render(createElement(I18nextProvider, { i18n }, element(props)))
    try {
      render()
      await check({ client: known, render })
      expect(requested).not.toHaveBeenCalled()
    } finally {
      root.unmount()
      host.remove()
    }
  })
const rowButton = (id) => find(`[data-post="${id}"]`)
const openPosts = async () => {
  await wait(() => expect(button(p.mapped)).toBeTruthy())
  button(p.mapped).click()
  await wait(() => expect(rowButton('zero')).toBeTruthy())
}

it.live('tells every kind of incomplete post apart and filters the paged list by it', () =>
  screen('status', async ({ client }) => {
    await openPosts()
    button(p.loadMore).click()
    await wait(() => expect(document.querySelectorAll('.party-post')).toHaveLength(4))
    const texts = [...document.querySelectorAll('.party-post')].map((node) => node.textContent)
    expect(texts[0]).toContain(p.coverage_missing)
    expect(texts[0]).toContain('0 of 2')
    expect(texts[2]).toContain(d.unverified)
    expect(texts[2]).toContain(d.countUnknown)
    expect(texts[2]).not.toContain('0 of 2')
    expect(texts[3]).toContain(d.uncounted)
    expect(texts[3]).toContain('1 file saved')
    choose(find('.party-post-status'), 'missing')
    await wait(() =>
      expect(client['Parties.Mapped']).toHaveBeenLastCalledWith({
        partyId: 'status',
        status: 'missing',
        limit: 48
      })
    )
    await wait(() => expect(document.querySelectorAll('.party-post')).toHaveLength(1))
    // The broad choice and the exact one replace each other.
    find('.party-post-filters input').click()
    await wait(() => expect(find('.party-post-status').value).toBe(''))
    choose(find('.party-post-status'), 'saved')
    await wait(() => expect(button(p.showAllPosts)).toBeTruthy())
    expect(find('.party-post-filters input').checked).toBe(false)
    button(p.showAllPosts).click()
    await wait(() => expect(rowButton('trail')).toBeTruthy())
  })
)

it.live('reads a post with its lost file and returns to the same row and depth', () =>
  screen('record', async ({ client }) => {
    await openPosts()
    button(p.loadMore).click()
    await wait(() => expect(rowButton('open')).toBeTruthy())
    const loads = client['Parties.Mapped'].mock.calls.length
    rowButton('trail').click()
    await wait(() => expect(find('.party-post-members')).toBeTruthy())
    const text = find('.party-post-detail').textContent
    expect(text).toContain('1 of 2')
    expect(text).toContain('Sunlit trail.jpg')
    expect(text).toContain(`Trail bend.jpg${d.file_missing}`)
    expect(text).toContain('Files in the original download: 2.')
    expect(text).not.toContain(d.checkedZero)
    expect(document.activeElement).toBe(button(d.backToPosts))
    expect(rowButton('trail').closest('[hidden]')).toBeTruthy()
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    await wait(() => expect(document.activeElement).toBe(rowButton('trail')))
    expect(find('.party-post-detail')).toBeNull()
    expect(document.querySelectorAll('.party-post')).toHaveLength(4)
    expect(client['Parties.Mapped']).toHaveBeenCalledTimes(loads)
  })
)

it.live('explains a checked zero, an open check and a file that waits for an answer', () =>
  screen('evidence', async ({ client }) => {
    await openPosts()
    const evidence = async (answer) => {
      client['Parties.Post'].mockResolvedValueOnce(answer)
      rowButton('zero').click()
      await wait(() => expect(find('.party-post-evidence')).toBeTruthy())
      const { textContent } = find('.party-post-evidence')
      button(d.backToPosts).click()
      await wait(() => expect(find('.party-post-detail')).toBeNull())
      return textContent
    }
    expect(await evidence(record(posts[0], { recorded: false }))).toBe(d.checkedZero + d.noRecord)
    expect(await evidence(record(posts[2], { checked: false }))).toBe(d.openZero)
    expect(await evidence(record(trail, { checked: false }))).toBe(d.openMore)
    expect(await evidence(record(posts[2], { checked: false, waiting: 3 }))).toBe(
      d.waiting.replace('{{count}}', '3')
    )
  })
)

it.live('goes from a post to the library of its account and back to the post and its row', () =>
  screen('scoped', async ({ client }) => {
    await openPosts()
    choose(find('.party-post-status'), 'partial')
    await wait(() => expect(document.querySelectorAll('.party-post')).toHaveLength(1))
    rowButton('trail').click()
    await wait(() => expect(button(d.showLibrary)).toBeTruthy())
    expect(find('.party-post-detail').textContent).toContain('0 files saved · 4 known posts')
    button(d.showLibrary).click()
    await wait(() =>
      expect(client['Parties.Library']).toHaveBeenLastCalledWith({
        partyId: 'scoped',
        accountId: 'tt',
        limit: 48
      })
    )
    await wait(() => expect(find('.party-empty')?.textContent).toContain(d.emptyAccount))
    await wait(() => expect(document.activeElement).toBe(button(d.backToPosts)))
    button(d.backToPosts).click()
    await wait(() => expect(find('.party-post-members')).toBeTruthy())
    button(d.backToPosts).click()
    await wait(() => expect(document.activeElement).toBe(rowButton('trail')))
    expect(find('.party-post-status').value).toBe('partial')
    expect(find('.party-post-filters select').value).toBe('')
  })
)

it.live('reaches the known posts of an account without files and returns to all files', () =>
  screen('empty', async ({ client }) => {
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    await wait(() => expect(find('.party-filters option[value="tt"]')).toBeTruthy())
    choose(find('.party-filters select'), 'tt')
    await wait(() => expect(button('4 known posts')).toBeTruthy())
    await wait(() =>
      expect(find('.party-gallery-heading .party-count').textContent.trim()).toBe('0')
    )
    button('4 known posts').click()
    await wait(() =>
      expect(client['Parties.Mapped']).toHaveBeenLastCalledWith({
        partyId: 'empty',
        accountId: 'tt',
        limit: 48
      })
    )
    await wait(() => expect(document.activeElement).toBe(button(d.backToFiles)))
    // The file count beside the posts is a number of its own.
    expect(button('0 files saved')).toBeTruthy()
    button(d.backToFiles).click()
    await wait(() => expect(find('.party-empty')).toBeTruthy())
    expect(find('.party-filters select').value).toBe('tt')
    button(p.clearFilters).click()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
  })
)

it.live('opens one post of an exact result, lists the rest and says which are gone', () => {
  const onTarget = vi.fn()
  const result = { ids: ['trail', 'zero', 'removed'] }
  return screen(
    'result',
    async ({ client, render }) => {
      render({ target: { ...result, mappedId: 'trail' } })
      await wait(() => expect(find('.party-post-members')).toBeTruthy())
      // The filters of the person do not change what a result contains.
      expect(client['Parties.Mapped']).toHaveBeenLastCalledWith({
        partyId: 'result',
        ids: result.ids,
        limit: 48
      })
      button(d.backToPosts).click()
      expect(onTarget).toHaveBeenLastCalledWith(result)
      render({ target: result })
      await wait(() => expect(document.activeElement).toBe(rowButton('trail')))
      expect(document.querySelectorAll('.party-post')).toHaveLength(2)
      expect(find('.party-post-filters').textContent).toContain('No longer listed: 1')
      expect(find('.party-post-filters select')).toBeNull()
      button(p.showAllPosts).click()
      expect(onTarget).toHaveBeenLastCalledWith(undefined)
      render({ target: { ids: [] } })
      await wait(() => expect(find('.party-empty')).toBeTruthy())
    },
    ({ target } = {}) =>
      createElement(
        'div',
        { className: 'party-page' },
        createElement(PartyMapped, {
          accountFilter: null,
          accountId: 'tt',
          missing: true,
          onMissing: vi.fn(),
          onPlan: vi.fn(),
          onStatus: vi.fn(),
          onTarget,
          partyId: 'result',
          profiles: [],
          revision: 1,
          status: 'saved',
          target
        })
      )
  )
})

it.live('opens a partial post from its file badge and returns without updating', () =>
  screen('badge', async ({ client }) => {
    await wait(() => expect(find('.party-post-badge')?.textContent).toContain('1 of 2 saved'))
    find('.party-post-badge').click()
    await wait(() => expect(find('.party-post-members')?.textContent).toContain('Trail bend.jpg'))
    button(d.backToFiles).click()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    const calls = client['Parties.UpdateParty'].mock.calls
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(([request]) => request.action === 'status')).toBe(true)
  })
)

const unsupported = { accountId: 'gh', site: 'github', account: 'moth', reason: 'unsupported' }
const unavailable = { accountId: 'tt', site: 'tiktok', account: 'moth', reason: 'unavailable' }
for (const [label, reason, issues, expected] of [
  ['no active accounts', 'empty', [], en.partyUpdate.empty],
  ['only unsupported accounts', 'empty', [unsupported], en.partyUpdate.unsupported],
  ['an unavailable account', null, [unavailable], en.partyUpdate.issue_incomplete],
  ['a library change during sign-in', 'changed', [], en.partyUpdate.stale],
  ['a failed download', 'downloads', [], en.partyUpdate.downloads],
  ['a completed check', null, [], en.partyUpdate.noNew]
]) {
  it.live(`explains a zero-file update with ${label} before opening details`, () =>
    screen('zero-files', async ({ client }) => {
      const op = client['Parties.UpdateParty']
      const total = reason === 'empty' ? 0 : 1
      op.mockResolvedValue({
        partyId: 'zero-files',
        updateId: 'run',
        phase: 'finished',
        reason,
        startedAt: 1,
        finishedAt: 2,
        checked: total,
        total,
        revision: 1,
        added: 0,
        restored: 0,
        partial: 0,
        unverified: 0,
        pending: 0,
        missing: 0,
        noticeId: null,
        issues
      })
      await wait(() => expect(find('.party-update-main')?.textContent).toBe(expected))
      const notice = find('.party-update-notice')
      if (reason === 'empty') {
        expect(notice.textContent).toContain(p.accounts)
        expect(notice.textContent).not.toContain(en.partyAccounts.openChecks)
        expect(notice.textContent).not.toContain('0 of 0')
        if (issues.length) {
          expect(find('.party-update-details li')?.textContent).toBe('GitHub · @moth · Unsupported')
        } else {
          expect(find('.party-update-details')).toBeNull()
        }
      }
      expect(op.mock.calls.every(([request]) => request.action === 'status')).toBe(true)
    })
  )
}

it.live('one party update opens its frozen posts and sends only the chosen sign-in notice', () =>
  screen('update', async ({ client }) => {
    const op = client['Parties.UpdateParty']
    let current = null
    op.mockImplementation(async (input) => {
      if (input.action === 'start') {
        current = {
          partyId: 'update',
          updateId: 'run',
          phase: 'finished',
          reason: null,
          startedAt: 1,
          finishedAt: 2,
          checked: 4,
          total: 4,
          revision: 1,
          added: 2,
          restored: 1,
          partial: 1,
          unverified: 3,
          pending: 0,
          missing: 2,
          noticeId: 'offer',
          issues: [
            {
              accountId: 'tt',
              account: 'moth.clips',
              site: 'tiktok',
              listing: 'tagged',
              reason: 'signIn',
              canSignIn: true
            }
          ]
        }
      } else if (input.action === 'signIn') {
        current = { ...current, issues: [], noticeId: null, restored: 2 }
      }
      return current
    })
    await wait(() => expect(button('Update party')).toBeTruthy())
    button('Update party').click()
    await wait(() => expect(button('Restored · 1')).toBeTruthy())
    expect(find('.party-update-details li')?.textContent).toBe(
      'TikTok · @moth.clips · Tagged posts · Sign-in required'
    )
    expect(op.mock.calls.filter(([input]) => input.action !== 'status')).toEqual([
      [{ action: 'start', partyId: 'update', requestId: expect.any(String) }]
    ])
    button('Restored · 1').click()
    await wait(() => expect(rowButton('trail')).toBeTruthy())
    expect(client['Parties.Mapped']).toHaveBeenLastCalledWith({
      partyId: 'update',
      update: { updateId: 'run', result: 'restored' },
      limit: 48
    })
    rowButton('trail').click()
    await wait(() => expect(find('.party-post-members')).toBeTruthy())
    button(d.backToPosts).click()
    await wait(() => expect(document.activeElement).toBe(rowButton('trail')))
    button(d.backToFiles).click()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    button('Sign in to finish TikTok · @moth.clips').click()
    await wait(() => expect(button('Restored · 2')).toBeTruthy())
    expect(
      op.mock.calls.filter(([input]) => input.action !== 'status').map(([input]) => input.action)
    ).toEqual(['start', 'signIn'])
    expect(op).toHaveBeenCalledWith({
      action: 'signIn',
      partyId: 'update',
      updateId: 'run',
      accountId: 'tt',
      noticeId: 'offer'
    })
    find('.party-update-dismiss').click()
    await wait(() => expect(find('.party-update-notice')).toBeNull())
    expect(find('.party-update-time').getAttribute('aria-expanded')).toBe('false')
    find('.party-update-time').click()
    await wait(() => expect(button('Restored · 2')).toBeTruthy())
  })
)
