// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { toast } from 'sonner'
import { vi } from 'vitest'
import de from '../../../../packages/i18n/src/locales/de.json' with { type: 'json' }
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import {
  mapAllPartyAccounts,
  mapPartyAccount
} from '../../src/renderer/src/lib/map-queue-client.js'
import { Parties } from '../../src/renderer/src/pages/Parties.js'
import { PartyAccounts } from '../../src/renderer/src/pages/parties/PartyAccounts.js'
import { PartyConnections } from '../../src/renderer/src/pages/parties/PartyConnections.js'
import { PartyLinkDialog } from '../../src/renderer/src/pages/parties/PartyLinkDialog.js'
import { ForgetPartyItem } from '../../src/renderer/src/pages/parties/PartyMaintenance.js'
import { partyNetwork } from '../../src/renderer/src/pages/parties/PartyNetwork.js'
import { participantLabel } from '../../src/renderer/src/pages/parties/PartyParticipant.js'
import {
  guardFocus,
  PartyGallery,
  partyListing,
  partySite
} from '../../src/renderer/src/pages/parties/PartyUI.js'
import { DetailRow } from '../../src/renderer/src/pages/parties/PartyViewer.js'
import { PartyFailure, requests } from '../../src/shared/Parties.model.js'
import { textLimits } from '../../src/shared/PartyCuration.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({
  client: {},
  navigate: vi.fn(),
  openExternal: vi.fn(async () => true),
  openFolder: vi.fn(),
  poster: vi.fn()
}))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: {
    fs: { openExternal: fixture.openExternal, openFileLocation: fixture.openFolder },
    thumbnail: { getLocalPoster: fixture.poster }
  },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  bindPartyDocument: () => () => undefined,
  partyClient: async () => fixture.client
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }) => createElement('a', { className, href: '/parties' }, children),
  useLocation: ({ select }) => select({ state: { key: 'entry', ...fixture.history } }),
  useNavigate: () => fixture.navigate,
  useParams: () => ({ partyId: fixture.partyId }),
  useSearch: () => ({ link: fixture.link })
}))
vi.mock('../../src/renderer/src/components/download/DownloadDialog.js', () => ({
  DownloadDialog: () => null
}))
// Pasting has its own spec. It needs the desktop bridge, which this screen does not.
vi.mock('../../src/renderer/src/pages/parties/usePartyPaste.js', () => ({ usePartyPaste: vi.fn() }))
vi.mock('../../src/renderer/src/lib/map-queue-client.js', () => ({
  profileMapBusy: (state) => state?.phase === 'mapping' || state?.phase === 'paused',
  profileMapScope: ({ partyId, url }) => (partyId === null ? url : `party:${partyId}`),
  profileMapQueue: { pause: vi.fn(), resume: vi.fn(), retry: vi.fn(), cancel: vi.fn() },
  mapAllPartyAccounts: vi.fn(),
  mapPartyAccount: vi.fn(),
  useCheckHistory: () => [],
  useHasProfileCheck: (partyId, accountId) => fixture.checked === `${partyId}:${accountId}`,
  useMapAutoDownload: () => false,
  useProfileMapQueue: () => fixture.mapping ?? null
}))
vi.mock('../../src/renderer/src/components/media/ZoomPanImage.js', () => ({
  ZoomPanImage: () => null
}))
vi.mock('../../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.js', () => ({
  TranscriptVideoJsPlayer: ({ onPlaybackFailed, src }) =>
    createElement('video', { controls: true, onError: () => onPlaybackFailed(true), src })
}))
vi.mock('../../src/renderer/src/store/downloads.js', async () => {
  const { atom } = await import('jotai')
  return {
    downloadRecordsAtom: atom(new Map([['clip', { id: 'clip', filePath: '/fixture/clip.mp4' }]])),
    downloadsArrayAtom: atom([])
  }
})
vi.mock('../../src/renderer/src/store/transcripts.js', async () => ({
  transcriptMapAtom: (await import('jotai')).atom({ clip: { record: {} } })
}))

const p = en.parties
const guest = {
  id: 'guest',
  name: 'Rei',
  kind: 'person',
  accounts: 0,
  items: 0,
  waiting: 0,
  unavailable: 0,
  cover: null
}
const source = { site: 'instagram', account: 'publisher', listing: 'posts' }
const photos = ['lake', 'trail', 'ridge'].map((id, index) => ({
  id,
  kind: 'image',
  version: 7 + index,
  verified: true,
  path: `/fixture/${id}.jpg`,
  copies: 1,
  sources: [source],
  sourceCount: 1,
  verdict: 'unjudged',
  reference: false
}))
const folders = { general: '/fixture/general', directory: null, accounts: [] }
const page = (rows, revision = 1) => ({
  rows,
  total: rows.length,
  next: null,
  partial: false,
  revision
})
const find = (selector) => document.querySelector(selector)
const button = (text, scope = document) =>
  [...scope.querySelectorAll('button')].find((node) => node.textContent.trim() === text)
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })
const input = (field, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

// Each case has its own party. The renderer deliberately remembers filters across mounts.
const workspace = (id, check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          fixture.navigate.mockReset()
          fixture.history = undefined
          fixture.mapping = undefined
          fixture.checked = undefined
          vi.mocked(mapAllPartyAccounts).mockReset()
          vi.mocked(mapPartyAccount).mockReset()
        })
      )
      const owner = {
        id,
        name: 'Northline',
        kind: 'collective',
        accounts: 1,
        items: 3,
        waiting: 0,
        cover: null,
        unavailable: 0,
        withheld: 0,
        excluded: 0,
        uncertain: 2,
        gaps: []
      }
      const url = 'https://www.instagram.com/publisher/'
      const client = {
        'Parties.Status': async () => ({ revision: 1, pending: 0 }),
        'Parties.UpdateParty': vi.fn(async () => null),
        'Parties.Get': async () => owner,
        'Parties.Find': async () => page([guest]),
        'Parties.Profiles': async () =>
          page([{ accountId: 'one', owner, ...source, url, standing: 'live' }]),
        'Parties.Websites': vi.fn(async () => page([])),
        'Parties.Library': vi.fn(async (query) => page(query.confirmed ? [] : photos)),
        'Parties.Appearances': async (query) =>
          page(!query.verdict || query.verdict === 'unjudged' ? photos : [], 2),
        'Parties.Mapped': vi.fn(async () => page([])),
        'Parties.OpenMedia': async ({ itemId }) => photos.find((row) => row.id === itemId),
        'Parties.Details': async ({ section }) =>
          page(section === 'parties' ? [{ party: guest, verdict: 'absent', version: 4 }] : [], 2),
        'Parties.Folders': vi.fn(async ({ partyId }) => ({ partyId, ...folders })),
        'Parties.MoveMedia': vi.fn(async () => ({ cancelled: true })),
        'Parties.Judge': vi.fn(async () => ({ revision: 2 }))
      }
      fixture.partyId = id
      fixture.link = undefined
      fixture.client = client
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        const render = (element = createElement(Parties)) =>
          root.render(createElement(I18nextProvider, { i18n }, element))
        await check({ client, render, i18n })
      })
    })
  )

const accountCheck = {
  runId: 'run-1',
  partyId: 'owner',
  url: null,
  phase: 'mapping',
  processed: 0,
  total: 3,
  current: null,
  problem: null,
  errorCount: 0,
  errors: [],
  stopping: false
}

const removableFiles = (client, rows = photos) => {
  let visible = rows
  let revision = 1
  const remove = (id) => {
    visible = visible.filter((row) => row.id !== id)
    revision += 1
    return { revision }
  }
  client['Parties.Status'] = async () => ({ revision, pending: 0 })
  client['Parties.Profiles'] = async () => page([], revision)
  client['Parties.Library'].mockImplementation(async () => page(visible, revision))
  client['Parties.OpenMedia'] = async ({ itemId }) => rows.find((row) => row.id === itemId)
  client['Parties.Details'] = async () => page([], revision)
  client['Parties.SetExcluded'] = vi.fn(async ({ itemId }) => remove(itemId))
  client['Parties.PreviewForget'] = vi.fn(async ({ itemId }) => ({
    ...page([], revision),
    token: `preview-${itemId}`,
    copies: 1,
    sources: 1,
    parties: 1,
    judgments: 0,
    references: 0
  }))
  client['Parties.Forget'] = vi.fn(async ({ token }) => remove(token.slice('preview-'.length)))
  return remove
}

it.live(
  'shows only this party’s live checks and downloads in the header and clears idle activity',
  () =>
    workspace('owner', async ({ client, render }) => {
      let downloads = { partyId: 'owner', active: 2, waiting: 4 }
      client['Parties.Status'] = vi.fn(async () => ({ revision: 1, pending: 0, downloads }))
      fixture.mapping = {
        ...accountCheck,
        processed: 1,
        current: { account: 'river', site: 'instagram', category: 'Stories', labelKey: null }
      }
      render()
      const activity = () => find('.party-heading [data-testid="party-activity"]')
      await wait(() => expect(activity()?.textContent).toContain('Checking accounts · 1 of 3'))
      expect(activity().textContent).toContain('river')
      expect(activity().textContent).toContain('Stories')
      expect(activity().textContent).toContain('Downloading · 2')
      expect(activity().textContent).toContain('Queued · 4')
      expect(client['Parties.Status']).toHaveBeenCalledWith({ partyId: 'owner' })
      expect(activity().querySelector('button')).toBeNull()
      fixture.mapping = { ...accountCheck, partyId: 'other' }
      render()
      await wait(() => expect(activity()?.textContent).not.toContain('Checking accounts'))
      expect(activity().textContent).toContain('Downloading · 2')
      downloads = { ...downloads, partyId: 'other' }
      await wait(() => expect(activity()).toBeNull(), { timeout: 3000 })
      fixture.mapping = { ...accountCheck, phase: 'downloading' }
      render()
      await wait(() => expect(activity()?.textContent).toContain(en.profileMapBatch.downloading))
      fixture.mapping = { ...accountCheck, phase: 'finished' }
      render()
      await wait(() => expect(activity()).toBeNull())
    })
)

it.live('opens the current check from the directory and returns to its permanent trigger', () =>
  workspace(undefined, async ({ client, render }) => {
    const copy = en.profileMapBatch
    client['Parties.Get'] = async ({ partyId }) => ({ id: partyId, name: 'Harbor Lights' })
    fixture.mapping = accountCheck
    render()
    await wait(() => expect(find('[data-testid="profile-checks"]')).toBeTruthy())
    expect(button(copy.pause)).toBeUndefined()
    const trigger = find('[data-testid="profile-checks"]')
    trigger.focus()
    trigger.click()
    await wait(() => expect(button(copy.pause)).toBeTruthy())
    await wait(() =>
      expect(find('[role="dialog"] p[role="status"]').textContent).toContain('Harbor Lights')
    )
    fixture.mapping = undefined
    render()
    await wait(() => expect(button(copy.pause)).toBeUndefined())
    expect(find('[role="dialog"]').textContent).toContain(en.profileChecks.empty)
    find('[role="dialog"] [aria-label="Close"]').click()
    await wait(() => expect(document.activeElement).toBe(trigger))
  })
)

const mapGap = {
  accountId: 'one',
  site: 'instagram',
  account: 'publisher',
  cause: 'map',
  listings: ['reels', 'stories'],
  count: 0
}
const filesGap = { ...mapGap, cause: 'files', listings: [], count: 2 }
/** A separate profile whose check ended with two failures. It belongs to no party. */
const separateProfile = 'https://example.test/separate-account'
const failedElsewhere = {
  ...accountCheck,
  partyId: null,
  url: separateProfile,
  phase: 'finished',
  processed: 1,
  total: 1,
  errorCount: 2,
  errors: ['stories', 'highlights'].map((category, id) => ({
    id,
    label: { account: 'separate-account', site: 'instagram', category, labelKey: null },
    code: 'rateLimited',
    state: null,
    message: null
  }))
}
const withGaps = async (client, gaps) => {
  const owner = { ...(await client['Parties.Get']()), gaps }
  client['Parties.Get'] = async () => owner
}
const openLinked = async () => {
  await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
  const trigger = find('.party-accounts-trigger')
  trigger.focus()
  trigger.click()
  await wait(() => expect(find('.party-account-list li')).toBeTruthy())
  return find('[role="dialog"]')
}
const accountRow = (account = 'publisher') =>
  [...document.querySelectorAll('.party-account-row')].find((node) =>
    node.textContent.replaceAll(/[\u2068\u2069]/g, '').startsWith(`${account} on `)
  )
/** Opens one linked account of the open dialog. Everything that changes it is in there. */
const openAccount = async (account) => {
  await wait(() => expect(accountRow(account)?.disabled).toBe(false))
  accountRow(account).click()
  await wait(() => expect(button(en.partyAccountActions.remove)?.disabled).toBe(false))
}
/** No part of the shared run may show: not its owner, its failures or the controls that change it. */
const expectNoSharedRun = (region) => {
  const copy = en.profileMapBatch
  for (const action of ['retry', 'discard', 'resume', 'pause', 'cancel']) {
    expect(button(copy[action], region)).toBeUndefined()
  }
  expect(region.textContent).not.toContain('separate-account')
  expect(region.textContent).not.toContain('2 issues')
  expect(region.textContent).not.toContain(copy.otherProfile)
  expect(region.textContent).not.toContain(copy.otherParty)
}
/** Record what the screens ask of the Checks dialog, which has its own spec. */
const checkRequests = () => {
  const details = []
  const listen = ({ detail }) => details.push(detail)
  window.addEventListener('open-profile-checks', listen)
  return { details, stop: () => window.removeEventListener('open-profile-checks', listen) }
}

it.live('keeps a failed check of a separate profile out of an unrelated party', () =>
  workspace('unrelated', async ({ client, render }) => {
    await withGaps(client, [filesGap, mapGap])
    fixture.mapping = failedElsewhere
    render()
    await wait(() => expect(find('.party-toolbar')).toBeTruthy())
    // The filters follow the tabs directly.
    expect(find('.party-tabs').nextElementSibling).toBe(find('.party-toolbar'))
    expectNoSharedRun(document.body)
    expect(document.body.textContent).not.toContain('is not finished')
    // One account has both kinds of gap. Only its post check counts here, and once.
    expect(find('.party-accounts-trigger').textContent.trim()).toBe('Accounts Needs attention · 1')

    button(en.partyHealth.title).click()
    await wait(() => expect(find('[role="dialog"] .party-gaps li')).toBeTruthy())
    expect(find('.party-gaps').textContent.replaceAll(/[\u2068\u2069]/g, '')).toContain(
      '2 downloads of @publisher on Instagram are missing files.'
    )
    expect(find('.party-gaps').textContent).not.toContain('is not finished')
  })
)

it.live('counts no account when only files are missing', () =>
  workspace('files-only', async ({ client, render }) => {
    await withGaps(client, [filesGap])
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    expect(find('.party-accounts-trigger').textContent.trim()).toBe(p.accounts)
  })
)

it.live('shows the missing categories and the matching check on the affected account only', () =>
  workspace('affected', async ({ client, render }) => {
    await withGaps(client, [mapGap])
    const read = client['Parties.Profiles']
    client['Parties.Profiles'] = async () => {
      const { rows } = await read()
      return page([
        ...rows,
        {
          ...rows[0],
          accountId: 'two',
          account: 'second',
          url: 'https://www.instagram.com/second/'
        }
      ])
    }
    fixture.mapping = failedElsewhere
    const requested = checkRequests()
    try {
      render()
      const dialog = await openLinked()
      await wait(() => expect(find('.party-account-list .party-gap')).toBeTruthy())
      expectNoSharedRun(dialog)
      expect(button(en.profileMapBatch.mapLinked).disabled).toBe(false)
      expect(dialog.textContent).toContain(en.mapAutoDownload.label)
      const [first, second] = dialog.querySelectorAll('.party-account-list > li')
      expect(first.textContent).toMatch(/Reels, Stories/)
      expect(second.querySelector('.party-gap')).toBeNull()

      // Without a saved check of this account there is only a new one to offer.
      expect(button(en.partyAccounts.viewCheck)).toBeUndefined()
      button(p.gapCheckAgain, first).click()
      expect(mapPartyAccount).not.toHaveBeenCalled()
      await wait(() => expect(document.body.textContent).toContain(en.profileChecks.newWarning))
      button(en.profileChecks.fresh).click()
      expect(mapPartyAccount).toHaveBeenCalledExactlyOnceWith(
        'affected',
        'one',
        failedElsewhere.runId
      )
      await wait(() => expect(document.body.textContent).not.toContain(en.profileChecks.newWarning))

      // The button that takes its place takes the focus too.
      button(p.gapCheckAgain, first).focus()
      fixture.checked = 'affected:one'
      render()
      await wait(() => expect(button(en.partyAccounts.viewCheck, first)).toBeTruthy())
      const view = button(en.partyAccounts.viewCheck, first)
      await wait(() => expect(document.activeElement).toBe(view))
      expect(document.getElementById(view.getAttribute('aria-describedby')).textContent).toMatch(
        /publisher.*Reels, Stories/
      )
      expect(button(p.gapCheckAgain, first)).toBeUndefined()
      view.click()
      expect(requested.details).toEqual([{ partyId: 'affected', accountId: 'one' }])
    } finally {
      requested.stop()
    }
  })
)

it.live('shows an affected account that the linked list has not loaded yet', () =>
  workspace('later', async ({ client, render }) => {
    await withGaps(client, [{ ...mapGap, accountId: 'past', account: 'past_first_page' }])
    const read = client['Parties.Profiles']
    client['Parties.Profiles'] = async ({ cursor }) => {
      const first = await read()
      return cursor
        ? page([{ ...first.rows[0], accountId: 'past', account: 'past_first_page' }])
        : { ...first, total: 2, next: 'more' }
    }
    render()
    const dialog = await openLinked()
    const rows = () => [...dialog.querySelectorAll('.party-account-list > li')]
    await wait(() => expect(rows()).toHaveLength(2))
    expect(rows()[1].textContent).toContain('past_first_page')
    expect(accountRow('past_first_page')).toBeUndefined()
    button(en.partyAccounts.moreProfiles).click()
    await wait(() => expect(accountRow('past_first_page')).toBeTruthy())
    expect(rows()).toHaveLength(2)
    expect(dialog.querySelectorAll('.party-gap')).toHaveLength(1)
  })
)

for (const [name, state] of [
  ['running separate', { partyId: null, url: separateProfile }],
  ['paused separate', { partyId: null, url: separateProfile, phase: 'paused' }],
  ['running own', { partyId: 'blocked' }],
  ['paused own', { partyId: 'blocked', phase: 'paused' }]
]) {
  it.live(`explains a ${name} check beside each blocked action and returns the focus`, () =>
    workspace('blocked', async ({ client, render }) => {
      await withGaps(client, [mapGap])
      const requested = checkRequests()
      const { checkBusy, openChecks } = en.partyAccounts
      try {
        render()
        const dialog = await openLinked()
        await wait(() => expect(button(p.gapCheckAgain)).toBeTruthy())
        expect(dialog.textContent).not.toContain(checkBusy)
        const start = button(en.profileMapBatch.mapLinked)
        start.focus()
        fixture.mapping = { ...accountCheck, ...state }
        render()
        await wait(() => expect(start.getAttribute('aria-disabled')).toBe('true'))
        // A button that becomes blocked while it is used keeps the focus.
        expect(document.activeElement).toBe(start)
        expectNoSharedRun(dialog)
        const again = button(p.gapCheckAgain)
        expect(again.disabled).toBe(true)
        for (const blocked of [start, again]) {
          const texts = blocked
            .getAttribute('aria-describedby')
            .split(' ')
            .map((id) => document.getElementById(id).textContent)
          expect(texts.at(-1)).toBe(checkBusy)
        }
        start.click()
        expect(mapAllPartyAccounts).not.toHaveBeenCalled()

        const link = button(openChecks, start.parentElement)
        link.focus()
        link.click()
        expect(requested.details).toEqual([null])
        await wait(() =>
          expect(Array.from(document.querySelectorAll('[role="dialog"]'))).toHaveLength(2)
        )
        Array.from(document.querySelectorAll('[role="dialog"]'))
          .at(-1)
          .querySelector('[aria-label="Close"]')
          .click()
        await wait(() => expect(document.activeElement).toBe(link))
        fixture.mapping = undefined
        render()
        await wait(() => expect(button(openChecks)).toBeUndefined())
        await wait(() => expect(document.activeElement).toBe(start))
        expect(start.disabled).toBe(false)
        expect(start.hasAttribute('aria-describedby')).toBe(false)
      } finally {
        requested.stop()
      }
    })
  )
}

it.live('gives a party without a usable account no reason to open Checks', () =>
  workspace('no-accounts', async ({ client, render }) => {
    fixture.mapping = { ...accountCheck, phase: 'paused' }
    client['Parties.Profiles'] = async () => page([])
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() =>
      expect(find('[role="dialog"]')?.textContent).toContain(en.partyAccounts.noLinked)
    )
    expect(button(en.profileMapBatch.mapLinked).disabled).toBe(true)
    expect(button(en.partyAccounts.openChecks)).toBeUndefined()
  })
)

it.live('uses account and category labels without rewriting custom source titles', () =>
  fromPromise(async () => {
    const locale = createInstance()
    await locale.init({ lng: 'de', resources: { de: { translation: de } } })
    const t = locale.getFixedT('de')
    expect(partySite('instagram')).toBe('Instagram')
    expect(partySite('x')).toBe('X')
    expect(partySite('Local archive')).toBe('Local archive')
    expect(partyListing(t, 'posts')).toBe('Beiträge')
    expect(partyListing(t, 'with_replies')).toBe(de.socialMedia.categories.with_replies)
    expect(partyListing(t, 'purchased')).toBe(de.onlyFans.routes.purchased)
    expect(partyListing(t, 'Spring 2026 · highlights')).toBe('Spring 2026 · highlights')
    expect(partyListing(t, 'unlisted')).toBe('unlisted')
    expect(participantLabel(t, 'contact', 'Phone (Office 2)')).toBe('Telefon (Office 2)')
    expect(participantLabel(t, 'contact', 'Full name')).toBe('Vollständiger Name')
    expect(participantLabel(t, 'contact', 'Custom label')).toBe('Custom label')
    expect(participantLabel(t, 'instagram', 'Phone (Office 2)')).toBe('Phone (Office 2)')
  })
)

it.live('shows no internal word where an older record has no list or post', () =>
  workspace('older', async ({ render }) => {
    const row = {
      id: 'one',
      section: 'sources',
      source: { ...source, listing: 'unresolved', post: 'task:3f2a', reason: 'task-output' }
    }
    render(createElement('ul', {}, createElement(DetailRow, { row })))
    await wait(() => expect(find('li strong')?.textContent).toMatch(/publisher/))
    expect(find('li').textContent).not.toMatch(/unresolved|task:/)
  })
)

it.live(
  'keeps a pending profile address visible through creation, including a zero result count',
  () =>
    workspace(undefined, async ({ client, render }) => {
      fixture.link = 'https://www.instagram.com/publisher/'
      client['Parties.Find'] = async () => page([])
      client['Parties.Create'] = vi.fn(async () => guest)
      render()
      await wait(() => expect(find('h1 .party-count')?.textContent.trim()).toBe('0'))
      button(p.create).click()
      await wait(() => expect(find('[role="dialog"]')?.textContent).toContain(fixture.link))
      const submit = find('form button[type="submit"]')
      expect(submit.disabled).toBe(true)
      input(find('form input'), ' Rei ')
      await wait(() => expect(submit.disabled).toBe(false))
      submit.click()
      await wait(() =>
        expect(fixture.navigate).toHaveBeenCalledWith({
          to: '/parties/$partyId',
          params: { partyId: guest.id },
          search: { link: fixture.link },
          state: expect.any(Function)
        })
      )
      expect(fixture.navigate.mock.calls[0][0].state({})).toEqual({ partyDirectory: 'entry' })
      expect(client['Parties.Create']).toHaveBeenCalledWith({
        name: 'Rei',
        kind: 'person',
        requestId: expect.any(String)
      })
    })
)

it.live('shows the new name of a party in its heading at once', () =>
  workspace('renamed', async ({ client, render }) => {
    let name = 'Northline'
    const read = client['Parties.Get']
    client['Parties.Get'] = async () => ({ ...(await read()), name })
    client['Parties.Rename'] = vi.fn(async (request) => {
      name = request.name
      return await client['Parties.Get']()
    })
    render()
    await wait(() => expect(find('.party-heading h1')?.textContent).toBe('Northline'))
    find(`button[aria-label="${p.rename}"]`).click()
    await wait(() => expect(find('[role="dialog"] form input')?.value).toBe('Northline'))
    input(find('form input'), 'Quartz')
    await wait(() => expect(find('form button[type="submit"]').disabled).toBe(false))
    find('form button[type="submit"]').click()
    await wait(() => expect(find('.party-heading h1').textContent).toBe('Quartz'))
    expect(client['Parties.Rename']).toHaveBeenCalledWith({
      partyId: 'renamed',
      name: 'Quartz',
      expectedName: 'Northline'
    })
  })
)

it.live(
  'shows one library error with a working retry, and nothing in the directory about open checks',
  () =>
    workspace(undefined, async ({ client, render }) => {
      client['Parties.Status'] = vi.fn(async () => {
        throw new Error('unavailable')
      })
      client['Parties.Find'] = vi
        .fn()
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockResolvedValue({ ...page([guest]), partial: true })
      render()
      await wait(() => {
        expect(client['Parties.Status']).toHaveBeenCalled()
        expect(button(p.retry)).toBeTruthy()
      })
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1)
      expect(find('[role="alert"]').textContent).toContain(p.error_unavailable)
      const refreshed = { revision: 1, pending: 0, partial: true }
      client['Parties.Status'].mockResolvedValue(refreshed)
      client['Parties.Refresh'] = vi.fn(async () => refreshed)
      button(p.retry).click()
      await wait(() => expect(find('.party-entry strong')?.textContent).toBe(guest.name))
      button(p.refresh).click()
      // The alert clears before the refreshed directory finishes loading.
      await wait(() => {
        expect(client['Parties.Refresh']).toHaveBeenCalled()
        expect(find('[role="alert"]')).toBeNull()
        expect(find('.party-page-footer').textContent).toBe('')
        expect(find('.party-gaps')).toBeNull()
      })
    })
)

it.live('keeps the focused tool or filter available when its group becomes collapsible', () =>
  workspace('responsive', async ({ render }) => {
    render()
    await wait(() => expect(find('.party-filters select')).toBeTruthy())
    for (const [toggle, control] of [
      ['.party-tools-toggle', '.party-tools button'],
      ['.party-filter-toggle', '.party-filters select']
    ]) {
      const trigger = find(toggle)
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
      find(control).focus()
      await wait(() => expect(trigger.getAttribute('aria-expanded')).toBe('true'))
      expect(document.activeElement).toBe(find(control))
      trigger.focus()
      trigger.click()
      await wait(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'))
    }
  })
)

it.live('keeps the account and the source total for repeated and distinct origins', () =>
  workspace('sources', async ({ client, render }) => {
    client['Parties.Library'].mockResolvedValue(
      page([
        { ...photos[0], sourceCount: 2 },
        {
          ...photos[1],
          sources: [source, { ...source, account: 'another' }],
          sourceCount: 3
        }
      ])
    )
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile-origin')).toHaveLength(2))
    const [same, distinct] = document.querySelectorAll('.party-tile-origin')
    expect(same.textContent).toContain('Instagram · publisher')
    expect(same.textContent).toContain('2 sources')
    expect(distinct.textContent).toContain('Instagram · publisher')
    expect(distinct.textContent).toContain('3 sources')
  })
)

it.live(
  'separates preview from versioned file selection and retains the selection on cancellation',
  () =>
    workspace('selection', async ({ client, render }) => {
      render()
      await wait(() => expect(find('.party-file-select')).toBeTruthy())
      const checkbox = find('.party-file-select')
      expect(checkbox.getAttribute('aria-label')).toContain('lake.jpg')
      checkbox.click()
      await wait(() => expect(find('.party-move-bar')).toBeTruthy())
      expect(find('.party-viewer')).toBeNull()
      find('.party-move-bar button:last-child').click()
      await wait(() =>
        expect(client['Parties.MoveMedia']).toHaveBeenCalledWith({
          partyId: 'selection',
          scope: { items: [{ id: 'lake', version: 7 }] }
        })
      )
      await wait(() => expect(button(p.clearSelection).disabled).toBe(false))
      await wait(() =>
        expect(document.activeElement).toBe(find('.party-move-bar button:last-child'))
      )
      expect(checkbox.checked).toBe(true)
      button(p.clearSelection).click()
      await wait(() => expect(find('.party-move-bar')).toBeNull())
      expect(document.activeElement).toBe(checkbox)
      expect(checkbox.checked).toBe(false)
      find('.party-tile').click()
      await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
      button(p.next).click()
      await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
      expect(document.activeElement).toBe(button(p.next))
      button(p.next).click()
      await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('ridge.jpg'))
      expect(button(p.next).disabled).toBe(true)
      expect(document.activeElement).toBe(button(p.closeViewer))
      button(p.previous).click()
      await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
      expect(document.activeElement).toBe(button(p.previous))
      button(p.closeViewer).click()
      await wait(() => expect(document.activeElement).toBe(find('.party-tile')))
      expect(checkbox.checked).toBe(false)
    })
)

for (const action of ['hide', 'forget']) {
  it.live(
    `removes only a successful ${action} from the checked files and keeps other versions`,
    () =>
      workspace(`checked-${action}`, async ({ client, render }) => {
        removableFiles(client)
        render()
        await wait(() => expect(find('.party-file-select')).toBeTruthy())
        const boxes = document.querySelectorAll('.party-file-select')
        boxes[0].click()
        boxes[1].click()
        const count = (value) => p.moveSelected.replace('{{count}}', String(value))
        await wait(() => expect(button(count(2))).toBeTruthy())
        find('.party-tile').click()
        const remove = action === 'hide' ? p.exclude : p.forget
        await wait(() => expect(button(remove)?.disabled).toBe(false))
        if (action === 'forget') {
          button(remove).click()
          await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
          button(p.cancel, find('[role="dialog"]')).click()
          await wait(() => expect(find('[role="dialog"]')).toBeNull())
          expect(client['Parties.Forget']).not.toHaveBeenCalled()
        } else {
          client['Parties.SetExcluded'].mockRejectedValueOnce({ code: 'unavailable' })
          button(remove).click()
          await wait(() => expect(find('.party-inspector [role="alert"]')).toBeTruthy())
        }
        expect(button(count(2))).toBeTruthy()
        expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(2)
        button(remove).click()
        if (action === 'forget') {
          await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
          button(p.confirmForget).click()
        }
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(2))
        expect(find('.party-viewer')).toBeNull()
        expect(document.activeElement).toBe(find('.party-removal-feedback'))
        expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(1)
        button(count(1)).click()
        await wait(() =>
          expect(client['Parties.MoveMedia']).toHaveBeenCalledExactlyOnceWith({
            partyId: `checked-${action}`,
            scope: { items: [{ id: 'trail', version: 8 }] }
          })
        )
        await wait(() => expect(button(count(1))?.disabled).toBe(false))
        find('.party-tile').click()
        await wait(() => expect(button(remove)?.disabled).toBe(false))
        button(remove).click()
        if (action === 'forget') {
          await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
          button(p.confirmForget).click()
        }
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(1))
        expect(find('.party-move-bar')).toBeNull()
      })
  )
}

it.live('explains what unlinking a file does and how to link it again', () =>
  workspace('unlink', async ({ client, render }) => {
    const rows = photos.map((row) => ({ ...row, linked: row.id === 'lake' }))
    const remove = removableFiles(client, rows)
    client['Parties.UnlinkMedia'] = vi.fn(async ({ itemId }) => remove(itemId))
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
    find('.party-tile').click()
    const unlink = () => button(en.partyMedia.unlink)
    await wait(() => expect(unlink()?.disabled).toBe(false))
    expect(document.getElementById(unlink().getAttribute('aria-describedby')).textContent).toBe(
      en.partyMedia.unlinkHelp
    )
    client['Parties.UnlinkMedia'].mockRejectedValueOnce({ code: 'conflict' })
    unlink().click()
    await wait(() => expect(find('.party-inspector [role="alert"]')).toBeTruthy())
    expect(document.querySelectorAll('.party-tile')).toHaveLength(3)
    // After a conflict the viewer reads the file again and locks the button until then.
    await wait(() => expect(unlink()?.matches(':disabled, [aria-disabled="true"]')).toBe(false))
    unlink().click()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(2))
    expect(client['Parties.UnlinkMedia']).toHaveBeenLastCalledWith({
      partyId: 'unlink',
      itemId: 'lake',
      version: 7
    })
    expect(find('.party-viewer')).toBeNull()
    expect(document.activeElement).toBe(find('.party-removal-feedback'))
    expect(document.activeElement.textContent).toContain(en.partyMedia.unlinked)
  })
)

it.live('keeps the newer viewer and its focus when an earlier hide finishes', () =>
  workspace('later-hide', async ({ client, render }) => {
    const remove = removableFiles(client)
    const pending = Promise.withResolvers()
    client['Parties.SetExcluded'].mockReturnValueOnce(pending.promise)
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    find('.party-file-select').click()
    const tiles = document.querySelectorAll('.party-tile')
    tiles[0].click()
    await wait(() => expect(button(p.exclude)?.disabled).toBe(false))
    button(p.exclude).click()
    await wait(() =>
      expect(client['Parties.SetExcluded']).toHaveBeenCalledExactlyOnceWith({
        partyId: 'later-hide',
        itemId: 'lake',
        version: 7,
        excluded: true
      })
    )
    tiles[1].click()
    await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
    button(p.next).focus()
    pending.resolve(remove('lake'))
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(2))
    expect(find('.party-move-bar')).toBeNull()
    expect(find('.party-removal-feedback')).toBeNull()
    expect(find('.party-inspector h2').textContent).toBe('trail.jpg')
    expect(document.activeElement).toBe(button(p.next))
  })
)

for (const close of [true, false]) {
  it.live(
    close
      ? 'does not reopen a closed viewer after verification resolves'
      : 'keeps a verified replacement in the same viewer until its hide completes',
    () =>
      workspace(`verify-${close}`, async ({ client, render }) => {
        const original = { ...photos[0], verified: false }
        const resolved = { ...photos[0], id: 'verified', version: 13, path: '/fixture/merged.jpg' }
        const remove = removableFiles(client, [original, photos[1]])
        const verified = Promise.withResolvers()
        const hidden = Promise.withResolvers()
        client['Parties.OpenMedia'] = async ({ itemId }) =>
          itemId === original.id ? original : resolved
        client['Parties.Verify'] = vi.fn(() => verified.promise)
        client['Parties.SetExcluded'].mockReturnValueOnce(hidden.promise)
        render()
        await wait(() => expect(find('.party-file-select')).toBeTruthy())
        find('.party-file-select').click()
        find('.party-tile').click()
        await wait(() => expect(button(p.exclude)?.disabled).toBe(false))
        button(p.exclude).click()
        await wait(() =>
          expect(client['Parties.Verify']).toHaveBeenCalledExactlyOnceWith({
            partyId: `verify-${close}`,
            itemId: 'lake',
            version: 7
          })
        )
        if (close) {
          button(p.closeViewer).click()
          await wait(() => expect(find('.party-selected')).toBeNull())
          find('.party-library-search input').focus()
        }
        verified.resolve(resolved)
        await wait(() =>
          expect(client['Parties.SetExcluded']).toHaveBeenCalledExactlyOnceWith({
            partyId: `verify-${close}`,
            itemId: resolved.id,
            version: resolved.version,
            excluded: true
          })
        )
        if (close) {
          expect(find('.party-selected')).toBeNull()
        } else {
          await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('merged.jpg'))
          expect(button(p.exclude).disabled).toBe(true)
        }
        hidden.resolve(remove(original.id))
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(1))
        expect(find('.party-selected')).toBeNull()
        expect(find('.party-move-bar')).toBeNull()
        expect(document.activeElement).toBe(
          find(close ? '.party-library-search input' : '.party-removal-feedback')
        )
      })
  )
}

it.live('restores focus as soon as a cancelled account move enables its button again', () =>
  workspace('cancel-account', async ({ client, render }) => {
    const picker = Promise.withResolvers()
    client['Parties.MoveMedia'].mockReturnValueOnce(picker.promise)
    render()
    await wait(() => expect(find('.party-filters option[value="one"]')).toBeTruthy())
    const filter = find('.party-filters select')
    filter.value = 'one'
    filter.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => expect(button(p.moveAccount)?.disabled).toBe(false))
    const trigger = button(p.moveAccount)
    trigger.click()
    await wait(() => expect(trigger.disabled).toBe(true))
    expect(document.activeElement).not.toBe(trigger)
    // A frame can arrive before React commits the enabled button, or be delayed.
    const frame = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 1)
    try {
      picker.resolve({ cancelled: true })
      await wait(() => expect(trigger.disabled).toBe(false))
      expect(document.activeElement === trigger).toBe(true)
      expect(find('.party-move-feedback')).toBeNull()
    } finally {
      frame.mockRestore()
    }
  })
)

it.live('brings move errors and partial results into view when the action bar is far away', () =>
  workspace('move-result', async ({ client, render }) => {
    client['Parties.MoveMedia']
      .mockRejectedValueOnce({ code: 'missing' })
      .mockResolvedValueOnce({ cancelled: false, moved: 1, incomplete: 1, left: ['stuck.jpg'] })
      .mockResolvedValueOnce({ cancelled: false, moved: 1 })
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    const checkboxes = document.querySelectorAll('.party-file-select')
    checkboxes[0].click()
    checkboxes[1].click()
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const move = async (role, expected) => {
      await wait(() => expect(find('.party-move-bar button:last-child')?.disabled).toBe(false))
      const control = find('.party-move-bar button:last-child')
      control.focus()
      scroll.mockClear()
      control.click()
      await wait(() => {
        const result = find(`.party-move-feedback[role="${role}"]`)
        expect(result?.textContent).toBe(expected)
        expect(document.activeElement).toBe(result)
        expect(scroll.mock.contexts).toContain(result)
        expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
      })
    }
    try {
      await move('alert', p.error_missing)
      expect(find('.party-move-bar')).toBeTruthy()
      expect(document.activeElement.closest('.party-move-bar')).toBe(find('.party-move-bar'))
      expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(2)
      const success = 'Files moved: 1.'
      await move('alert', `${success} Files that could not be moved completely (1): stuck.jpg`)
      expect(find('.party-move-bar')).toBeNull()
      expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(0)
      checkboxes[2].click()
      await move('status', success)
      expect(find('.party-move-bar')).toBeNull()
    } finally {
      scroll.mockRestore()
    }
  })
)

for (const goBack of [false, true]) {
  it.live(
    goBack
      ? 'keeps the previous file and focus if the next page arrives after going back'
      : 'advances once when the next page becomes available',
    () =>
      workspace(`page-${goBack}`, async ({ client, render }) => {
        const pending = Promise.withResolvers()
        const last = { ...photos[0], id: 'summit', path: '/fixture/summit.jpg' }
        client['Parties.OpenMedia'] = async ({ itemId }) =>
          [...photos, last].find((row) => row.id === itemId)
        client['Parties.Library'].mockImplementation(async ({ cursor }) =>
          cursor ? pending.promise : { ...page(photos), next: 'more', total: 4 }
        )
        render()
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
        document.querySelectorAll('.party-tile')[2].click()
        const title = () => find('.party-inspector h2')?.textContent
        await wait(() => expect(title()).toBe('ridge.jpg'))
        expect(pressKey(document.activeElement, 'ArrowRight').defaultPrevented).toBe(true)
        await wait(() => expect(button(p.next).disabled).toBe(true))
        expect(pressKey(document.activeElement, 'ArrowRight').defaultPrevented).toBe(false)
        if (goBack) {
          expect(pressKey(document.activeElement, 'ArrowLeft').defaultPrevented).toBe(true)
          await wait(() => expect(title()).toBe('trail.jpg'))
        }
        pending.resolve({ ...page([last]), total: 4 })
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(4))
        await wait(() => expect(title()).toBe(goBack ? 'trail.jpg' : 'summit.jpg'))
        expect(document.activeElement).toBe(button(goBack ? p.previous : p.closeViewer))
      })
  )
}

for (const boundary of ['page', 'media']) {
  for (const leave of [false, true]) {
    it.live(
      `recovers from a failed ${boundary} read with focus ${leave ? 'elsewhere' : 'on Next'}`,
      () =>
        workspace(`retry-${boundary}-${leave}`, async ({ client, render }) => {
          const pending = Promise.withResolvers()
          let failing = true
          const pageEnd = boundary === 'page'
          const end = { ...photos[0], id: 'summit', path: '/fixture/summit.jpg' }
          if (pageEnd) {
            client['Parties.Library'].mockImplementation(async ({ cursor }) => {
              if (!cursor) {
                return { ...page(photos), next: 'next', total: 4 }
              }
              return failing ? pending.promise : { ...page([end]), total: 4 }
            })
          } else {
            client['Parties.OpenMedia'] = vi.fn(async ({ itemId }) =>
              itemId === 'trail' && failing
                ? pending.promise
                : photos.find((row) => row.id === itemId)
            )
          }
          render()
          await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
          document.querySelectorAll('.party-tile')[pageEnd ? 2 : 0].click()
          await wait(() => expect(button(p.next)?.disabled).toBe(false))
          button(p.next).focus()
          button(p.next).click()
          if (pageEnd) {
            await wait(() => expect(button(p.next)?.disabled).toBe(true))
            expect(document.activeElement).toBe(button(p.closeViewer))
          } else {
            await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
            expect(document.activeElement).toBe(button(p.next))
          }
          const search = find('.party-library-search input')
          if (leave) {
            search.focus()
          }
          failing = false
          pending.reject({ code: 'unavailable' })
          // A failed page keeps the gallery. A failed file keeps its viewer and the way onward.
          const error = pageEnd
            ? '.party-view-content > [role="alert"]'
            : '.party-stage [role="alert"]'
          await wait(() =>
            expect(find(error)?.textContent).toContain(
              pageEnd ? p.error_unavailable : p.fileUnavailable
            )
          )
          expect(document.querySelectorAll('.party-tile')).toHaveLength(3)
          expect(button(p.next).disabled).toBe(false)
          expect(
            document.activeElement === (leave ? search : button(pageEnd ? p.closeViewer : p.next))
          ).toBe(true)
          const retry = button(p.retry, find(error))
          retry.focus()
          retry.click()
          await wait(() => expect(find(error)).toBeNull())
          await wait(() => expect(button(p.next)?.disabled).toBe(false))
          expect(document.activeElement).toBe(button(p.closeViewer))
          expect(find('.party-inspector h2').textContent).toBe(pageEnd ? 'ridge.jpg' : 'trail.jpg')
        })
    )
  }
}

it.live('scrolls a checkbox clear of newly shown move actions only if they cover it', () =>
  workspace('selection-overlap', async ({ render }) => {
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    const checkbox = find('.party-file-select')
    const scroll = vi.spyOn(checkbox, 'scrollIntoView')
    const original = HTMLDivElement.prototype.getBoundingClientRect
    const bounds = vi
      .spyOn(HTMLDivElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function () {
        return this.matches('.party-move-bar')
          ? new DOMRect(16, 600, 358, 120)
          : original.call(this)
      })
    try {
      const box = vi.spyOn(checkbox, 'getBoundingClientRect')
      box.mockReturnValue(new DOMRect(16, 556, 44, 44))
      checkbox.click()
      await wait(() => expect(find('.party-move-bar')).toBeTruthy())
      expect(
        document.getElementById(
          find('.party-move-bar button:last-child').getAttribute('aria-describedby')
        )?.textContent
      ).toBe(p.moveHint)
      expect(scroll).not.toHaveBeenCalled()
      checkbox.click()
      await wait(() => expect(find('.party-move-bar')).toBeNull())
      box.mockReturnValue(new DOMRect(16, 576, 44, 44))
      checkbox.click()
      await wait(() => expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' }))
      expect(checkbox.checked).toBe(true)
    } finally {
      bounds.mockRestore()
    }
  })
)

it.live('keeps the preview heading and controls inside the pane and above move actions', () =>
  workspace('preview-clearance', async ({ client, render }) => {
    client['Parties.MoveMedia'].mockRejectedValueOnce({ code: 'conflict' })
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    find('.party-file-select').click()
    await wait(() => expect(find('.party-move-bar')).toBeTruthy())
    find('.party-move-bar button:last-child').click()
    await wait(() => expect(find('.party-move-feedback')?.textContent).toBe(p.error_conflict))
    const bar = vi.spyOn(find('.party-move-bar'), 'getBoundingClientRect')
    const pane = vi.spyOn(find('.party-page').parentElement, 'getBoundingClientRect')
    pane.mockReturnValue(new DOMRect(0, 0, 320, 568))
    const original = HTMLDivElement.prototype.getBoundingClientRect
    const bounds = vi
      .spyOn(HTMLDivElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function () {
        return this.matches('.party-viewer-controls')
          ? new DOMRect(16, 278, 288, button(p.fit, this) ? 96 : 44)
          : original.call(this)
      })
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    try {
      const tiles = document.querySelectorAll('.party-tile')
      bar.mockReturnValue(new DOMRect(16, 374, 288, 194))
      tiles[0].click()
      await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
      expect(find('.party-move-feedback')).toBeNull()
      expect(scroll).not.toHaveBeenCalled()
      const opening = Promise.withResolvers()
      client['Parties.OpenMedia'] = vi
        .fn(client['Parties.OpenMedia'])
        .mockReturnValueOnce(opening.promise)
      bar.mockReturnValue(new DOMRect(16, 373, 288, 195))
      tiles[1].click()
      await wait(() => expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'start' }))
      expect(scroll.mock.contexts[0]).toBe(find('.party-selected'))
      const fit = button(p.fit)
      expect(fit.disabled).toBe(true)
      opening.resolve(photos[1])
      await wait(() => expect(fit.disabled).toBe(false))
      expect(scroll).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(button(p.closeViewer))
      expect(find('.party-file-select').checked).toBe(true)
      button(p.clearSelection).click()
      await wait(() => expect(find('.party-move-bar')).toBeNull())
      scroll.mockClear()
      pane.mockReturnValue(new DOMRect(0, 0, 320, 373))
      tiles[2].click()
      await wait(() => expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'start' }))
      expect(scroll.mock.contexts[0]).toBe(find('.party-selected'))
      expect(document.activeElement).toBe(button(p.closeViewer))
    } finally {
      scroll.mockRestore()
      bounds.mockRestore()
      pane.mockRestore()
      bar.mockRestore()
    }
  })
)

it.live('keeps move consequences and the limit visible together at 500 files', () =>
  workspace('move-limit', async ({ render }) => {
    const rows = Array.from({ length: 501 }, (_, id) => ({
      ...photos[0],
      id: String(id),
      path: `/fixture/${id}.jpg`,
      sources: []
    }))
    const onMove = vi.fn()
    const show = (count) =>
      render(
        createElement(PartyGallery, {
          items: rows,
          onOpen: vi.fn(),
          selection: {
            items: rows.slice(0, count),
            busy: false,
            onMove,
            onCheck: (_, checked) => show(count + (checked ? 1 : -1)),
            onClear: () => show(0)
          }
        })
      )
    show(499)
    await wait(() => expect(document.querySelectorAll('.party-file-select')).toHaveLength(501))
    const boxes = document.querySelectorAll('.party-file-select')
    expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(499)
    const move = () => find('.party-move-bar button:last-child')
    const hint = () => document.getElementById(move().getAttribute('aria-describedby')).textContent
    await wait(() => expect(move()?.textContent).toContain('499'))
    expect(hint()).toBe(p.moveHint)
    expect(boxes[500].disabled).toBe(false)
    boxes[499].click()
    await wait(() => expect(move().textContent).toContain('500'))
    expect(hint()).toBe(`${p.moveHint} ${p.moveLimit}`)
    expect(move().disabled).toBe(false)
    expect(boxes[500].disabled).toBe(true)
    expect(boxes[499].disabled).toBe(false)
    move().click()
    expect(onMove).toHaveBeenCalledExactlyOnceWith(move())
    boxes[499].click()
    await wait(() => expect(boxes[500].disabled).toBe(false))
    expect(hint()).toBe(p.moveHint)
  })
)

it.live(
  'names the whole account even with filters closed and blocks the action if its link disappears',
  () =>
    workspace('folder', async ({ client, render }) => {
      render()
      await wait(() => expect(find('.party-filters option[value="one"]')).toBeTruthy())
      const filter = find('.party-filters select')
      filter.value = 'one'
      filter.dispatchEvent(new Event('change', { bubbles: true }))
      await wait(() => expect(button(p.moveAccount)?.disabled).toBe(false))
      const kind = find('.party-filters option[value="image"]').closest('select')
      kind.value = 'image'
      kind.dispatchEvent(new Event('change', { bubbles: true }))
      await wait(() =>
        expect(client['Parties.Library']).toHaveBeenLastCalledWith({
          partyId: 'folder',
          accountId: 'one',
          kind: 'image',
          limit: 48
        })
      )
      expect(find('.party-file-select:checked')).toBeNull()
      expect(find('.party-filter-toggle').getAttribute('aria-expanded')).toBe('false')
      const description = document.getElementById(
        button(p.moveAccount).getAttribute('aria-describedby')
      )
      expect(description.textContent).toContain('Instagram · publisher')
      expect(description.textContent).toContain(p.moveAccountHint)
      expect(description.textContent).toContain('Moves all available files')
      expect(description.textContent).toContain('outside your filters')
      expect(description.textContent).toContain('Images get new names')
      expect(description.textContent).toContain('Future downloads use this folder')
      client['Parties.Profiles'] = async () => page([])
      button(p.moveAccount).click()
      await wait(() =>
        expect(client['Parties.MoveMedia']).toHaveBeenCalledExactlyOnceWith({
          partyId: 'folder',
          scope: { accountId: 'one' }
        })
      )
      await wait(() => expect(description.textContent).toContain(p.accountUnavailable))
      expect(button(p.moveAccount).matches(':disabled, [aria-disabled="true"]')).toBe(true)
    })
)

it.live(
  'resets filters, zero results and selected versions, then retains focus through a post scope change',
  () =>
    workspace('filter', async ({ client, render }) => {
      render()
      await wait(() => expect(find('.party-file-select')).toBeTruthy())
      find('.party-file-select').click()
      await wait(() => expect(find('.party-move-bar')).toBeTruthy())
      find('.party-filter-toggle').click()
      find('.party-library-checks input').click()
      await wait(() =>
        expect(find('.party-empty')?.textContent).toContain(en.partySocial.noMediaMatches)
      )
      expect(find('.party-gallery-heading .party-count').textContent.trim()).toBe('0')
      expect(find('.party-move-bar')).toBeNull()
      expect(find('.party-filter-toggle').textContent).toContain('1')
      button(p.clearFilters).click()
      await wait(() => expect(find('.party-file-select')?.checked).toBe(false))
      expect(document.activeElement).toBe(find('.party-library-search input'))
      expect(client['Parties.Library']).toHaveBeenLastCalledWith({ partyId: 'filter', limit: 48 })
      button(p.mapped).click()
      await wait(() => expect(find('.party-post-filters .party-check')).toBeTruthy())
      expect(find('.party-post-filters .party-check').textContent).toContain(
        'Hide fully saved posts'
      )
      find('.party-post-filters input').click()
      await wait(() =>
        expect(client['Parties.Mapped']).toHaveBeenLastCalledWith({
          partyId: 'filter',
          missing: true,
          limit: 48
        })
      )
      const account = find('.party-post-filters select')
      account.focus()
      account.value = 'one'
      account.dispatchEvent(new Event('change', { bubbles: true }))
      await wait(() =>
        expect(client['Parties.Mapped']).toHaveBeenLastCalledWith({
          partyId: 'filter',
          accountId: 'one',
          limit: 48
        })
      )
      await wait(() => expect(document.activeElement).toBe(find('.party-post-filters select')))
      expect(find('.party-post-filters input').checked).toBe(false)
    })
)

it.live('describes the specific correction shown by the undo preview', () =>
  workspace('correction', async ({ client, render }) => {
    const a = en.partyAccounts
    const owner = {
      ...(await client['Parties.Get']()),
      undoId: 'prior-transfer',
      undoes: { action: 'retire', site: 'instagram', account: 'publisher' }
    }
    client['Parties.Get'] = async () => owner
    // The undo of a merge lists the merged account under each of its addresses.
    const warnings = vi.spyOn(console, 'error')
    client['Parties.PreviewAccounts'] = vi.fn(async () => ({
      rows: ['one', 'two'].map((name) => ({
        ...source,
        url: `https://www.instagram.com/${name}/`,
        owner,
        accountId: 'one',
        state: 'claimed'
      })),
      changes: 1,
      files: 1,
      posts: 0,
      lost: 1,
      gained: 0,
      existing: 0,
      retainedByAccount: 0,
      retainedByAppearance: 0,
      uncertain: 0,
      revision: 1,
      token: 'preview'
    }))
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(a.undo)?.disabled).toBe(false))
    // The button takes back the last recorded change, which need not be the last thing done here.
    const undoes = document.getElementById(button(a.undo).getAttribute('aria-describedby'))
    expect(undoes.textContent.replaceAll(/[\u2068\u2069]/g, '')).toBe(
      `${a.retire} · publisher on Instagram`
    )
    button(a.undo).click()
    await wait(() => expect(find('.party-account-impact')).toBeTruthy())
    const preview = find('.party-account-impact').closest('section')
    expect(preview.textContent).toContain('publisher on Instagram')
    expect(preview.textContent).toContain('This undoes the account change shown above.')
    expect(client['Parties.PreviewAccounts']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'correction',
      action: 'undo',
      undoId: 'prior-transfer'
    })
    expect(preview.querySelectorAll('.party-account-list > li')).toHaveLength(2)
    expect(warnings.mock.calls.filter(([text]) => String(text).includes('same key'))).toEqual([])
    warnings.mockRestore()
  })
)

it.live('puts the way back first and the unlink last, marked as a removal', () =>
  workspace('unlink', async ({ client, render }) => {
    const a = en.partyAccounts
    const owner = await client['Parties.Get']()
    client['Parties.PreviewAccounts'] = async () => ({
      rows: [{ ...source, owner, accountId: 'one', state: 'claimed' }],
      changes: 1,
      files: 3,
      posts: 0,
      lost: 3,
      gained: 0,
      existing: 0,
      retainedByAccount: 0,
      retainedByAppearance: 0,
      uncertain: 0,
      revision: 1,
      token: 'preview'
    })
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await openAccount()
    const copy = en.partyAccountActions
    button(copy.remove).click()
    await wait(() => expect(button(copy.removeConfirm)).toBeTruthy())
    const actions = [...button(copy.removeConfirm).parentElement.children]
    expect(actions.map((node) => node.textContent)).toEqual([a.cancelPreview, copy.removeConfirm])
    expect(actions[1].className).toContain('bg-destructive')
    const impact = find('.party-account-impact').textContent
    expect(impact).toContain('Files leaving Northline · 3')
    expect(impact).toContain(copy.removeDisk)
    // Back returns to the account and saves nothing.
    actions[0].click()
    await wait(() => expect(button(copy.remove)).toBeTruthy())
    expect(client['Parties.ApplyAccounts']).toBeUndefined()
  })
)

it.live('shows the empty saved list when only historical profiles match', () =>
  workspace('saved-former', async ({ client, render }) => {
    client['Parties.Profiles'] = async ({ partyId }) =>
      page(partyId ? [] : [{ ...source, accountId: 'old', standing: 'historical', owner: guest }])
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(en.partyAccountActions.linkAccount)).toBeTruthy())
    button(en.partyAccountActions.linkAccount).click()
    await wait(() =>
      expect(find('[role="dialog"]').textContent).toContain(en.partyAccounts.noSaved)
    )
  })
)

it.live('selects a saved profile from anywhere in its row', () =>
  workspace('saved', async ({ client, render }) => {
    const url = (name) => `https://www.instagram.com/${name}/`
    const row = (account, owner) => ({
      ...source,
      account,
      accountId: account,
      owner,
      standing: 'live',
      url: url(account),
      state: owner ? 'claimed' : 'unclaimed',
      files: 1,
      posts: 1
    })
    client['Parties.Profiles'] = async ({ partyId }) =>
      page(partyId ? [] : [row('free', null), row('held', guest)])
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(en.partyAccountActions.linkAccount)).toBeTruthy())
    button(en.partyAccountActions.linkAccount).click()
    const dialog = find('[role="dialog"]')
    const rows = () => dialog.querySelectorAll('.party-account-list > li')
    await wait(() => expect(rows()).toHaveLength(2))
    const [free, held] = rows()
    const address = [...free.querySelectorAll('bdi')].find(
      (node) => node.textContent === url('free')
    )
    address.click()
    await wait(() => expect(free.querySelector('input').checked).toBe(true))
    expect(dialog.querySelector('textarea').value).toBe(url('free'))
    address.click()
    await wait(() => expect(free.querySelector('input').checked).toBe(false))
    // The other party keeps its profile. Only the transfer button changes that.
    held.querySelector('bdi').click()
    expect(held.querySelector('input').checked).toBe(false)
    expect(button(en.partyAccounts.previewTransfer, held)).toBeTruthy()
    expect(dialog.querySelector('textarea').value).toBe('')
  })
)

it.live('returns the lost focus to its control or the next one, never against a choice', () =>
  workspace('guard', async ({ render }) => {
    const show = (rows, { disabled = false, title = 'Files' } = {}) =>
      render(
        createElement(
          'div',
          { ref: guardFocus, 'data-region': '' },
          createElement('h2', null, title),
          createElement(
            'ul',
            null,
            rows.map((row) =>
              createElement(
                'li',
                { key: row },
                createElement('button', { disabled, type: 'button' }, row)
              )
            )
          ),
          createElement('button', { type: 'button' }, 'Outside the list')
        )
      )
    const focused = () => document.activeElement
    // Longer than the guard waits before it acts.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 80))
    show(['a', 'b', 'c'])
    await wait(() => expect(button('b')).toBeTruthy())
    const b = button('b')
    b.focus()
    show(['a', 'b', 'c'], { disabled: true })
    await wait(() => expect(b.disabled).toBe(true))
    // A browser lets go of a disabled control. This DOM cannot blur one, so do it in between.
    b.disabled = false
    b.blur()
    b.disabled = true
    await settle()
    expect(focused() === document.body).toBe(true)
    show(['a', 'b', 'c'])
    await wait(() => expect(focused() === b).toBe(true))
    show(['a', 'c'])
    await wait(() => expect(focused() === button('c')).toBe(true))
    show(['a'])
    await wait(() => expect(focused() === button('a')).toBe(true))
    show([])
    await wait(() => expect(focused() === find('[data-region] h2')).toBe(true))
    expect(focused().getAttribute('tabindex')).toBe('-1')
    // The pressed control gives way to new rows. The first new row takes its place.
    show(['a', 'more'])
    await wait(() => expect(button('more')).toBeTruthy())
    button('more').focus()
    show(['a', 'b', 'c'])
    await wait(() => expect(focused() === button('b')).toBe(true))
    // Another control was chosen while this one could not hold the focus.
    show(['a', 'b', 'c'], { disabled: true })
    await wait(() => expect(button('b').disabled).toBe(true))
    button('Outside the list').focus()
    show(['a', 'b', 'c'])
    await settle()
    expect(focused() === button('Outside the list')).toBe(true)
    // A press on an empty place lets go of the focus on purpose.
    button('b').focus()
    button('b').blur()
    await settle()
    show(['a', 'c'])
    await settle()
    expect(focused() === document.body).toBe(true)
    // A tooltip can close while its control loses the focus. The control must not take it back.
    const change = () => document.body.append(document.createElement('span'))
    button('a').addEventListener('blur', change)
    button('a').focus()
    button('a').blur()
    await settle()
    expect(focused() === document.body).toBe(true)
    // A browser has no focus for a moment between two controls. Here that moment is long enough to act in.
    const announce = (event) =>
      Object.defineProperty(event, 'relatedTarget', { value: button('c') })
    button('a').focus()
    globalThis.addEventListener('focusout', announce, { capture: true, once: true })
    button('a').blur()
    await Promise.resolve()
    expect(focused() === document.body).toBe(true)
    button('c').focus()
    await settle()
    expect(focused() === button('c')).toBe(true)
  })
)

it.live('moves from Load more on the last page to the first new file', () =>
  workspace('last-page', async ({ client, render }) => {
    client['Parties.Library'].mockImplementation(async ({ cursor }) =>
      cursor ? page(photos.slice(2)) : { ...page(photos.slice(0, 2)), next: 'second' }
    )
    render()
    await wait(() => expect(button(p.loadMore)?.disabled).toBe(false))
    button(p.loadMore).focus()
    button(p.loadMore).click()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
    const added = find('.party-gallery li:nth-child(3)')
    await wait(() => expect(added.contains(document.activeElement)).toBe(true))
  })
)

it.live('moves to the next hidden file after Show again and to the heading after the last', () =>
  workspace('hidden-files', async ({ client, render }) => {
    let rows = photos.slice(0, 2)
    let revision = 1
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    const owner = await client['Parties.Get']()
    client['Parties.Get'] = async () => ({ ...owner, excluded: 2 })
    client['Parties.Exclusions'] = async () => page(rows, revision)
    client['Parties.SetExcluded'] = async ({ itemId }) => {
      rows = rows.filter((row) => row.id !== itemId)
      revision += 1
      return { revision }
    }
    render()
    await wait(() => expect(find('.party-secondary-files button')).toBeTruthy())
    find('.party-secondary-files button').click()
    const restore = () => button(p.restoreItem)
    await wait(() => expect(restore()?.disabled).toBe(false))
    const second = document.querySelectorAll('.party-settings-list button')[1]
    restore().focus()
    restore().click()
    await wait(() => expect(document.querySelectorAll('.party-settings-list li')).toHaveLength(1))
    await wait(() => expect(document.activeElement === second && !second.disabled).toBe(true))
    second.click()
    await wait(() => expect(restore()).toBeUndefined())
    await wait(() => expect(document.activeElement?.matches('h1, h2, h3')).toBe(true))
  })
)

it.live('returns to Forget from library after cancelling the dialog', () =>
  workspace('forget-return', async ({ client, render }) => {
    removableFiles(client)
    render()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    find('.party-tile').click()
    await wait(() => expect(button(p.forget)?.disabled).toBe(false))
    const forget = button(p.forget)
    forget.focus()
    forget.click()
    await wait(() => expect(button(p.cancel)?.disabled).toBe(false))
    button(p.cancel).focus()
    // The next key can come before the next frame.
    const frames = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(0)
    try {
      button(p.cancel).click()
      await wait(() => expect(find('[role="dialog"]')).toBeNull())
      expect(document.activeElement === button(p.forget)).toBe(true)
    } finally {
      frames.mockRestore()
    }
  })
)

it.live('moves to the next ignored file after its scans are allowed again', () =>
  workspace('ignored', async ({ client, render }) => {
    let rows = ['b215a389', 'a903bc43'].map((prefix) => ({ id: prefix, prefix }))
    let revision = 1
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.ListIgnores'] = async () => page(rows, revision)
    client['Parties.ClearIgnore'] = async ({ id }) => {
      rows = rows.filter((row) => row.id !== id)
      revision += 1
      return { revision }
    }
    render()
    await wait(() => expect(button(p.maintenance)).toBeTruthy())
    button(p.maintenance).click()
    await wait(() => expect(button(p.clearIgnore)?.disabled).toBe(false))
    button(p.clearIgnore).click()
    await wait(() => expect(button(p.confirmClearIgnore)).toBeTruthy())
    button(p.confirmClearIgnore).focus()
    button(p.confirmClearIgnore).click()
    await wait(() => expect(document.querySelectorAll('.party-settings-list li')).toHaveLength(1))
    await wait(() => expect(document.activeElement === button(p.clearIgnore)).toBe(true))
  })
)

it.live('says an error once in library maintenance and offers its retry there', () =>
  workspace('maintenance-error', async ({ client, render }) => {
    client['Parties.Status'] = async () => Promise.reject({ code: 'cleanup' })
    client['Parties.ListIgnores'] = vi.fn(async () => Promise.reject({ code: 'cleanup' }))
    render()
    await wait(() => expect(button(p.maintenance)).toBeTruthy())
    button(p.maintenance).click()
    const alerts = () => document.querySelectorAll('[role="dialog"] [role="alert"]')
    await wait(() => expect(button(p.retry, find('[role="dialog"]'))).toBeTruthy())
    expect(alerts()).toHaveLength(1)
    expect(alerts()[0].textContent).toContain(p.error_cleanup)
    const reads = client['Parties.ListIgnores'].mock.calls.length
    button(p.retry, alerts()[0]).click()
    await wait(() => expect(client['Parties.ListIgnores'].mock.calls.length).toBeGreaterThan(reads))
  })
)

it.live('keeps Hide fully saved posts while other tabs are open', () =>
  workspace('keep-missing', async ({ client, render }) => {
    render()
    const tab = (view) => button(p[view], find('.party-tabs'))
    await wait(() => expect(tab('mapped')).toBeTruthy())
    tab('mapped').click()
    const choice = () => find('.party-post-filters input[type="checkbox"]')
    await wait(() => expect(choice()).toBeTruthy())
    choice().click()
    await wait(() => expect(choice().checked).toBe(true))
    tab('library').click()
    await wait(() => expect(choice()).toBeNull())
    client['Parties.Mapped'].mockClear()
    tab('mapped').click()
    await wait(() => expect(choice()?.checked).toBe(true))
    await wait(() =>
      expect(client['Parties.Mapped']).toHaveBeenLastCalledWith(
        expect.objectContaining({ missing: true })
      )
    )
  })
)

it.live('returns to the exact recovery control after cancelling an inline confirmation', () =>
  workspace('maintenance', async ({ client, render }) => {
    client['Parties.ListIgnores'] = async () =>
      page([
        { id: 'first', prefix: 'b215a389' },
        { id: 'second', prefix: 'a903bc43' }
      ])
    render()
    await wait(() => expect(button(p.maintenance)).toBeTruthy())
    button(p.maintenance).click()
    await wait(() => expect(find('.party-settings-list li:nth-child(2) button')).toBeTruthy())
    for (const control of [
      button(p.restoreBackup),
      find('.party-settings-list li:nth-child(2) button')
    ]) {
      control.focus()
      control.click()
      await wait(() => expect(control.getAttribute('aria-expanded')).toBe('true'))
      const cancel = button(p.cancel, find('.party-maintenance-confirm'))
      cancel.focus()
      cancel.click()
      await wait(() => expect(find('.party-maintenance-confirm')).toBeNull())
      expect(control.getAttribute('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(control)
    }
  })
)

it.live('only explains a filter change when a refreshed, editable owner verdict confirms it', () =>
  workspace('review-filter', async ({ client, render }) => {
    const owner = await client['Parties.Get']()
    const newer = Array.from({ length: 48 }, (_, index) => ({
      ...photos[1],
      id: `new-${index}`,
      path: `/fixture/${index}.jpg`
    }))
    let revision = 1
    let pinned = photos[0]
    let guestVerdict = 'unjudged'
    let unavailable = false
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.Refresh'] = async () => {
      revision += 1
      return { revision, pending: 0 }
    }
    client['Parties.Profiles'] = async () => page([], revision)
    client['Parties.Appearances'] = async ({ verdict, limit, cursor }) => {
      const rows = revision === 1 ? [...newer.slice(1), pinned] : [...newer, pinned]
      const matches = rows.filter((row) => !verdict || verdict === row.verdict)
      const start = cursor ? Number(cursor) : 0
      return {
        ...page(matches.slice(start, start + limit), revision),
        total: matches.length,
        next: matches.length > start + limit ? String(start + limit) : null
      }
    }
    client['Parties.OpenMedia'] = async ({ itemId }) => {
      if (unavailable) {
        throw new Error('Unavailable')
      }
      return itemId === pinned.id ? pinned : newer.find((item) => item.id === itemId)
    }
    client['Parties.Details'] = async ({ section }) =>
      page(
        section === 'parties'
          ? [
              { party: owner, verdict: pinned.verdict, version: 1 },
              { party: guest, verdict: guestVerdict, version: 2 }
            ]
          : [],
        revision
      )
    client['Parties.Find'] = async () => page([owner, guest], revision)
    client['Parties.Judge'].mockImplementation(async ({ targetId, verdict }) => {
      if (targetId === guest.id) {
        guestVerdict = verdict
      } else {
        pinned = { ...pinned, verdict }
      }
      revision += 1
      return { revision }
    })
    render()
    await wait(() => expect(button(p.appearances)).toBeTruthy())
    button(p.appearances).click()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(48))
    const filter = find('.party-filters fieldset button:nth-child(2)')
    expect(filter.textContent).toContain(p.verdict_unjudged)
    filter.click()
    await wait(() => expect(filter.getAttribute('aria-pressed')).toBe('true'))
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(48))
    document.querySelectorAll('.party-tile')[47].click()
    await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('lake.jpg'))
    button(p.refresh).click()
    await wait(() =>
      expect(find('.party-gallery-heading .party-count')?.textContent.trim()).toBe('49')
    )
    expect(find('.party-tile[aria-pressed="true"]')).toBeNull()
    expect(find('.party-inspector h2').textContent).toBe('lake.jpg')
    const appear = () => button(p.verdict_appears, find('.party-appearance'))
    await wait(() => expect(appear().disabled).toBe(false))
    expect(document.body.textContent).not.toContain(p.reviewedOutsideFilter)
    const choose = async (name) => {
      button(p.changeTarget).click()
      const row = () =>
        [...document.querySelectorAll('.party-target-results button')].find((option) =>
          option.textContent.includes(name)
        )
      await wait(() => expect(row()).toBeTruthy())
      row().click()
      await wait(() => expect(find('.party-question')?.textContent).toContain(name))
      await wait(() => expect(appear().disabled).toBe(false))
    }
    await choose(guest.name)
    appear().click()
    await wait(() => expect(appear().getAttribute('aria-pressed')).toBe('true'))
    expect(document.body.textContent).not.toContain(p.reviewedOutsideFilter)
    await choose(owner.name)
    appear().click()
    await wait(() => expect(document.body.textContent).toContain(p.reviewedOutsideFilter))
    expect(find('.party-inspector h2').textContent).toBe('lake.jpg')
    unavailable = true
    button(p.refresh).click()
    await wait(() => expect(find('.party-stage [role="alert"]')).toBeTruthy())
    expect(appear().disabled).toBe(true)
    expect(document.body.textContent).not.toContain(p.reviewedOutsideFilter)
  })
)

it.live('gives the appearance as the reason only for a file the party does not hold itself', () =>
  workspace('appearance-origin', async ({ client, render }) => {
    const rows = photos.map((photo, index) => ({
      ...photo,
      verdict: 'appears',
      direct: index === 1,
      linked: false
    }))
    client['Parties.Library'].mockResolvedValue(page(rows))
    client['Parties.OpenMedia'] = async ({ itemId }) => rows.find(({ id }) => id === itemId)
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
    expect(
      [...document.querySelectorAll('.party-tile-label')].map(({ textContent }) =>
        textContent.includes(p.appearanceOrigin)
      )
    ).toEqual([true, false, true])
    document.querySelector('.party-tile').click()
    await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('lake.jpg'))
    expect(find('.party-inspector').textContent).toContain(p.appearanceOrigin)
    expect(find('.party-origin').textContent).toContain('publisher')
    await wait(() => expect(button(p.next).disabled).toBe(false))
    button(p.next).click()
    await wait(() => expect(find('.party-inspector h2').textContent).toBe('trail.jpg'))
    expect(find('.party-inspector').textContent).not.toContain(p.appearanceOrigin)
  })
)

for (const posts of [false, true]) {
  it.live(`confirms consecutive unavailable file removals in ${posts ? 'Posts' : 'Library'}`, () =>
    workspace(`unavailable-${posts}`, async ({ client, render }) => {
      const owner = await client['Parties.Get']()
      const remove = removableFiles(client, photos.slice(2))
      const missing = photos.slice(0, 2)
      client['Parties.Get'] = async () => ({ ...owner, unavailable: missing.length })
      client['Parties.Unavailable'] = async () => page(missing, 3)
      client['Parties.Mapped'].mockResolvedValue(page([], 3))
      client['Parties.Forget'].mockImplementation(async ({ token }) => {
        missing.shift()
        return remove(token.slice('preview-'.length))
      })
      render()
      await wait(() => expect(find('.party-secondary-files button')).toBeTruthy())
      if (posts) {
        button(p.mapped).click()
        await wait(() => expect(find('.party-post-filters')).toBeTruthy())
      }
      for (const photo of photos.slice(0, 2)) {
        const open = find('.party-secondary-files button')
        expect(open.textContent).toContain(p.unavailableFiles)
        open.focus()
        open.click()
        await wait(() => expect(button(p.forget)?.disabled).toBe(false))
        button(p.forget).click()
        await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
        button(p.confirmForget).focus()
        button(p.confirmForget).click()
        await wait(() => expect(find('[role="dialog"]')).toBeNull())
        expect(client['Parties.Forget']).toHaveBeenLastCalledWith({ token: `preview-${photo.id}` })
        const result = find('.party-removal-feedback')
        expect(result?.textContent).toBe(p.forgot)
        expect(document.activeElement === result).toBe(true)
      }
      if (!posts) {
        const search = find('.party-library-search input')
        search.focus()
        input(search, 'r')
        await wait(() => expect(find('.party-removal-feedback')).toBeNull())
        expect(document.activeElement).toBe(search)
      }
    })
  )
}

it.live('returns to the question when Escape closes the subject picker during a save', () =>
  workspace('busy-picker', async ({ client, render }) => {
    const save = Promise.withResolvers()
    client['Parties.Judge'].mockReturnValueOnce(save.promise)
    render()
    await wait(() => expect(button(p.appearances)).toBeTruthy())
    button(p.appearances).click()
    await wait(() => expect(button(p.changeTarget)).toBeTruthy())
    button(p.changeTarget).click()
    await wait(() => expect(find('.party-target-picker input')).toBeTruthy())
    const appear = button(p.verdict_appears, find('.party-appearance'))
    await wait(() => expect(appear.disabled).toBe(false))
    appear.click()
    await wait(() => expect(button(p.changeTarget).disabled).toBe(true))
    const field = find('.party-target-picker input')
    field.focus()
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wait(() => expect(find('.party-target-picker')).toBeNull())
    expect(document.activeElement === find('.party-question')).toBe(true)
    save.resolve({ revision: 2 })
    await wait(() => expect(button(p.changeTarget).disabled).toBe(false))
    expect(document.activeElement).toBe(find('.party-question'))
  })
)

/** Open Appearances and answer with the keyboard. `first` is the answer the file starts with. */
const answering = (first, check) =>
  workspace(`answer-focus-${first}`, async ({ client, render }) => {
    const owner = await client['Parties.Get']()
    let revision = 2
    let verdict = first
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.Appearances'] = async () => page(photos, revision)
    client['Parties.Details'] = async ({ section }) =>
      page(section === 'parties' ? [{ party: owner, verdict, version: revision }] : [], revision)
    let save
    client['Parties.Judge'].mockImplementation(async (request) => {
      await save.promise
      verdict = request.verdict
      revision += 1
      return { revision }
    })
    render()
    await wait(() => expect(button(p.appearances)).toBeTruthy())
    button(p.appearances).click()
    await wait(() => expect(find('.party-appearance')).toBeTruthy())
    const answer = (label) => button(label, find('.party-appearance'))
    const choose = async (label) => {
      save = Promise.withResolvers()
      const control = answer(label)
      await wait(() => expect(control.disabled).toBe(false))
      control.focus()
      control.click()
      await wait(() => expect(control.disabled).toBe(true))
      // Chrome drops the focus of a disabled control. The test page keeps it and refuses to blur it.
      if (document.activeElement === control) {
        control.disabled = false
        control.blur()
        control.disabled = true
        expect(document.activeElement === document.body).toBe(true)
      }
      save.resolve()
    }
    await check({ answer, choose })
  })

it.live('keeps the keyboard on an answer while it is saved', () =>
  answering('unjudged', async ({ answer, choose }) => {
    await choose(p.verdict_appears)
    await wait(() =>
      expect(document.body.textContent).toContain('Confirmed that Northline appears.')
    )
    await wait(() => expect(document.activeElement === answer(p.verdict_appears)).toBe(true))
  })
)

it.live('moves the keyboard to the question when an answer is cleared', () =>
  answering('appears', async ({ answer, choose }) => {
    await choose(p.clearAnswer)
    await wait(() => expect(answer(p.verdict_appears).disabled).toBe(false))
    // Nothing is left to clear, so this button stays disabled.
    expect(answer(p.clearAnswer).disabled).toBe(true)
    expect(document.activeElement === find('.party-question')).toBe(true)
  })
)

it.live('keeps guest answers current while reference, cover and hide actions name the owner', () =>
  workspace('owner', async ({ client, render }) => {
    let revision = 1
    let guestAnswer = { party: guest, verdict: 'absent', version: 4 }
    let current = photos[0]
    let visible = photos
    const status = () => ({ revision, pending: 0 })
    client['Parties.Status'] = async () => status()
    client['Parties.Profiles'] = async () => page([], revision)
    client['Parties.Library'].mockImplementation(async () => page(visible, revision))
    client['Parties.Appearances'] = async (query) =>
      page(!query.verdict || query.verdict === 'unjudged' ? visible : [], revision)
    client['Parties.OpenMedia'] = async () => current
    client['Parties.Details'] = async ({ section }) =>
      page(section === 'parties' ? [guestAnswer] : [], revision)
    client['Parties.Judge'].mockImplementation(async ({ verdict }) => {
      guestAnswer = { party: guest, verdict, version: guestAnswer.version + 1 }
      revision += 1
      return { revision }
    })
    client['Parties.Refresh'] = async () => {
      guestAnswer = { party: guest, verdict: 'absent', version: 6 }
      revision += 1
      return status()
    }
    client['Parties.SetReference'] = vi.fn(async ({ action }) => {
      current = { ...current, reference: true, cover: action === 'cover' }
      revision += 1
      return { revision }
    })
    client['Parties.SetExcluded'] = vi.fn(async ({ itemId }) => {
      visible = visible.filter((item) => item.id !== itemId)
      revision += 1
      return { revision }
    })
    render()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    find('.party-tile').click()
    await wait(() => expect(button(p.reviewAppearances)).toBeTruthy())
    button(p.reviewAppearances).click()
    await wait(() =>
      expect(document.activeElement?.textContent).toBe('Is Northline in this image?')
    )
    for (const selector of ['.party-target-picker input', '.party-target-results button']) {
      button(p.changeTarget).click()
      await wait(() => expect(document.activeElement).toBe(find('.party-target-picker input')))
      await wait(() => expect(find(selector)).toBeTruthy())
      find(selector).focus()
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      )
      await wait(() => expect(find('.party-target-picker')).toBeNull())
      expect(document.activeElement).toBe(button(p.changeTarget))
      expect(find('.party-question').textContent).toBe('Is Northline in this image?')
    }
    button(p.changeTarget).click()
    await wait(() => expect(find('.party-target-results button')).toBeTruthy())
    find('.party-target-results button').click()
    const group = find('.party-appearance fieldset[aria-labelledby]')
    await wait(() =>
      expect(button(p.verdict_absent, group).getAttribute('aria-pressed')).toBe('true')
    )
    expect(document.getElementById(group.getAttribute('aria-labelledby')).textContent).toBe(
      'Is Rei in this image?'
    )
    expect(find('.party-heading h1').textContent).toBe('Northline')
    expect(find('.party-origin').textContent).toContain('publisher')
    for (const [action, heading] of [
      [p.addReference, p.references],
      [p.setCover, p.references],
      [p.exclude, p.visibility]
    ]) {
      const description = document.getElementById(button(action).getAttribute('aria-describedby'))
      expect(description?.textContent).toBe(`${heading} · Northline`)
    }
    expect(client['Parties.Judge']).not.toHaveBeenCalled()
    button(p.verdict_appears, group).click()
    await wait(() =>
      expect(client['Parties.Judge']).toHaveBeenCalledWith({
        partyId: 'owner',
        itemId: 'lake',
        version: 7,
        targetId: 'guest',
        verdict: 'appears',
        expected: 'absent',
        expectedVersion: 4
      })
    )
    await wait(() =>
      expect(find('.party-appearance [role="status"]')?.textContent).toBe(
        p.saved_appears.replace('{{name}}', 'Rei')
      )
    )
    expect(button(p.verdict_appears, group).getAttribute('aria-pressed')).toBe('true')
    const verdict = () => find('.party-appearance > p.party-muted')?.textContent
    expect(verdict()).toBe(p.verdict_appears)
    button(p.refresh).click()
    await wait(() => expect(verdict()).toBe(p.verdict_absent))
    expect(find('.party-appearance [role="status"]')).toBeNull()
    expect(button(p.verdict_absent, group).getAttribute('aria-pressed')).toBe('true')
    expect(button(p.verdict_appears, group).getAttribute('aria-pressed')).toBe('false')
    await wait(() => expect(button(p.verdict_appears, group).disabled).toBe(false))
    button(p.verdict_appears, group).click()
    await wait(() => expect(verdict()).toBe(p.verdict_appears))
    expect(client['Parties.Judge']).toHaveBeenLastCalledWith({
      partyId: 'owner',
      itemId: 'lake',
      version: 7,
      targetId: 'guest',
      verdict: 'appears',
      expected: 'absent',
      expectedVersion: 6
    })
    for (const [label, action, changed] of [
      [p.addReference, 'add', p.removeReference],
      [p.setCover, 'cover', p.clearCover]
    ]) {
      await wait(() => expect(button(label)?.disabled).toBe(false))
      button(label).click()
      await wait(() => expect(button(changed)?.disabled).toBe(false))
      expect(client['Parties.SetReference']).toHaveBeenLastCalledWith({
        partyId: 'owner',
        itemId: 'lake',
        version: 7,
        action
      })
      expect(find('.party-inspector [role="status"]')?.textContent).toBe(p.referenceSaved)
      await wait(() => expect(verdict()).toBe(p.verdict_appears))
    }
    const frame = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 1)
    try {
      button(p.exclude).click()
      await wait(() => expect(find('.party-viewer')).toBeNull())
      const message = find('.party-removal-feedback[role="status"]')
      expect(document.activeElement === message).toBe(true)
    } finally {
      frame.mockRestore()
    }
    expect(client['Parties.SetExcluded']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'owner',
      itemId: 'lake',
      version: 7,
      excluded: true
    })
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(2))
    expect(find('.party-gallery').textContent).not.toContain('lake.jpg')
    expect(find('.party-view-content > [role="alert"]')).toBeNull()
    const confirmation = find('.party-removal-feedback[role="status"]')
    expect(confirmation.textContent).toBe(p.excludedNotice.replace('{{name}}', 'Northline'))
    await wait(() => expect(document.activeElement).toBe(confirmation))
  })
)

it.live(
  'withdraws the forget decision when the preview expires and uses only the rechecked token',
  () =>
    workspace('forget', async ({ client, render }) => {
      const preview = (revision) => ({
        ...page([], revision),
        partial: true,
        token: `token-${revision}`,
        copies: 1,
        sources: 1,
        parties: 2,
        judgments: 0,
        references: 0
      })
      client['Parties.PreviewForget'] = vi
        .fn()
        .mockResolvedValueOnce(preview(1))
        .mockResolvedValueOnce(preview(2))
      client['Parties.Forget'] = vi.fn(async () => ({ revision: 3 }))
      const onForgot = vi.fn()
      const show = (revision) =>
        render(
          createElement(ForgetPartyItem, {
            partyId: 'forget',
            item: photos[0],
            revision,
            close: vi.fn(),
            onForgot
          })
        )
      show(1)
      await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
      expect(find('.party-impact').textContent).toContain(p.forgetStays)
      expect(document.body.textContent.split(p.forgetGaps).length - 1).toBe(1)
      expect(
        [...document.querySelectorAll('.party-metrics dd')].map((node) => node.textContent)
      ).toEqual(['1', '1', '2', '0', '0'])
      show(2)
      await wait(() => expect(button(p.confirmForget)?.disabled).toBe(true))
      expect(find('.party-impact')).toBeNull()
      expect(client['Parties.Forget']).not.toHaveBeenCalled()
      button(p.retry).click()
      await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
      button(p.confirmForget).click()
      await wait(() => expect(onForgot).toHaveBeenCalledWith(3))
      expect(client['Parties.Forget']).toHaveBeenCalledExactlyOnceWith({ token: 'token-2' })
    })
)

const folderSummary = (scope = document) => scope.querySelector('.party-folder summary')

it.live('chooses, moves into and clears the download folder of a party', () =>
  workspace('folder', async ({ client, render }) => {
    const copy = en.partyFolders
    const chosen = '/fixture/northline'
    let saved = { partyId: 'folder', ...folders }
    client['Parties.Folders'].mockImplementation(async () => saved)
    client['Parties.SetFolder'] = vi.fn(async ({ action, moveExisting }) => {
      saved = { ...saved, directory: action === 'choose' ? chosen : null }
      return {
        folders: saved,
        ...(moveExisting ? { moved: 3, kept: 2 } : { moved: 0 }),
        cancelled: false
      }
    })
    render()
    await wait(() => expect(folderSummary()?.textContent).toContain(copy.general))
    const control = find('.party-folder')
    expect(control.textContent).toContain(folders.general)
    expect(button(copy.useGeneral, control)).toBeUndefined()
    button(copy.choose, control).click()
    await wait(() => expect(folderSummary().textContent).toContain(chosen))
    expect(client['Parties.SetFolder']).toHaveBeenLastCalledWith({
      partyId: 'folder',
      action: 'choose',
      moveExisting: false
    })
    expect(control.querySelector('[role="status"]').textContent).toBe(copy.saved)
    const reads = client['Parties.Library'].mock.calls.length
    control.querySelector('input[type="checkbox"]').click()
    button(copy.choose, control).click()
    await wait(() =>
      expect(control.querySelector('[role="status"]')?.textContent).toBe(
        `${p.moveDone.replace('{{count}}', '3')} ${copy.kept.replace('{{count}}', '2')}`
      )
    )
    expect(client['Parties.SetFolder'].mock.calls[1][0].moveExisting).toBe(true)
    await wait(() => expect(client['Parties.Library'].mock.calls.length).toBeGreaterThan(reads))
    button(copy.useGeneral, control).click()
    await wait(() => expect(folderSummary().textContent).toContain(copy.general))
    expect(client['Parties.SetFolder']).toHaveBeenLastCalledWith({
      partyId: 'folder',
      action: 'clear'
    })
    expect(control.querySelector('[role="status"]').textContent).toBe(copy.cleared)
    // An agent can set a folder while this stays open. The old notice would deny it.
    saved = { ...saved, directory: chosen }
    client['Parties.Status'] = async () => ({ revision: 2, pending: 0 })
    window.dispatchEvent(new Event('focus'))
    await wait(() => expect(folderSummary().textContent).toContain(chosen))
    expect(control.querySelector('[role="status"]')).toBeNull()
  })
)

it.live('changes nothing after a cancelled folder dialog and explains a folder it cannot use', () =>
  workspace('folder-refused', async ({ client, render }) => {
    const copy = en.partyFolders
    const dialog = Promise.withResolvers()
    client['Parties.SetFolder'] = vi
      .fn()
      .mockReturnValueOnce(dialog.promise)
      .mockRejectedValueOnce({ code: 'folder' })
      .mockResolvedValueOnce({
        folders,
        moved: 1,
        incomplete: 7,
        left: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg'],
        cancelled: false
      })
    render()
    await wait(() => expect(folderSummary()).toBeTruthy())
    const control = find('.party-folder')
    control.open = true
    const choose = button(copy.choose, control)
    choose.focus()
    choose.click()
    await wait(() => expect(choose.matches(':disabled, [aria-disabled="true"]')).toBe(true))
    choose.blur()
    await wait(() => expect(choose.disabled).toBe(true))
    dialog.resolve({ folders, moved: 0, cancelled: true })
    await wait(() => expect(choose.disabled).toBe(false))
    expect(document.activeElement === choose).toBe(true)
    expect(control.querySelector('[role]')).toBeNull()
    choose.click()
    await wait(() =>
      expect(control.querySelector('[role="alert"]')?.textContent).toBe(p.error_folder)
    )
    choose.click()
    await wait(() =>
      expect(control.querySelector('[role="alert"]')?.textContent).toContain(
        'Files that could not be moved completely (7): a.jpg, b.jpg, c.jpg, d.jpg, e.jpg, …'
      )
    )
    expect(folderSummary().textContent).toContain(copy.general)
  })
)

it.live('labels a former account without mapping or folder controls', () =>
  workspace('former', async ({ client, render }) => {
    const owner = await client['Parties.Get']()
    client['Parties.Profiles'] = async () =>
      page([
        {
          ...source,
          owner,
          accountId: 'one',
          standing: 'historical',
          url: 'https://www.instagram.com/publisher/'
        }
      ])
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() =>
      expect(find('[role="dialog"]')?.textContent).toContain(en.partyAccounts.former)
    )
    expect(button(en.profileMapBatch.mapLinked).disabled).toBe(true)
    await openAccount()
    expect(button(en.partyAccounts.restore)).toBeTruthy()
    for (const label of ['stop', 'renamed', 'reused']) {
      expect(button(en.partyAccountActions[label])).toBeUndefined()
    }
    expect(button(en.partyAccounts.openProfile)).toBeUndefined()
    expect(find('[role="dialog"] .party-folder')).toBeNull()
  })
)

it.live('gives a linked account its own folder inside the account list', () =>
  workspace('folder-account', async ({ client, render }) => {
    const copy = en.partyFolders
    let saved = { partyId: 'folder-account', ...folders, directory: '/fixture/northline' }
    client['Parties.Folders'].mockImplementation(async () => saved)
    client['Parties.SetFolder'] = vi.fn(async ({ accountId }) => {
      saved = { ...saved, accounts: [{ accountId, directory: '/fixture/publisher' }] }
      return { folders: saved, moved: 0, cancelled: false }
    })
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await openAccount()
    await wait(() => expect(folderSummary(find('[role="dialog"]'))).toBeTruthy())
    const control = find('[role="dialog"] .party-folder')
    expect(folderSummary(control.parentElement).textContent).toContain(copy.party)
    expect(control.textContent).toContain('/fixture/northline')
    button(copy.choose, control).click()
    await wait(() =>
      expect(control.querySelector('summary').textContent).toContain('/fixture/publisher')
    )
    expect(client['Parties.SetFolder']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'folder-account',
      accountId: 'one',
      action: 'choose',
      moveExisting: false
    })
    expect(button(copy.useParty, control)).toBeTruthy()
  })
)

it.live('shows folders that someone else changed while the library stays as it is', () =>
  workspace('folder-elsewhere', async ({ client, render }) => {
    const later = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 5000 })
    let changes = 0
    let saved = { partyId: 'folder-elsewhere', ...folders }
    client['Parties.Status'] = async () => ({ revision: 1, folders: changes, pending: 0 })
    client['Parties.Folders'].mockImplementation(async () => saved)
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await openAccount()
    await wait(() => expect(folderSummary(find('[role="dialog"]'))).toBeTruthy())
    const reads = client['Parties.Library'].mock.calls.length
    const account = find('[role="dialog"] .party-folder summary')
    const party = [...document.querySelectorAll('.party-folder summary')].find(
      (summary) => summary !== account
    )
    saved = {
      ...saved,
      directory: '/fixture/northline',
      accounts: [{ accountId: 'one', directory: '/fixture/publisher' }]
    }
    changes = 1
    await later(() => expect(account.textContent).toContain('/fixture/publisher'))
    expect(party.textContent).toContain('/fixture/northline')
    saved = { ...saved, accounts: [] }
    changes = 2
    await later(() => expect(account.textContent).toContain(en.partyFolders.party))
    expect(client['Parties.Library'].mock.calls.length).toBe(reads)
  })
)

it.live('says that another party holds an account whose folder cannot change', () =>
  workspace('folder-claimed', async ({ client, render }) => {
    const refusal = { code: 'claimed', holder: guest }
    client['Parties.SetFolder'] = vi.fn().mockRejectedValue(refusal)
    client['Parties.MoveMedia'].mockRejectedValue(refusal)
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await openAccount()
    await wait(() => expect(folderSummary(find('[role="dialog"]'))).toBeTruthy())
    const control = find('[role="dialog"] .party-folder')
    button(en.partyFolders.choose, control).click()
    await wait(() =>
      expect(control.querySelector('[role="alert"]')?.textContent).toBe(p.error_claimed)
    )
    const filter = find('.party-filters select')
    filter.value = 'one'
    filter.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => expect(button(p.moveAccount)?.disabled).toBe(false))
    button(p.moveAccount).click()
    await wait(() => expect(find('.party-move-feedback')?.textContent).toBe(p.error_claimed))
    expect(find('.party-move-feedback').getAttribute('role')).toBe('alert')
  })
)

const cannotReload = (client, names) => {
  let failing = false
  const failure = { code: 'unavailable' }
  for (const name of names) {
    const answer = client[name]
    client[name] = vi.fn(async (input) => {
      if (failing) {
        throw failure
      }
      return answer(input)
    })
  }
  return (next, code = 'unavailable') => {
    failing = next
    failure.code = code
  }
}

it.live('keeps the loaded party and typed addresses after a reload that fails for a moment', () =>
  workspace('reload', async ({ client, render }) => {
    let revision = 1
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    const rows = (answer) => async (input) => ({ ...(await answer(input)), revision })
    client['Parties.Profiles'] = rows(client['Parties.Profiles'])
    client['Parties.Library'] = rows(client['Parties.Library'])
    const fail = cannotReload(client, ['Parties.Get', 'Parties.Library', 'Parties.Profiles'])
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(en.partyAccountActions.linkAccount)).toBeTruthy())
    button(en.partyAccountActions.linkAccount).click()
    await wait(() => expect(find('[role="dialog"] textarea')).toBeTruthy())
    const field = find('[role="dialog"] textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
      field,
      'https://x.com/typed'
    )
    field.dispatchEvent(new Event('input', { bubbles: true }))
    fail(true)
    revision = 2
    await wait(() =>
      expect(find('.party-view-content > [role="alert"]')?.textContent).toContain(
        p.error_unavailable
      )
    )
    expect(document.querySelectorAll('.party-tile')).toHaveLength(3)
    expect(find('.party-gallery').inert).toBe(false)
    expect(find('[role="dialog"] textarea') === field).toBe(true)
    expect(field.value).toBe('https://x.com/typed')
    // A library that is gone or replaced must not stay on screen.
    fail(true, 'missing')
    revision = 3
    await wait(() => expect(find('.party-heading')).toBeNull())
    expect(find('[role="dialog"]')).toBeNull()
  })
)

it.live('shows the previous files, dimmed and inactive, until a search has settled', () =>
  workspace('search', async ({ client, render }) => {
    const pending = Promise.withResolvers()
    client['Parties.Library'].mockImplementation(async ({ search }) =>
      search ? pending.promise : page(photos)
    )
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
    const field = find('.party-library-search input')
    field.focus()
    for (const text of ['l', 'la', 'lak']) {
      input(field, text)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(find('.party-gallery').inert).toBe(true)
    expect(find('.party-gallery').getAttribute('aria-busy')).toBe('true')
    await wait(() =>
      expect(client['Parties.Library']).toHaveBeenLastCalledWith({
        partyId: 'search',
        search: 'lak',
        limit: 48
      })
    )
    expect(client['Parties.Library'].mock.calls.filter(([query]) => query.search)).toHaveLength(1)
    expect(document.querySelectorAll('.party-tile')).toHaveLength(3)
    pending.resolve(page([photos[0]]))
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(1))
    expect(find('.party-gallery').inert).toBe(false)
    expect(document.activeElement).toBe(field)
  })
)

it.live('keeps the directory in place while a search loads', () =>
  workspace(undefined, async ({ client, render }) => {
    const pending = Promise.withResolvers()
    client['Parties.Find'] = vi.fn(async ({ search }) => (search ? pending.promise : page([guest])))
    render()
    await wait(() => expect(document.querySelectorAll('.party-entry')).toHaveLength(1))
    for (const text of ['n', 'no', 'nor']) {
      input(find('.party-directory-toolbar input'), text)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    await wait(() =>
      expect(client['Parties.Find']).toHaveBeenLastCalledWith({ search: 'nor', limit: 48 })
    )
    expect(client['Parties.Find'].mock.calls.filter(([query]) => query.search)).toHaveLength(1)
    expect(find('.party-directory').inert).toBe(true)
    expect(document.querySelectorAll('.party-entry')).toHaveLength(1)
    pending.resolve(page([]))
    await wait(() => expect(document.body.textContent).toContain(p.noMatches))
    expect(document.querySelectorAll('.party-entry')).toHaveLength(0)
  })
)

const clip = {
  ...photos[0],
  id: 'clip',
  kind: 'video',
  version: 1,
  verified: false,
  path: '/fixture/clip.mp4'
}

it.live('says when a saved video cannot be played and opens its folder', () =>
  workspace('damaged', async ({ client, render }) => {
    const file = { ...clip, version: 7, verified: true }
    removableFiles(client, [file, photos[1]])
    fixture.openFolder.mockReset().mockResolvedValue(true)
    render()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    find('.party-tile').click()
    await wait(() => expect(find('.party-stage video')).toBeTruthy())
    find('.party-stage video').focus()
    find('.party-stage video').dispatchEvent(new Event('error'))
    const stage = find('.party-stage')
    await wait(() => expect(stage.textContent).toContain(p.mediaDamaged))
    expect(find('.party-stage video')).toBeNull()
    await wait(() => expect(find('.party-viewer').contains(document.activeElement)).toBe(true))
    const folder = button(en.history.openFileLocation, stage)
    folder.focus()
    folder.click()
    await wait(() => expect(fixture.openFolder).toHaveBeenCalledExactlyOnceWith(file.path))
    expect(document.activeElement === folder).toBe(true)
    button(p.retry, stage).focus()
    button(p.retry, stage).click()
    await wait(() => expect(find('.party-stage video')).toBeTruthy())
    expect(stage.textContent).not.toContain(p.mediaDamaged)
    await wait(() => expect(find('.party-viewer').contains(document.activeElement)).toBe(true))
  })
)

it.live('keeps a video playing while its answer verifies it as another item', () =>
  workspace('verify', async ({ client, render }) => {
    const merged = { ...clip, id: 'merged', version: 5, verified: true }
    const checked = Promise.withResolvers()
    let revision = 1
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.Appearances'] = async ({ verdict }) =>
      page(!verdict || verdict === 'unjudged' ? [revision === 1 ? clip : merged] : [], revision)
    client['Parties.Details'] = async () => page([], revision)
    client['Parties.Profiles'] = async () => page([], revision)
    client['Parties.OpenMedia'] = vi.fn(async ({ itemId }) =>
      itemId === 'clip' ? clip : checked.promise
    )
    client['Parties.Verify'] = vi.fn(async () => merged)
    client['Parties.Judge'].mockImplementation(async () => {
      revision = 2
      return { revision }
    })
    render()
    await wait(() => expect(button(p.appearances)).toBeTruthy())
    button(p.appearances).click()
    await wait(() => expect(find('.party-stage video')).toBeTruthy())
    const player = find('.party-stage video')
    const appear = () => button(p.verdict_appears, find('.party-appearance'))
    await wait(() => expect(appear().disabled).toBe(false))
    appear().click()
    await wait(() =>
      expect(client['Parties.Judge']).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ itemId: 'merged', version: 5, verdict: 'appears' })
      )
    )
    await wait(() =>
      expect(client['Parties.OpenMedia']).toHaveBeenLastCalledWith({
        partyId: 'verify',
        itemId: 'merged',
        version: 5
      })
    )
    expect(find('.party-stage video') === player).toBe(true)
    expect(appear().disabled).toBe(true)
    checked.resolve(merged)
    await wait(() => expect(appear().disabled).toBe(false))
    expect(find('.party-stage video') === player).toBe(true)
    // A lost file must not keep playing.
    client['Parties.OpenMedia'].mockRejectedValue({ code: 'missing' })
    revision = 3
    await wait(() => expect(find('.party-stage [role="alert"]')).toBeTruthy())
    expect(find('.party-stage video')).toBeNull()
    expect(find('.party-inspector')).toBeNull()
  })
)

it.live('follows verified files in the selection and names the ones that changed', () =>
  workspace('selection', async ({ client, render }) => {
    let revision = 1
    let rows = [clip, ...photos]
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.Profiles'] = async () => page([], revision)
    client['Parties.Library'].mockImplementation(async () => page(rows, revision))
    client['Parties.OpenMedia'] = vi.fn(async ({ itemId }) => {
      if (itemId === 'clip') {
        return { ...clip, id: 'lake', version: 7 }
      }
      return Promise.reject({ code: 'missing' })
    })
    render()
    await wait(() => expect(document.querySelectorAll('.party-file-select')).toHaveLength(4))
    for (const box of [...document.querySelectorAll('.party-file-select')].slice(0, 3)) {
      box.click()
    }
    const move = (count) => button(p.moveSelected.replace('{{count}}', String(count)))
    await wait(() => expect(move(3)).toBeTruthy())
    // Verification joins the clip to the selected lake file. Two files remain.
    rows = [photos[0], { ...photos[1], version: 9 }, photos[2]]
    revision = 2
    await wait(() => expect(move(2)).toBeTruthy())
    expect(client['Parties.OpenMedia']).toHaveBeenCalledWith({
      partyId: 'selection',
      itemId: 'clip',
      version: 1
    })
    client['Parties.MoveMedia'].mockResolvedValueOnce({
      moved: 0,
      cancelled: false,
      changed: ['trail']
    })
    move(2).click()
    await wait(() =>
      expect(find('.party-move-feedback')?.textContent).toBe(
        p.moveChanged.replace('{{names}}', 'trail.jpg')
      )
    )
    expect(client['Parties.MoveMedia']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'selection',
      scope: {
        items: [
          { id: 'lake', version: 7 },
          { id: 'trail', version: 8 }
        ]
      }
    })
    expect(move(1)).toBeTruthy()
    expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(1)
  })
)

it.live('asks for posters of visible videos only and remembers a failure', () =>
  workspace('posters', async ({ client, render }) => {
    const observed = []
    const original = globalThis.IntersectionObserver
    globalThis.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback
      }
      observe(target) {
        observed.push({ target, show: (isIntersecting) => this.callback([{ isIntersecting }]) })
      }
      disconnect() {}
    }
    try {
      const videos = ['one', 'two', 'three'].map((id) => ({
        ...clip,
        id,
        path: `/fixture/poster-${id}.mp4`
      }))
      client['Parties.Library'].mockImplementation(async () => page(videos))
      const left = Promise.withResolvers()
      fixture.poster.mockImplementation(async ({ filePath }) =>
        filePath.includes('one')
          ? 'vidbee://one.jpg'
          : filePath.includes('two')
            ? null
            : left.promise
      )
      render()
      await wait(() => expect(observed).toHaveLength(3))
      expect(fixture.poster).not.toHaveBeenCalled()
      observed[0].show(true)
      observed[1].show(true)
      const tiles = () => document.querySelectorAll('.party-tile-media')
      await wait(() =>
        expect(tiles()[0].querySelector('img')?.getAttribute('src')).toBe('vidbee://one.jpg')
      )
      expect(tiles()[0].querySelector('.party-tile-play')).toBeTruthy()
      expect(tiles()[1].querySelector('img')).toBeNull()
      expect(tiles()[1].querySelector('svg')).toBeTruthy()
      expect(fixture.poster).toHaveBeenCalledTimes(2)
      // The answer for a tile that left the screen is ignored.
      observed[2].show(true)
      await wait(() => expect(fixture.poster).toHaveBeenCalledTimes(3))
      observed[2].show(false)
      left.resolve('vidbee://three.jpg')
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(tiles()[2].querySelector('img')).toBeNull()
      // A new gallery does not ask again for the video without a poster.
      observed.length = 0
      button(p.mapped).click()
      await wait(() => expect(tiles()).toHaveLength(0))
      button(p.library).click()
      await wait(() => expect(observed).toHaveLength(2))
    } finally {
      globalThis.IntersectionObserver = original
      fixture.poster.mockReset()
    }
  })
)

it.live('keeps a long party name and says why it cannot be saved', () =>
  workspace(undefined, async ({ client, render }) => {
    client['Parties.Create'] = vi.fn()
    render()
    await wait(() => expect(button(p.create)).toBeTruthy())
    button(p.create).click()
    await wait(() => expect(find('[role="dialog"] form input')).toBeTruthy())
    const field = find('[role="dialog"] form input')
    const submit = () => find('[role="dialog"] button[type="submit"]')
    input(field, 'n'.repeat(161))
    await wait(() => expect(field.getAttribute('aria-invalid')).toBe('true'))
    expect(field.value).toHaveLength(161)
    expect(document.getElementById(field.getAttribute('aria-describedby')).textContent).toBe(
      p.tooLong.replace('{{limit}}', '160').replace('{{length}}', '161')
    )
    expect(submit().disabled).toBe(true)
    field.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    expect(client['Parties.Create']).not.toHaveBeenCalled()
    input(field, 'n'.repeat(160))
    await wait(() => expect(submit().disabled).toBe(false))
    expect(field.getAttribute('aria-invalid')).toBe('false')
    const create = S.is(requests.Create)
    const request = { kind: 'person', requestId: 'r' }
    expect(create({ ...request, name: 'n'.repeat(textLimits.label) })).toBe(true)
    expect(create({ ...request, name: 'n'.repeat(textLimits.label + 1) })).toBe(false)
  })
)

const accountDraft = (rows, { changes = 0, revision = 1, token = null } = {}) => ({
  ...page([], revision),
  rows,
  token,
  changes,
  files: 0,
  posts: 0,
  uncertain: 0,
  gained: 0,
  existing: 0,
  lost: 0,
  retainedByAccount: 0,
  retainedByAppearance: 0
})

const typeAddresses = (text) => {
  const field = find('[role="dialog"] textarea')
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, text)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Opens the account dialog, pastes the addresses and asks for their preview. */
const previewAddresses = async (text) => {
  await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
  find('.party-accounts-trigger').click()
  await wait(() => expect(button(en.partyAccountActions.linkAccount)).toBeTruthy())
  button(en.partyAccountActions.linkAccount).click()
  await wait(() => expect(find('[role="dialog"] textarea')).toBeTruthy())
  typeAddresses(text)
  await wait(() => expect(button(en.partyAccounts.previewLink)?.disabled).toBe(false))
  button(en.partyAccounts.previewLink).click()
}

const review = () => find(`section[aria-label="${en.partyAccounts.previewPasted}"]`)
const saveAddresses = async () => {
  await wait(() => expect(button(en.partyAccounts.saveLinks, review())?.disabled).toBe(false))
  button(en.partyAccounts.saveLinks, review()).click()
}

it.live('says that pasted accounts are already linked and offers the way back', () =>
  workspace('linked', async ({ client, render }) => {
    const a = en.partyAccounts
    const owner = await client['Parties.Get']()
    const url = 'https://www.instagram.com/publisher/'
    const row = { ...source, url, accountId: 'one', owner, state: 'claimed', files: 1, posts: 1 }
    fixture.link = url
    client['Parties.PreviewAccounts'] = vi
      .fn()
      .mockResolvedValueOnce(accountDraft([{ ...row, owner: null, state: 'invalid' }]))
      .mockResolvedValue(accountDraft([row, { ...row, owner: null, state: 'duplicate' }]))
    render()
    const preview = () => button(a.previewLink)
    await wait(() => expect(preview()?.disabled).toBe(false))
    preview().click()
    await wait(() => expect(review()?.textContent).toContain(a.previewNothing))
    expect(button(a.saveLinks, review()).disabled).toBe(true)
    expect(button(a.backToLinked)).toBeUndefined()
    button(a.cancelPreview).click()
    await wait(() => expect(preview()?.disabled).toBe(false))
    preview().click()
    await wait(() => expect(review()?.textContent).toContain(a.allSaved))
    expect(review().textContent).not.toContain(a.previewNothing)
    expect(button(a.saveLinks, review())).toBeUndefined()
    button(a.backToLinked).click()
    await wait(() => expect(accountRow()).toBeTruthy())
  })
)

it.live('saves what a mixed paste allows and keeps the rest in the address box', () =>
  workspace('mixed', async ({ client, render }) => {
    const a = en.partyAccounts
    const url = (name) => `https://www.instagram.com/${name}/`
    const row = (name, owner) => ({
      ...source,
      account: name,
      url: url(name),
      accountId: name,
      owner,
      state: owner ? 'claimed' : 'unclaimed',
      files: 0,
      posts: 0
    })
    let revision = 1
    const calls = []
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.PreviewAccounts'] = vi.fn(async () =>
      accountDraft([row('free', null), row('held', guest)], { changes: 1, token: 'preview' })
    )
    client['Parties.ApplyAccounts'] = vi.fn(async () => {
      calls.push('accounts')
      revision += 1
      return { revision }
    })
    client['Parties.AddWebsites'] = vi.fn(async () => {
      calls.push('websites')
      revision += 1
      return { added: [{ id: 'w1' }, { id: 'w2' }], existing: [], refused: [] }
    })
    render()
    await previewAddresses(
      `${url('free')} instagram.com/held imdb.com/name/nm0000001\nhttps://example.org/about https://www.instagram.com/p/C123/`
    )
    await wait(() => expect(review()?.textContent).toContain(a.previewPartly))
    // Only the accounts are part of the draft. The library knows nothing about the other addresses yet.
    expect(client['Parties.PreviewAccounts']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'mixed',
      action: 'link',
      urls: [url('free'), url('held')]
    })
    expect(review().textContent).toContain('https://example.org/about')
    expect(review().textContent).toContain(a.problem_post)
    const counts = [...review().querySelectorAll('.party-metrics > div')]
    expect(counts.map((node) => node.textContent)).toEqual([
      `${a.changes}1`,
      `${a.newWebsites}2`,
      `${p.localMedia}0`,
      `${p.mapped}0`,
      `${a.uncertain}0`
    ])
    await saveAddresses()
    await wait(() => expect(find('[role="dialog"]').textContent).toContain('Links saved · 3'))
    expect(find('[role="dialog"]').textContent).toContain('Left in the address box · 2.')
    // Saving a website makes the token of the accounts stale, so the accounts go first.
    expect(calls).toEqual(['accounts', 'websites'])
    expect(client['Parties.ApplyAccounts']).toHaveBeenCalledExactlyOnceWith({ token: 'preview' })
    const saved = client['Parties.AddWebsites'].mock.calls[0][0]
    expect(saved.partyId).toBe('mixed')
    expect(saved.urls).toHaveLength(2)
    expect(saved.urls[0]).toContain('imdb.com/name/nm0000001')
    expect(find('[role="dialog"] textarea').value).toBe(
      'instagram.com/held\nhttps://www.instagram.com/p/C123/'
    )
  })
)

it.live('saves websites without asking the library for an account preview', () =>
  workspace('websites-only', async ({ client, render }) => {
    const a = en.partyAccounts
    client['Parties.Websites'].mockResolvedValue(
      page([{ id: 'w', partyId: 'websites-only', url: 'https://example.org/', label: null }])
    )
    client['Parties.PreviewAccounts'] = vi.fn()
    client['Parties.AddWebsites'] = vi
      .fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValue({ added: [{ id: 'w1' }], existing: [], refused: [] })
    render()
    await previewAddresses('http://www.example.org https://example.org/about')
    await wait(() => expect(review()?.textContent).toContain(a.websiteSaved))
    // One of the two is saved already.
    expect(review().querySelector('.party-metrics').textContent).toBe(`${a.newWebsites}1`)
    expect(client['Parties.PreviewAccounts']).not.toHaveBeenCalled()
    await saveAddresses()
    // Nothing is lost when the write fails.
    await wait(() => expect(find('[role="alert"]')?.textContent).toBe(a.writeFailed))
    expect(find('[role="dialog"] textarea').value).toBe('https://example.org/about')
    button(a.previewLink).click()
    await saveAddresses()
    await wait(() => expect(find('[role="dialog"]').textContent).toContain('Links saved · 1'))
    expect(client['Parties.AddWebsites']).toHaveBeenLastCalledWith({
      partyId: 'websites-only',
      urls: ['https://example.org/about']
    })
    expect(find('[role="dialog"] textarea')).toBeNull()
    // The list on screen can lack a saved website, so the answer of the library counts.
    client['Parties.AddWebsites'].mockResolvedValue({
      added: [],
      existing: [{ id: 'w2' }],
      refused: []
    })
    button(en.partyAccountActions.linkAccount, find('[role="dialog"]')).click()
    await wait(() => expect(find('[role="dialog"] textarea')).toBeTruthy())
    typeAddresses('https://later.example.org/')
    await wait(() => expect(button(a.previewLink)?.disabled).toBe(false))
    button(a.previewLink).click()
    await saveAddresses()
    await wait(() => expect(find('[role="dialog"]').textContent).toContain(a.allSaved))
    expect(find('[role="dialog"]').textContent).not.toContain('Links saved')
  })
)

it.live('compares pasted websites with every saved one, not only with those on screen', () =>
  workspace('many-websites', async ({ client, render }) => {
    const a = en.partyAccounts
    const partyId = 'many-websites'
    const website = (id) => ({ id, partyId, url: `https://${id}.example.org/`, label: null })
    const first = { ...page([website('one'), website('two')]), total: 3, next: 'more' }
    const failure = PartyFailure.make({ code: 'staleCursor' })
    let stale = true
    client['Parties.Websites'].mockImplementation(async ({ cursor }) => {
      if (!cursor) {
        return first
      }
      if (stale) {
        throw failure
      }
      return { ...page([website('three')]), total: 3 }
    })
    client['Parties.AddWebsites'] = vi.fn(async () => ({
      added: [{ id: 'w4' }],
      existing: [],
      refused: []
    }))
    render()
    await previewAddresses('three.example.org four.example.org')
    // Another window saved a website between the two pages, so the counts would be wrong.
    await wait(() => expect(find('[role="alert"]')?.textContent).toBe(a.refreshPreview))
    expect(review()).toBeNull()
    stale = false
    await wait(() => expect(button(a.previewAgain)?.disabled).toBe(false))
    button(a.previewAgain).click()
    await wait(() => expect(review()?.textContent).toContain(a.websiteSaved))
    expect(review().querySelector('.party-metrics').textContent).toBe(`${a.newWebsites}1`)
    expect(client['Parties.Websites']).toHaveBeenLastCalledWith({
      partyId,
      limit: 100,
      cursor: 'more'
    })
    await saveAddresses()
    await wait(() => expect(find('[role="dialog"]').textContent).toContain('Links saved · 1'))
    expect(client['Parties.AddWebsites']).toHaveBeenCalledExactlyOnceWith({
      partyId,
      urls: ['https://four.example.org/']
    })
  })
)

it.live('says that the accounts are saved when only the websites fail', () =>
  workspace('websites-fail', async ({ client, render }) => {
    const a = en.partyAccounts
    const url = 'https://www.instagram.com/free/'
    client['Parties.PreviewAccounts'] = vi.fn(async () =>
      accountDraft([{ ...source, account: 'free', url, owner: null, state: 'unclaimed' }], {
        changes: 1,
        token: 'preview'
      })
    )
    client['Parties.ApplyAccounts'] = vi.fn(async () => ({ revision: 1 }))
    client['Parties.AddWebsites'] = vi.fn().mockRejectedValue(new Error('Offline'))
    render()
    await previewAddresses(`${url} new.example.org`)
    await saveAddresses()
    const dialog = find('[role="dialog"]')
    await wait(() =>
      expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(a.writeFailed)
    )
    expect(dialog.querySelector('[role="status"]').textContent).toBe(a.accountChanged)
    expect(dialog.querySelector('textarea').value).toBe('new.example.org')
  })
)

it.live('keeps website actions out of the way until the first account rows settle', () =>
  workspace('late-accounts', async ({ client, render }) => {
    const partyId = 'late-accounts'
    const pending = Promise.withResolvers()
    const profiles = client['Parties.Profiles']
    client['Parties.Profiles'] = (query) => (query.limit === 25 ? pending.promise : profiles(query))
    client['Parties.Websites'].mockResolvedValue(
      page([{ id: 'w', partyId, url: 'https://portfolio.example.org/', label: null }])
    )
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() =>
      expect(client['Parties.Websites']).toHaveBeenCalledWith({ partyId, limit: 100 })
    )
    const dialog = find('[role="dialog"]')
    expect(dialog.textContent).toContain(en.partyAccounts.loading)
    expect(button(en.partyAccounts.websiteRename, dialog)).toBeUndefined()
    expect(button(en.partyAccounts.websiteRemove, dialog)).toBeUndefined()
    pending.resolve(await profiles({ partyId }))
    await wait(() => expect(button(en.partyAccounts.websiteRename, dialog)).toBeTruthy())
    expect(accountRow()).toBeTruthy()
    button(en.partyAccounts.websiteRename, dialog).click()
    await wait(() =>
      expect(dialog.querySelector('form input')?.placeholder).toBe('portfolio.example.org')
    )
  })
)

it.live('keeps an open website editor still and focused while the account list refreshes', () =>
  workspace('refresh-accounts', async ({ client, render }) => {
    const partyId = 'refresh-accounts'
    const pending = Promise.withResolvers()
    const profiles = await client['Parties.Profiles']({ partyId })
    client['Parties.Websites'].mockResolvedValue(
      page([{ id: 'w', partyId, url: 'https://portfolio.example.org/', label: null }], 2)
    )
    const show = (revision) =>
      render(
        createElement(PartyAccounts, {
          partyId,
          open: true,
          revision,
          onChanged: vi.fn(),
          onOpenChange: vi.fn(),
          onFolderChanged: vi.fn()
        })
      )
    show(1)
    await wait(() => expect(button(en.partyAccounts.websiteRename)).toBeTruthy())
    button(en.partyAccounts.websiteRename).click()
    const dialog = find('[role="dialog"]')
    await wait(() => expect(dialog.querySelector('form input')).toBeTruthy())
    const field = dialog.querySelector('form input')
    field.focus()
    input(field, 'Draft stays')
    const list = accountRow().closest('ul')
    client['Parties.Profiles'] = () => pending.promise
    show(2)
    await wait(() => expect(list.getAttribute('aria-busy')).toBe('true'))
    expect(dialog.textContent).not.toContain(en.partyAccounts.loading)
    expect(document.activeElement).toBe(field)
    pending.resolve({ ...profiles, revision: 2 })
    await wait(() => expect(list.getAttribute('aria-busy')).toBe('false'))
    expect(field.value).toBe('Draft stays')
    expect(document.activeElement).toBe(field)
  })
)

it.live('opens, renames and removes a website of the party', () =>
  workspace('manage-websites', async ({ client, render }) => {
    const a = en.partyAccounts
    const partyId = 'manage-websites'
    let revision = 1
    let rows = [
      { id: 'w', partyId, url: 'https://www.example.org/about', label: null },
      { id: 'other', partyId, url: 'https://other.example.org/', label: null }
    ]
    const commit = (next) => {
      rows = next
      revision += 1
      return { revision }
    }
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.Websites'].mockImplementation(async () => page(rows, revision))
    client['Parties.RenameWebsite'] = vi.fn(async ({ label }) =>
      commit([{ ...rows[0], label: label || null }, rows[1]])
    )
    client['Parties.RemoveWebsite'] = vi.fn(async ({ id }) =>
      commit(rows.filter((row) => row.id !== id))
    )
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    const dialog = () => find('[role="dialog"]')
    const row = (url) =>
      [...dialog().querySelectorAll('li')].find((node) => node.textContent.includes(url))
    const first = () => row('https://www.example.org/about')
    const second = () => row('https://other.example.org/')
    await wait(() => expect(button(a.websiteRename, dialog())).toBeTruthy())
    const actions = [first(), second()].flatMap((node) => [...node.querySelectorAll('button')])
    expect(actions.map((node) => node.getAttribute('aria-label'))).toEqual(
      ['example.org', 'other.example.org'].flatMap((name) =>
        [a.websiteOpen, a.websiteRename, a.websiteRemove].map((action) => `${action} · ${name}`)
      )
    )
    button(a.websiteOpen, dialog()).click()
    expect(fixture.openExternal).toHaveBeenLastCalledWith('https://www.example.org/about')
    button(a.websiteRename, first()).click()
    await wait(() => expect(first().querySelector('input')).toBeTruthy())
    const field = first().querySelector('input')
    expect(field.placeholder).toBe('example.org')
    input(field, 'Portfolio')
    await wait(() => expect(field.value).toBe('Portfolio'))
    // Saving one name must not discard the name that is typed in another row.
    button(a.websiteRename, second()).click()
    await wait(() => expect(second().querySelector('input')).toBeTruthy())
    const draft = second().querySelector('input')
    input(draft, 'Unfinished')
    await wait(() => expect(draft.value).toBe('Unfinished'))
    button(p.renameSave, first()).click()
    await wait(() => expect(dialog().textContent).toContain(a.websiteRenamed))
    expect(client['Parties.RenameWebsite']).toHaveBeenCalledExactlyOnceWith({
      partyId,
      id: 'w',
      label: 'Portfolio'
    })
    await wait(() => expect(first().querySelector('form')).toBeNull())
    await wait(() => expect(dialog().textContent).toContain('Portfolio'))
    expect(draft.isConnected && draft.value).toBe('Unfinished')
    expect(document.activeElement).toBe(button(a.websiteRename, first()))
    button(a.websiteRemove, first()).click()
    // The address stays in the notice, so a wrong click can be taken back with a paste.
    await wait(() =>
      expect(dialog().textContent).toContain('Website removed · https://www.example.org/about')
    )
    expect(client['Parties.RemoveWebsite']).toHaveBeenCalledExactlyOnceWith({ partyId, id: 'w' })
    await wait(() => expect(first()).toBeUndefined())
    expect(draft.isConnected && draft.value).toBe('Unfinished')
    expect(document.activeElement.textContent).toBe(a.websites)
  })
)

it.live('shows the first websites below the name and the others in the dialog', () =>
  workspace('header-websites', async ({ client, render }) => {
    const row = (id, label) => ({
      id,
      partyId: 'header-websites',
      url: `https://www.${id}.example.org/`,
      label
    })
    client['Parties.Websites'].mockImplementation(async ({ limit }) => ({
      ...page([row('one', 'Portfolio'), row('two', null), row('three', null)].slice(0, limit)),
      total: 5
    }))
    render()
    await wait(() => expect(find('.party-websites')).toBeTruthy())
    const links = [...find('.party-websites').querySelectorAll('button')]
    expect(links.map((node) => node.textContent)).toEqual([
      'Portfolio',
      'two.example.org',
      'three.example.org',
      '2 more'
    ])
    const failed = vi.spyOn(toast, 'error')
    fixture.openExternal.mockResolvedValueOnce(false)
    links[0].click()
    expect(fixture.openExternal).toHaveBeenLastCalledWith('https://www.one.example.org/')
    await wait(() =>
      expect(failed).toHaveBeenCalledExactlyOnceWith(en.notifications.openInBrowserFailed)
    )
    failed.mockRestore()
    links[3].click()
    await wait(() =>
      expect(find('[role="dialog"]')?.textContent).toContain(en.partyAccounts.websitesHelp)
    )
  })
)

it.live('plans the download of a post that was never saved', () =>
  workspace('unsaved', async ({ client, render, i18n }) => {
    const url = 'https://www.instagram.com/publisher/'
    const post = {
      ...source,
      standing: 'live',
      url,
      profileUrl: url,
      author: null,
      expected: 2,
      saved: 0
    }
    client['Parties.Mapped'].mockResolvedValue(
      page([
        { ...post, id: 'a', post: 'First', coverage: 'missing' },
        { ...post, id: 'b', post: 'Second', coverage: 'saved' }
      ])
    )
    // A former account can have the address that the present one uses now.
    client['Parties.Profiles'] = async () =>
      page(
        ['historical', 'live'].map((standing) => ({
          accountId: standing === 'live' ? 'one' : 'former',
          owner: { id: 'unsaved', name: 'Northline' },
          ...source,
          url,
          standing
        }))
      )
    const batches = []
    client['Parties.DownloadBatches'] = async () => [...batches]
    client['Parties.Health'] = async () => ({
      sources: [
        { partyId: 'unsaved', accountId: 'one', party: 'Northline', standing: 'live', ...source }
      ]
    })
    client['Parties.PreviewDownloads'] = vi.fn(async () => ({
      token: 'saved-gallery',
      posts: 1,
      eligible: 1,
      files: { known: 2, unknown: 0 },
      knownBytes: 200,
      unknownSizes: 0,
      excluded: 0,
      duplicates: 0,
      unavailable: 0,
      destinations: [{ path: '/saved/gallery', free: 1024, downloads: 1 }],
      galleries: [],
      conflicts: [],
      repairs: { downloads: 0 }
    }))
    client['Parties.StartDownloads'] = vi.fn(async () => {
      const batch = {
        id: 'saved-batch',
        createdAt: 1000,
        phase: 'complete',
        shared: false,
        scope: client['Parties.PreviewDownloads'].mock.lastCall[0],
        completed: 1,
        total: 1,
        active: 0,
        pending: 0,
        failed: 0,
        skipped: 0,
        files: { present: 1, expected: 2, incomplete: 1, missing: 1 }
      }
      batches.push(batch)
      return batch
    })
    render()
    await wait(() => expect(button(p.mapped)).toBeTruthy())
    button(p.mapped).click()
    await wait(() => expect(button(p.planDownload)).toBeTruthy())
    expect(document.querySelectorAll('.party-post button:not(.party-post-open)')).toHaveLength(1)
    button(p.planDownload).click()
    await wait(() => expect(find('[data-testid="downloads-preview"]')?.disabled).toBe(false))
    find('[data-testid="downloads-preview"]').click()
    await wait(() =>
      expect(client['Parties.PreviewDownloads']).toHaveBeenCalledExactlyOnceWith({
        partyIds: ['unsaved'],
        accountIds: ['one'],
        listings: [],
        policy: 'new',
        media: 'all'
      })
    )
    await wait(() => expect(button('Start 1 download')).toBeTruthy())
    expect(find('[data-testid="downloads-counts"]').textContent).toBe(
      '1 post · 1 download · 2 expected files'
    )
    expect(find('[data-testid="downloads-destinations"]').textContent).toContain('/saved/gallery')
    expect(client['Parties.StartDownloads']).not.toHaveBeenCalled()
    i18n.addResourceBundle('de', 'translation', de)
    await i18n.changeLanguage('de')
    await wait(() => expect(button('1 Download starten')).toBeTruthy())
    expect(find('[data-testid="downloads-counts"]').textContent).toBe(
      '1 Beitrag · 1 Download · 2 erwartete Dateien'
    )
    button('1 Download starten').click()
    await wait(() =>
      expect(find('[data-testid="downloads-verification"]')?.textContent).toBe(
        '1 von 2 Dateien vorhanden'
      )
    )
    expect(client['Parties.StartDownloads']).toHaveBeenCalledExactlyOnceWith({
      token: 'saved-gallery'
    })
    expect(client['Parties.PreviewDownloads']).toHaveBeenCalledTimes(1)
    expect(mapPartyAccount).not.toHaveBeenCalled()
    expect(mapAllPartyAccounts).not.toHaveBeenCalled()
  })
)

it.live('takes a shared download from the party to its directory batch exactly once', () =>
  workspace('alice', async ({ client, render }) => {
    const shared = {
      id: 'shared-2',
      createdAt: 1000,
      phase: 'paused',
      scope: {
        partyIds: ['alice', 'bob'],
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
    client['Parties.DownloadBatches'] = vi.fn(async () => [shared])
    client['Parties.Health'] = async () => ({
      sources: ['alice', 'bob'].map((id) => ({
        partyId: id,
        party: id,
        accountId: id,
        standing: 'live',
        ...source
      }))
    })
    render()
    await wait(() => expect(find('[data-testid="downloads-open"]')).toBeTruthy())
    find('[data-testid="downloads-open"]').click()
    await wait(() => expect(button(en.partyDownloads.viewShared)).toBeTruthy())
    expect(find('[data-testid="downloads-resume"]')).toBeFalsy()
    button(en.partyDownloads.viewShared).click()
    await wait(() => expect(fixture.navigate).toHaveBeenCalled())
    const navigation = fixture.navigate.mock.lastCall[0]
    expect(navigation.to).toBe('/parties')
    // The dialog takes the focus there, so the row this party was opened from must not.
    fixture.history = navigation.state({ partyDirectory: 'entry' })
    expect(fixture.history.partyDirectory).toBeUndefined()
    expect(fixture.history.downloadBatch).toBe(shared.id)
    fixture.partyId = undefined
    render()
    await wait(() =>
      expect(client['Parties.DownloadBatches']).toHaveBeenCalledWith({ id: shared.id })
    )
    await wait(() => expect(find('[data-testid="downloads-resume"]')).toBeTruthy())
    expect(find('[data-testid="downloads-batch"]').textContent).toContain('alice, bob')
    expect(find('.party-tools-toggle').getAttribute('aria-expanded')).toBe('true')
    const consumed = fixture.navigate.mock.lastCall[0]
    expect(consumed.replace).toBe(true)
    expect(consumed.state(fixture.history).downloadBatch).toBeUndefined()
  })
)

it.live('tells a former account from the live one with its name on the Posts tab', () =>
  workspace('namesakes', async ({ client, render }) => {
    const url = 'https://www.instagram.com/publisher/'
    const post = {
      ...source,
      standing: 'live',
      url,
      profileUrl: url,
      author: null,
      coverage: 'saved',
      expected: 2,
      saved: 2
    }
    client['Parties.Mapped'].mockResolvedValue(
      page([
        { ...post, id: 'a', post: 'First' },
        // The site reported no media for a post that has a file.
        { ...post, id: 'b', post: 'Second', expected: 0, saved: 1 },
        { ...post, id: 'c', post: 'Third', standing: 'historical' }
      ])
    )
    render()
    await wait(() => expect(button(p.mapped)).toBeTruthy())
    button(p.mapped).click()
    await wait(() => expect(document.querySelectorAll('.party-post')).toHaveLength(3))
    const [live, former] = [...document.querySelectorAll('.party-map-group h2')].map(
      (node) => node.textContent
    )
    expect(live).not.toContain(en.partyAccounts.former)
    expect(former).toBe(
      live.replace(source.account, `${source.account} · ${en.partyAccounts.former}`)
    )
    const posts = [...document.querySelectorAll('.party-post')].map((node) => node.textContent)
    expect(posts[0]).toContain('Files · 2 of 2')
    expect(posts[1]).toContain('1 file saved')
    expect(posts[1]).not.toContain('of 0')
  })
)

it.live('returns a cancelled forget to its row in Unavailable files', () =>
  workspace('return', async ({ client, render }) => {
    const owner = await client['Parties.Get']()
    removableFiles(client)
    client['Parties.Get'] = async () => ({ ...owner, unavailable: 2 })
    client['Parties.Unavailable'] = async () => page(photos.slice(0, 2))
    render()
    await wait(() => expect(find('.party-secondary-files button')).toBeTruthy())
    find('.party-secondary-files button').click()
    const forgets = () =>
      [...document.querySelectorAll('.party-settings-list button')].filter((node) => !node.disabled)
    await wait(() => expect(forgets()).toHaveLength(2))
    forgets()[1].click()
    await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
    client['Parties.Forget'].mockRejectedValueOnce({ code: 'cleanup' })
    button(p.confirmForget).click()
    await wait(() => expect(find('[role="dialog"] [role="alert"]')).toBeTruthy())
    button(p.cancel).click()
    await wait(() => expect(document.activeElement === forgets()[1]).toBe(true))
  })
)

it.live('keeps a failed restore apart from the list error and never repeats it by itself', () =>
  workspace('restore', async ({ client, render }) => {
    client['Parties.Exclusions'] = vi
      .fn()
      .mockResolvedValueOnce(page(photos.slice(0, 1)))
      .mockRejectedValueOnce({ code: 'unavailable' })
      .mockResolvedValue(page(photos.slice(0, 1)))
    client['Parties.SetExcluded'] = vi.fn(() => Promise.reject({ code: 'conflict' }))
    render()
    await wait(() => expect(find('.party-secondary-files button:last-child')).toBeTruthy())
    find('.party-secondary-files button:last-child').click()
    await wait(() => expect(button(p.restoreItem)?.disabled).toBe(false))
    button(p.restoreItem).click()
    const alerts = () =>
      [...document.querySelectorAll('[role="dialog"] [role="alert"]')].map(
        (node) => node.querySelector('span').textContent
      )
    await wait(() => expect(alerts()).toEqual([p.error_conflict, p.error_unavailable]))
    button(p.retry, find('[role="dialog"]')).click()
    await wait(() => expect(alerts()).toEqual([p.error_conflict]))
    expect(client['Parties.SetExcluded']).toHaveBeenCalledTimes(1)
    client['Parties.SetExcluded'].mockResolvedValue({ revision: 1 })
    button(p.restoreItem).click()
    await wait(() => expect(alerts()).toEqual([]))
  })
)

it.live('finds a chosen account past the first page and gives up only when it is gone', () =>
  workspace('late-account', async ({ client, render }) => {
    const owner = await client['Parties.Get']()
    const row = (accountId) => ({
      accountId,
      owner,
      ...source,
      account: accountId,
      url: `https://www.instagram.com/${accountId}/`
    })
    let late = true
    const second = Promise.withResolvers()
    client['Parties.Profiles'] = async ({ cursor, limit }) => {
      if (!cursor) {
        return { ...page([row('early')]), next: 'more', total: 2 }
      }
      if (limit === 100) {
        await second.promise
      }
      return page(late ? [row('late')] : [])
    }
    render()
    await wait(() => expect(button(p.moreAccounts)?.disabled).toBe(false))
    button(p.moreAccounts).click()
    await wait(() => expect(find('.party-filters option[value="late"]')).toBeTruthy())
    const filter = find('.party-filters select')
    filter.value = 'late'
    filter.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => expect(button(p.moveAccount)?.disabled).toBe(false))
    // The screen remembers the filter, but a new visit starts with one page of accounts.
    render(null)
    await wait(() => expect(find('.party-page')).toBeNull())
    render()
    const option = () => find('.party-filters option[value="late"]')?.textContent
    await wait(() => expect(option()).toBe(p.loading))
    expect(button(p.moveAccount).disabled).toBe(true)
    second.resolve()
    await wait(() => expect(option()).toBe('Instagram · late'))
    expect(button(p.moveAccount).disabled).toBe(false)
    late = false
    render(null)
    await wait(() => expect(find('.party-page')).toBeNull())
    render()
    await wait(() => expect(option()).toBe(p.accountUnavailable))
    expect(button(p.moveAccount).disabled).toBe(true)
  })
)

it.live('offers a former account only in the saved evidence filter', () =>
  workspace('former-records', async ({ client, render }) => {
    const owner = await client['Parties.Get']()
    client['Parties.Profiles'] = async () =>
      page([
        {
          ...source,
          owner,
          accountId: 'old',
          standing: 'historical',
          url: 'https://www.instagram.com/publisher/'
        }
      ])
    client['Parties.SocialEvidence'] = vi.fn(async () => page([]))
    render()
    await wait(() => expect(find('.party-social-trigger')).toBeTruthy())
    find('.party-social-trigger').click()
    await wait(() => expect(find('.party-social-panel select')).toBeTruthy())
    const former = () => find('.party-social-panel option[value="old"]')
    expect(former()).toBeNull()
    button(en.partySocial.evidence).click()
    await wait(() => expect(former()?.textContent).toContain(en.partyAccounts.former))
    const select = former().parentElement
    select.value = 'old'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() =>
      expect(client['Parties.SocialEvidence']).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'old' })
      )
    )
  })
)

it.live('names what a collection still needs and moves focus there', () =>
  workspace('collect', async ({ client, render }) => {
    client['Parties.Collect'] = vi.fn()
    client['Parties.SocialEvidence'] = vi.fn(async ({ search }) =>
      search
        ? new Promise(() => undefined)
        : page([{ id: 'r', kind: 'caption', site: 'x', observedAt: 1, text: 'One' }])
    )
    render()
    await wait(() => expect(find('.party-social-trigger')).toBeTruthy())
    await wait(() => expect(find('.party-filters option[value="one"]')).toBeTruthy())
    find('.party-social-trigger').click()
    const start = () => button(en.partySocial.start)
    const reason = () =>
      document.getElementById(start().getAttribute('aria-describedby'))?.textContent
    await wait(() => expect(reason()).toBe(en.partySocial.missing_account))
    expect(start().getAttribute('aria-disabled')).toBe('true')
    start().click()
    const select = find('.party-social-panel select')
    expect(document.activeElement).toBe(select)
    select.value = 'one'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => expect(reason()).toBe(en.partySocial.missing_listing))
    start().click()
    expect(document.activeElement).toBe(find('.party-social-options input'))
    expect(client['Parties.Collect']).not.toHaveBeenCalled()
    document.activeElement.click()
    await wait(() => expect(start().getAttribute('aria-disabled')).toBe('false'))
    // Saved records keep their previous rows during a search in the same way.
    button(en.partySocial.evidence).click()
    await wait(() => expect(find('.party-social-text')).toBeTruthy())
    input(find('.party-social-search input'), 'tw')
    input(find('.party-social-search input'), 'two')
    await wait(() => expect(client['Parties.SocialEvidence']).toHaveBeenCalledTimes(2))
    expect(find('.party-social-text')?.textContent).toBe('One')
    expect(find('.party-social-list').inert).toBe(true)
  })
)

it.live('leaves out a count of zero while the library refreshes', () =>
  workspace('scanning', async ({ client, render }) => {
    client['Parties.Status'] = async () => ({ revision: 1, pending: 0, scanning: true })
    render()
    await wait(() => expect(find('.party-index [role="status"]')?.textContent).toBe(p.refreshing))
  })
)

const pressKey = (target, key, options = {}) => {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...options
  })
  target.dispatchEvent(event)
  return event
}

const pressEscape = (target, options) => pressKey(target, 'Escape', options)

it.live('steps from Close with arrows and keeps focus at both ends', () =>
  workspace('viewer-arrows', async ({ render }) => {
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
    const tile = document.querySelectorAll('.party-tile')[1]
    tile.click()
    await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
    expect(button(p.previous).getAttribute('aria-keyshortcuts')).toBe('ArrowLeft')
    expect(button(p.next).getAttribute('aria-keyshortcuts')).toBe('ArrowRight')
    const step = async (key, file, focus) => {
      expect(pressKey(document.activeElement, key).defaultPrevented).toBe(true)
      await wait(() => expect(find('.party-inspector h2')?.textContent).toBe(file))
      expect(document.activeElement).toBe(button(focus))
    }
    await step('ArrowLeft', 'lake.jpg', p.closeViewer)
    expect(pressKey(document.activeElement, 'ArrowLeft').defaultPrevented).toBe(false)
    await step('ArrowRight', 'trail.jpg', p.next)
    await step('ArrowRight', 'ridge.jpg', p.closeViewer)
    expect(pressKey(document.activeElement, 'ArrowRight').defaultPrevented).toBe(false)
    await step('ArrowLeft', 'trail.jpg', p.previous)
    pressEscape(document.activeElement)
    await wait(() => expect(document.activeElement).toBe(tile))
  })
)

const playerPopup = () => {
  const popup = document.createElement('div')
  popup.hidden = true
  popup.setAttribute('inert', '')
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  popup.append(menu)
  return popup
}

it.live('keeps viewer arrows working beside a hidden player menu and yields to an open menu', () =>
  workspace('viewer-menu', async ({ render }) => {
    render()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    find('.party-tile').click()
    await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
    const close = document.activeElement
    const popup = playerPopup()
    const open = playerPopup()
    open.hidden = false
    open.removeAttribute('inert')
    find('.party-selected').append(popup, open)
    expect(pressKey(close, 'ArrowRight').defaultPrevented).toBe(false)
    open.remove()
    expect(pressKey(close, 'ArrowRight').defaultPrevented).toBe(true)
    await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
  })
)

it.live('leaves arrows to other controls, overlays and modified shortcuts', () =>
  workspace('viewer-controls', async ({ render }) => {
    render()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    find('.party-tile').click()
    await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
    const close = document.activeElement
    for (const flag of ['shiftKey', 'metaKey', 'altKey', 'ctrlKey', 'isComposing', 'repeat']) {
      expect(pressKey(close, 'ArrowRight', { [flag]: true }).defaultPrevented).toBe(false)
    }
    const panel = find('.party-selected')
    for (const tag of ['input', 'textarea', 'select', 'video', 'audio']) {
      const field = document.createElement(tag)
      panel.append(field)
      expect(pressKey(field, 'ArrowRight').defaultPrevented).toBe(false)
      field.remove()
    }
    const group = document.createElement('div')
    const child = document.createElement('button')
    group.append(child)
    panel.append(group)
    for (const role of ['tablist', 'slider', 'textbox']) {
      group.setAttribute('role', role)
      expect(pressKey(child, 'ArrowRight').defaultPrevented).toBe(false)
    }
    group.removeAttribute('role')
    group.setAttribute('contenteditable', 'true')
    expect(pressKey(child, 'ArrowRight').defaultPrevented).toBe(false)
    group.setAttribute('role', 'dialog')
    expect(pressKey(close, 'ArrowRight').defaultPrevented).toBe(false)
    group.remove()
    expect(pressKey(find('.party-accounts-trigger'), 'ArrowRight').defaultPrevented).toBe(false)
    // An arrow in the gallery moves the tile focus, never the open viewer.
    const tiles = Array.from(document.querySelectorAll('.party-tile'))
    const bounds = tiles.map((tile, index) =>
      vi.spyOn(tile, 'getBoundingClientRect').mockReturnValue(new DOMRect(index * 150, 0, 140, 120))
    )
    try {
      tiles[0].focus()
      expect(pressKey(tiles[0], 'ArrowRight').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(tiles[1])
      await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('lake.jpg'))
    } finally {
      for (const box of bounds) {
        box.mockRestore()
      }
    }
  })
)

it.live('reads saved comments for the open picture only and returns to the same tile', () =>
  workspace('picture-comments', async ({ client, render }) => {
    const canyon = {
      ...photos[1],
      path: '/fixture/Red canyon.jpg',
      sources: [{ site: 'x', account: 'moth_studio', listing: 'media' }]
    }
    const items = [photos[0], canyon, photos[2]]
    client['Parties.Library'].mockImplementation(async () => page(items))
    client['Parties.OpenMedia'] = async ({ itemId }) => items.find((row) => row.id === itemId)
    client['Parties.Collect'] = vi.fn()
    client['Parties.SocialEvidence'] = vi.fn(async ({ itemId, section }) =>
      page(
        itemId === canyon.id && section === 'comments'
          ? [
              {
                id: 'one',
                kind: 'comment',
                account: 'trail_reader',
                site: 'x',
                text: 'I remember that bend in the trail.',
                observedAt: 1
              }
            ]
          : []
      )
    )
    render()
    await wait(() =>
      expect(document.querySelectorAll('.party-masonry .party-tile')).toHaveLength(3)
    )
    const visit = async (index, item) => {
      const tile = document.querySelectorAll('.party-tile')[index]
      tile.focus()
      tile.click()
      await wait(() =>
        expect(find('.party-inspector h2')?.textContent).toBe(item.path.split('/').at(-1))
      )
      expect(find('.party-viewer-source').textContent).toContain(item.sources[0].account)
      const details = find('details.party-social-disclosure')
      details.open = true
      details.dispatchEvent(new Event('toggle'))
      await wait(() => expect(button(en.partySocial.section.comments, details)).toBeTruthy())
      button(en.partySocial.section.comments, details).click()
      await wait(() =>
        expect(client['Parties.SocialEvidence']).toHaveBeenCalledWith({
          partyId: 'picture-comments',
          itemId: item.id,
          section: 'comments',
          limit: 24
        })
      )
      if (item === canyon) {
        await wait(() =>
          expect(details.textContent).toContain('I remember that bend in the trail.')
        )
      } else {
        await wait(() => expect(details.textContent).toContain(en.partySocial.emptyEvidence))
        expect(details.textContent).not.toContain('I remember that bend in the trail.')
      }
      pressEscape(document.activeElement)
      await wait(() => expect(document.activeElement).toBe(tile))
    }
    await visit(1, canyon)
    await visit(2, items[2])
    expect(client['Parties.Collect']).not.toHaveBeenCalled()
    expect(
      client['Parties.UpdateParty'].mock.calls.every(([input]) => input.action === 'status')
    ).toBe(true)
  })
)

const signal = (name, target = document.body) =>
  target.dispatchEvent(
    name === 'wheel'
      ? new WheelEvent(name, { bubbles: true, deltaY: 120 })
      : new PointerEvent(name, { bubbles: true })
  )

const returnAfterNewFile = (goOn) =>
  workspace(`viewer-page-change-${goOn}`, async ({ client, render }) => {
    let revision = 1
    const next = Promise.withResolvers()
    const newest = { ...photos[0], id: 'newest', path: '/fixture/newest.jpg' }
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    const profiles = client['Parties.Profiles']
    client['Parties.Profiles'] = async (input) => ({ ...(await profiles(input)), revision })
    client['Parties.Library'].mockImplementation(async ({ cursor }) => {
      if (revision === 1) {
        return page(photos)
      }
      if (cursor === 'rest') {
        return next.promise
      }
      return { ...page([newest, ...photos.slice(0, 2)], revision), total: 4, next: 'rest' }
    })
    render()
    const tile = () => find('.party-tile[data-item="ridge"]')
    await wait(() => expect(tile()).toBeTruthy())
    tile().click()
    await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
    revision = 2
    await wait(() => expect(find('.party-tile[data-item="newest"]')).toBeTruthy())
    expect(tile()).toBeNull()
    if (goOn) {
      button(p.closeViewer).click()
    } else {
      pressEscape(document.activeElement)
    }
    const requests = () => client['Parties.Library'].mock.calls.filter(([query]) => query.cursor)
    await wait(() => expect(requests()).toHaveLength(1))
    const heading = find('.party-gallery-heading h2')
    expect(document.activeElement).toBe(heading)
    const other = find('.party-tile[data-item="newest"]')
    if (goOn === 'focus') {
      other.focus()
    } else if (goOn === 'wheel') {
      signal('wheel')
    }
    next.resolve({ ...page([photos[2]], revision), total: 4 })
    await wait(() => expect(tile()).toBeTruthy())
    expect(document.activeElement).toBe({ focus: other, wheel: heading }[goOn] ?? tile())
    expect(requests()).toHaveLength(1)
  })

it.live(
  'finds the original tile when a new file pushes it onto the next page while viewing it',
  () => returnAfterNewFile()
)

it.live('respects a newer focus choice while returning to a tile on the next page', () =>
  returnAfterNewFile('focus')
)

it.live('stays where someone scrolled to while returning to a tile on the next page', () =>
  returnAfterNewFile('wheel')
)

/** Long enough for a late focus: the page itself waits up to two frames before it moves one. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 80))
const tileOf = (id) => find(`.party-tile[data-item="${id}"]`)
const librarySearch = () => find('.party-library-search input')
const scrollPane = () => find('.party-page').parentElement

/**
 * Sixty pictures on two pages. Each is 100 pixels high in a pane of 300 pixels, so the scroll
 * position shows where a return went.
 */
const longLibrary = (id, check) =>
  workspace(id, async (context) => {
    const { client, render } = context
    const rows = Array.from({ length: 60 }, (_, index) => ({
      ...photos[0],
      id: `tile-${index + 1}`,
      path: `/fixture/tile-${index + 1}.jpg`
    }))
    const live = { revision: 1 }
    const read = async ({ search = '', cursor }) => {
      const found = rows.filter(({ path }) => path.includes(search))
      return {
        ...page(cursor ? found.slice(48) : found.slice(0, 48), live.revision),
        total: found.length,
        next: !cursor && found.length > 48 ? 'rest' : null
      }
    }
    client['Parties.Status'] = async () => ({ revision: live.revision, pending: 0 })
    const profiles = client['Parties.Profiles']
    client['Parties.Profiles'] = async (query) => ({
      ...(await profiles(query)),
      revision: live.revision
    })
    client['Parties.Mapped'].mockImplementation(async () => page([], live.revision))
    client['Parties.OpenMedia'] = async ({ itemId }) =>
      [...rows, ...photos].find((row) => row.id === itemId)
    const library = client['Parties.Library'].mockImplementation(read)
    const original = Element.prototype.getBoundingClientRect
    const boxes = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function () {
        if (this === find('.party-page')?.parentElement) {
          return new DOMRect(0, 0, 900, 300)
        }
        const index = this.matches('.party-tile')
          ? [...document.querySelectorAll('.party-tile')].indexOf(this)
          : -1
        return index < 0
          ? original.call(this)
          : new DOMRect(0, index * 100 - scrollPane().scrollTop, 100, 100)
      })
    try {
      render()
      await wait(() => expect(button(p.loadMore)?.disabled).toBe(false))
      button(p.loadMore).click()
      await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(60))
      await check({ ...context, library, live, read, rows })
    } finally {
      boxes.mockRestore()
    }
  })

/** Leaves the library at picture 51 and comes back while its second page is still being read. */
const holdLibrary = async ({ library, read }) => {
  scrollPane().scrollTop = 5000
  // Appearances is another list, so the library starts again with its first page.
  button(p.appearances).click()
  await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
  scrollPane().scrollTop = 0
  const held = Promise.withResolvers()
  library.mockClear()
  library.mockImplementation(async (query) => {
    if (query.cursor) {
      await held.promise
    }
    return read(query)
  })
  button(p.library).focus()
  button(p.library).click()
  await wait(() => expect(library.mock.calls.filter(([{ cursor }]) => cursor)).toHaveLength(1))
  expect(document.querySelectorAll('.party-tile')).toHaveLength(48)
  return held
}

it.live('returns from another tab to a picture on the second page', () =>
  longLibrary('tab-return', async (context) => {
    const held = await holdLibrary(context)
    expect(document.activeElement).toBe(button(p.library))
    held.resolve()
    await wait(() => expect(document.activeElement).toBe(tileOf('tile-51')))
    expect(scrollPane().scrollTop).toBe(5000)
  })
)

for (const [name, act, focused] of [
  ['someone moves to the search field', () => librarySearch().focus(), librarySearch],
  ['someone points somewhere', () => signal('pointerdown'), () => button(p.library)],
  ['someone scrolls', () => signal('wheel'), () => button(p.library)]
]) {
  it.live(`leaves focus and scroll alone when ${name} before the library is back`, () =>
    longLibrary(`library-${name.replaceAll(' ', '-')}`, async (context) => {
      const held = await holdLibrary(context)
      act()
      scrollPane().scrollTop = 700
      held.resolve()
      await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(60))
      await settle()
      expect(document.activeElement).toBe(focused())
      expect(scrollPane().scrollTop).toBe(700)
      // The place that someone chose instead is the one to return to from now on.
      context.library.mockImplementation(context.read)
      button(p.mapped).click()
      await wait(() => expect(find('.party-tile')).toBeNull())
      scrollPane().scrollTop = 0
      button(p.library).click()
      await wait(() => expect(document.activeElement).toBe(tileOf('tile-8')))
      expect(scrollPane().scrollTop).toBe(700)
    })
  )
}

it.live('keeps the picture that someone opens while more pages of an earlier place load', () =>
  longLibrary('library-newer-tile', async (context) => {
    const held = await holdLibrary(context)
    scrollPane().scrollTop = 200
    const newer = tileOf('tile-4')
    newer.click()
    await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
    held.resolve()
    await settle()
    expect(document.activeElement).toBe(button(p.closeViewer))
    expect(find('.party-inspector h2').textContent).toBe('tile-4.jpg')
    expect(scrollPane().scrollTop).toBe(200)
    button(p.closeViewer).click()
    await wait(() => expect(document.activeElement).toBe(newer))
    expect(scrollPane().scrollTop).toBe(200)
  })
)

it.live('keeps typing in the search while more pages of an earlier place load', () =>
  longLibrary('library-newer-search', async (context) => {
    const held = await holdLibrary(context)
    librarySearch().focus()
    // The picture to return to is part of this search as well.
    input(librarySearch(), 'tile-5')
    held.resolve()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(11))
    await settle()
    expect(tileOf('tile-51')).toBeTruthy()
    expect(document.activeElement).toBe(librarySearch())
    expect(scrollPane().scrollTop).toBe(0)
  })
)

for (const next of ['search', 'retry']) {
  it.live(
    next === 'search'
      ? 'searches after a failed return without going to the old picture'
      : 'goes back to the picture after a failed page was read again',
    () =>
      longLibrary(`library-error-${next}`, async (context) => {
        const held = await holdLibrary(context)
        held.reject({ code: 'unavailable' })
        await wait(() => expect(find('.party-view-content > [role="alert"]')).toBeTruthy())
        context.library.mockImplementation(context.read)
        if (next === 'search') {
          librarySearch().focus()
          input(librarySearch(), 'tile-5')
          await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(11))
          await settle()
          expect(tileOf('tile-51')).toBeTruthy()
          expect(document.activeElement).toBe(librarySearch())
          return
        }
        const retry = button(p.retry)
        retry.focus()
        signal('pointerdown', retry)
        retry.click()
        await wait(() => expect(document.activeElement).toBe(tileOf('tile-51')))
        expect(scrollPane().scrollTop).toBe(5000)
      })
  )
}

for (const goOn of [false, true]) {
  it.live(
    goOn
      ? 'does not leave the search for the picture behind Back to saved files'
      : 'waits on the heading and returns to the picture behind Back to saved files',
    () =>
      longLibrary(`trail-${goOn}`, async ({ client, library, live, read }) => {
        const owner = { ...(await client['Parties.Get']()), partialPosts: 1 }
        client['Parties.Get'] = async () => owner
        live.revision = 2
        await wait(() => expect(find('.party-partial-posts')).toBeTruthy())
        scrollPane().scrollTop = 5000
        find('.party-partial-posts').click()
        const back = () => button(en.partyPostDetail.backToFiles)
        await wait(() => expect(document.activeElement).toBe(back()))
        // Something changed in the meantime, so the library must be read again.
        const posts = client['Parties.Mapped'].mock.calls.length
        live.revision = 3
        await wait(() => expect(client['Parties.Mapped'].mock.calls.length).toBeGreaterThan(posts))
        const held = Promise.withResolvers()
        library.mockClear()
        library.mockImplementation(async (query) => {
          await held.promise
          return read(query)
        })
        scrollPane().scrollTop = 0
        back().click()
        await wait(() => expect(library).toHaveBeenCalled())
        await settle()
        // The button is gone. The page must not pick a control of its own during the read.
        expect(back()).toBeUndefined()
        expect(document.activeElement).toBe(find('.party-gallery-heading h2'))
        if (goOn) {
          librarySearch().focus()
        }
        held.resolve()
        await settle()
        await wait(() =>
          expect(document.activeElement).toBe(goOn ? librarySearch() : tileOf('tile-51'))
        )
        expect(scrollPane().scrollTop).toBe(goOn ? 0 : 5000)
      })
  )
}

for (const action of ['hide', 'move']) {
  it.live(`forgets the place of a picture when a successful ${action} closes it`, () =>
    longLibrary(`place-${action}`, async ({ client, live, rows }) => {
      client['Parties.Details'] = async () => page([], live.revision)
      client['Parties.SetExcluded'] = vi.fn(async ({ itemId }) => {
        rows.splice(
          rows.findIndex((row) => row.id === itemId),
          1
        )
        live.revision += 1
        return { revision: live.revision }
      })
      client['Parties.MoveMedia'].mockResolvedValue({ cancelled: false, moved: 1 })
      if (action === 'move') {
        find('.party-file-select').click()
        await wait(() => expect(find('.party-move-bar')).toBeTruthy())
      }
      scrollPane().scrollTop = 4000
      tileOf('tile-42').click()
      await wait(() => expect(button(p.exclude)?.disabled).toBe(false))
      if (action === 'move') {
        find('.party-move-bar button:last-child').click()
      } else {
        button(p.exclude).click()
      }
      await wait(() => expect(find('.party-viewer')).toBeNull())
      await wait(() =>
        expect(document.activeElement).toBe(
          find(action === 'move' ? '.party-move-feedback' : '.party-removal-feedback')
        )
      )
      // Look at another part of the library, then visit Posts.
      scrollPane().scrollTop = 200
      button(p.mapped).click()
      await wait(() => expect(find('.party-tile')).toBeNull())
      scrollPane().scrollTop = 0
      button(p.library).click()
      await wait(() => expect(document.activeElement).toBe(tileOf('tile-3')))
      expect(scrollPane().scrollTop).toBe(200)
    })
  )
}

for (const goOn of ['nothing', 'parked', 'dialog', 'search', 'wheel']) {
  it.live(
    {
      nothing: 'opens the video again after its transcript',
      parked: 'restores a video while the transcript player still has a hidden menu',
      dialog: 'leaves a dialog above the hidden transcript menu in charge of the return',
      search: 'keeps a search that was edited before the video of a transcript is back',
      wheel: 'leaves the video closed when someone scrolls before the library is back'
    }[goOn],
    () =>
      workspace(`transcript-${goOn}`, async ({ client, render }) => {
        const video = { id: 'clip', kind: 'video', path: '/fixture/clip.mp4', taskId: 'clip' }
        const files = [{ ...photos[0], ...video }, ...photos]
        const read = async ({ search = '' }) =>
          page(files.filter(({ path }) => path.includes(search)))
        const library = client['Parties.Library'].mockImplementation(read)
        client['Parties.OpenMedia'] = async ({ itemId }) => files.find((row) => row.id === itemId)
        render()
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(4))
        input(librarySearch(), 'clip')
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(1))
        tileOf('clip').click()
        await wait(() => expect(button(en.transcript.title)).toBeTruthy())
        button(en.transcript.title).click()
        expect(fixture.navigate.mock.lastCall[0].params).toEqual({ downloadId: 'clip' })
        render(null)
        await wait(() => expect(find('.party-page')).toBeNull())

        const held = Promise.withResolvers()
        library.mockClear()
        library.mockImplementation(async (query) => {
          await held.promise
          return read(query)
        })
        // The outgoing transcript player stays mounted through the first render of the library.
        const popup = playerPopup()
        const dialog = document.createElement('div')
        dialog.setAttribute('role', 'dialog')
        if (goOn === 'parked' || goOn === 'dialog') {
          document.body.append(popup)
        }
        if (goOn === 'dialog') {
          document.body.append(dialog)
        }
        try {
          render()
          await wait(() => expect(library).toHaveBeenCalled())
          expect(librarySearch().value).toBe('clip')
        } finally {
          popup.remove()
          dialog.remove()
        }
        if (goOn === 'search') {
          librarySearch().focus()
          input(librarySearch(), 'lake')
        } else if (goOn === 'wheel') {
          signal('wheel')
          scrollPane().scrollTop = 40
        }
        held.resolve()
        await wait(() => expect(find('.party-gallery').inert).toBe(false))
        await settle()
        if (goOn === 'nothing' || goOn === 'parked') {
          await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
          expect(find('.party-inspector h2').textContent).toBe('clip.mp4')
          return
        }
        expect(find('.party-viewer')).toBeNull()
        expect(document.activeElement).toBe(goOn === 'search' ? librarySearch() : document.body)
        expect(scrollPane().scrollTop).toBe(goOn === 'wheel' ? 40 : 0)
        // The same history entry again: the return is over, and so is the search it began with.
        render(null)
        await wait(() => expect(find('.party-page')).toBeNull())
        render()
        await wait(() => expect(find('.party-tile')).toBeTruthy())
        await settle()
        expect(librarySearch().value).toBe(goOn === 'search' ? 'lake' : 'clip')
        expect(find('.party-viewer')).toBeNull()
      })
  )
}

it.live('closes the viewer with Escape and returns to its tile', () =>
  workspace('escape', async ({ render }) => {
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
    const tile = document.querySelectorAll('.party-tile')[1]
    tile.click()
    await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
    expect(pressEscape(document.activeElement).defaultPrevented).toBe(true)
    await wait(() => expect(find('.party-selected')).toBeNull())
    expect(document.activeElement).toBe(tile)
    // Without a viewer the key belongs to the page again.
    await wait(() => expect(pressEscape(tile).defaultPrevented).toBe(false))
  })
)

it.live('leaves the viewer open while something above it takes Escape', () =>
  workspace('escape-above', async ({ render }) => {
    render()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    find('.party-tile').click()
    await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
    const viewer = find('.party-viewer')
    // React needs a turn to remove a viewer that did close.
    const stays = async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(find('.party-viewer')).toBe(viewer)
    }
    const claimed = (event) => event.preventDefault()
    document.addEventListener('keydown', claimed)
    pressEscape(document.activeElement)
    document.removeEventListener('keydown', claimed)
    await stays()

    pressEscape(document.activeElement, { isComposing: true })
    pressEscape(document.activeElement, { repeat: true })
    pressEscape(document.activeElement, { shiftKey: true })
    await stays()

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: viewer })
    pressEscape(document.activeElement)
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
    await stays()

    // A search in the gallery closes the viewer by itself, so this needs a field of its own.
    const field = document.createElement('input')
    find('.party-page').append(field)
    field.value = 'lake'
    pressEscape(field)
    await stays()
    field.value = ''

    const exclusions = [...document.querySelectorAll('.party-secondary-files button')].at(-1)
    exclusions.click()
    await wait(() => expect(find('[role="dialog"]')).toBeTruthy())
    pressEscape(document.body)
    await wait(() => expect(find('[role="dialog"]')).toBeNull())
    await stays()
    pressEscape(field)
    field.remove()
    await wait(() => expect(find('.party-selected')).toBeNull())
  })
)

it.live('marks the total of a heading as pending until the new search has answered', () =>
  workspace('pending-total', async ({ client, render }) => {
    const pending = Promise.withResolvers()
    client['Parties.Library'].mockImplementation(async ({ search }) =>
      search === 'lake' ? pending.promise : page(search ? [] : photos)
    )
    render()
    const heading = () => find('.party-gallery-heading h2')
    const count = () => heading().querySelector('.party-count')
    await wait(() => expect(count()?.textContent.trim()).toBe('3'))
    expect(count().hasAttribute('aria-hidden')).toBe(false)
    expect(heading().textContent).not.toContain(p.loading)
    const field = find('.party-library-search input')
    const isPending = (total) => {
      expect(count()?.textContent.trim()).toBe(total)
      expect(count().getAttribute('aria-hidden')).toBe('true')
      expect(count().className).toContain('opacity')
      expect(heading().querySelector('.sr-only').textContent).toBe(p.loading)
    }
    input(field, 'nothing')
    await wait(() => isPending('3'))
    await wait(() => expect(count()?.textContent.trim()).toBe('0'))
    expect(count().hasAttribute('aria-hidden')).toBe(false)
    // An empty list has no rows to dim, but its total keeps its place too.
    input(field, 'lake')
    await wait(() => expect(client['Parties.Library'].mock.lastCall[0].search).toBe('lake'))
    await wait(() => isPending('0'))
    pending.resolve(page([photos[0]]))
    await wait(() => expect(count()?.textContent.trim()).toBe('1'))
    expect(count().hasAttribute('aria-hidden')).toBe(false)
    expect(heading().textContent).not.toContain(p.loading)
  })
)

it.live('counts the files queued for one post with a Parties text', () =>
  workspace('recover-one', async ({ client, render }) => {
    const url = 'https://www.instagram.com/publisher/'
    const post = {
      ...source,
      standing: 'live',
      url,
      profileUrl: url,
      author: null,
      expected: 2,
      saved: 1
    }
    client['Parties.Mapped'].mockResolvedValue(
      page([{ ...post, id: 'a', post: 'First', coverage: 'partial', repair: 'repeat' }])
    )
    client['Parties.RecoverPost'] = vi.fn(async () => 1)
    render()
    await wait(() => expect(button(p.mapped)).toBeTruthy())
    button(p.mapped).click()
    await wait(() => expect(button(en.download.downloadBtn)).toBeTruthy())
    button(en.download.downloadBtn).click()
    await wait(() =>
      expect(
        [...document.querySelectorAll('.party-view-content [role="status"]')].map(
          (node) => node.textContent
        )
      ).toContain('Files queued: 1')
    )
  })
)

it.live('offers for each incomplete post only what can bring its files back', () =>
  workspace('repair-offers', async ({ client, render }) => {
    const url = 'https://www.instagram.com/publisher/'
    const post = {
      ...source,
      standing: 'live',
      url,
      profileUrl: url,
      author: null,
      expected: 2,
      saved: 1
    }
    const rows = [
      ['a', 'partial', 'repeat', en.download.downloadBtn],
      ['b', 'unavailable', 'missing', p.planDownload],
      ['c', 'partial', 'partial', p.planDownload],
      ['d', 'partial', 'copied', p.repairCopied],
      ['e', 'partial', 'unreadable', p.repairUnreadable],
      ['f', 'saved', undefined, undefined]
    ]
    client['Parties.Mapped'].mockResolvedValue(
      page(rows.map(([id, coverage, repair]) => ({ ...post, id, post: id, coverage, repair })))
    )
    render()
    await wait(() => expect(button(p.mapped)).toBeTruthy())
    button(p.mapped).click()
    await wait(() => expect(document.querySelectorAll('.party-post')).toHaveLength(6))
    const posts = [...document.querySelectorAll('.party-post')]
    for (const [index, [id, , repair, offer]] of rows.entries()) {
      const reason = repair === 'copied' || repair === 'unreadable'
      const buttons = [...posts[index].querySelectorAll('button:not(.party-post-open)')].map(
        (node) => node.textContent
      )
      expect(buttons, id).toEqual(offer && !reason ? [offer] : [])
      if (reason) {
        expect(posts[index].textContent, id).toContain(offer)
      }
    }
  })
)

for (const [name, counts, reason] of [
  ['a download that is running', { queued: 1 }, p.repairQueued],
  ['a download that is gone', { unavailable: 1 }, p.repairGone],
  ['files that are back', {}, p.repairDone]
]) {
  it.live(`gives the reason on the post when a repeat starts nothing: ${name}`, () =>
    workspace(`repair-zero-${name}`, async ({ client, render }) => {
      const url = 'https://www.instagram.com/publisher/'
      const post = {
        ...source,
        standing: 'live',
        url,
        profileUrl: url,
        author: null,
        expected: 2,
        saved: 1
      }
      client['Parties.Mapped'].mockResolvedValue(
        page(
          ['a', 'b'].map((id) => ({
            ...post,
            id,
            post: id,
            coverage: 'partial',
            repair: 'repeat'
          }))
        )
      )
      client['Parties.RecoverPost'] = vi.fn(async () => 0)
      client['Parties.PreviewRecovery'] = vi.fn(async () => ({
        token: 'unused',
        eligible: 0,
        queued: 0,
        unavailable: 0,
        failed: 0,
        ...counts
      }))
      render()
      await wait(() => expect(button(p.mapped)).toBeTruthy())
      button(p.mapped).click()
      await wait(() => expect(button(en.download.downloadBtn)).toBeTruthy())
      const [first, second] = document.querySelectorAll('.party-post')
      const press = button(en.download.downloadBtn, first)
      press.focus()
      press.click()
      await wait(() => expect(first.querySelector('[role="status"]')?.textContent).toBe(reason))
      expect(client['Parties.PreviewRecovery'].mock.calls[0][0]).toMatchObject({ mappedId: 'a' })
      expect(document.body.textContent).not.toContain('Files queued: 0')
      // The button of this post can do nothing more. Its reason takes the place and the focus.
      expect(button(en.download.downloadBtn, first)).toBeUndefined()
      await wait(() => expect(document.activeElement).toBe(first.querySelector('[role="status"]')))
      expect(button(en.download.downloadBtn, second)).toBeTruthy()
    })
  )
}

for (const [name, open, call, answer] of [
  [
    'link dialog',
    ({ render }) =>
      render(createElement(PartyLinkDialog, { close: vi.fn(), taskIds: ['download'] })),
    'Parties.Find',
    () => page([guest])
  ],
  [
    'saved profiles',
    ({ render }) => {
      fixture.link = 'https://www.instagram.com/publisher/'
      render()
    },
    'Parties.Profiles',
    () => page([])
  ],
  [
    'subject picker',
    async ({ render }) => {
      render()
      await wait(() => expect(button(p.appearances)).toBeTruthy())
      button(p.appearances).click()
      await wait(() => expect(button(p.changeTarget)).toBeTruthy())
      button(p.changeTarget).click()
    },
    'Parties.Find',
    () => page([guest])
  ]
]) {
  it.live(`asks once after a pause in typing, and at once on Enter, in the ${name}`, () =>
    workspace(`delay-${name.replace(' ', '-')}`, async ({ client, render }) => {
      client[call] = vi.fn(async () => answer())
      await open({ render })
      const field = () => find('.party-target-picker input, [role="dialog"] input[type="search"]')
      await wait(() => expect(field()).toBeTruthy())
      const searches = () => client[call].mock.calls.map(([query]) => query.search).filter(Boolean)
      for (const text of ['r', 're', 'rei']) {
        input(field(), text)
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      await wait(() => expect(searches()).toEqual(['rei']))
      input(field(), 'reiko')
      await new Promise((resolve) => setTimeout(resolve, 10))
      const pressed = performance.now()
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await wait(() => expect(searches()).toEqual(['rei', 'reiko']))
      expect(performance.now() - pressed).toBeLessThan(200)
      // The timer of the same text must not ask again.
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(searches()).toEqual(['rei', 'reiko'])
    })
  )
}

it.live('reviews a mixed paste offline, opens the evidence and applies only the selected row', () =>
  workspace('discover', async ({ client, render }) => {
    const d = en.partyDiscovery
    const a = en.partyAccounts
    const url = 'https://x.com/rei'
    const candidate = { id: 'one', version: 1, evidenceId: 'input', runId: 'r' }
    const row = {
      id: 'input',
      runId: 'r',
      candidate,
      problem: 'eligible',
      site: 'x',
      account: 'rei',
      acquired: 1,
      position: 1,
      source: 'paste',
      parser: 'profiles/1',
      original: url,
      url,
      state: 'pending',
      files: 2,
      posts: 1,
      score: 4,
      contradictions: 0,
      origins: 1,
      neighbors: 0,
      native: null,
      observed: null,
      verified: null,
      visible: null
    }
    const invalid = {
      ...row,
      id: 'wrong',
      position: 2,
      account: '',
      url: 'bad',
      original: 'bad',
      problem: 'invalid',
      candidate: null
    }
    const repeat = { ...row, id: 'copy', position: 3, problem: 'duplicate', duplicateOf: 1 }
    let revision = 1
    let reported = { revision, pending: 0 }
    client['Parties.Status'] = async () => reported
    client['Parties.Refresh'] = async () => reported
    client['Parties.Profiles'] = async () => page([], revision)
    client['Parties.Websites'] = async () => page([], revision)
    client['Parties.Library'] = async () => page(photos, revision)
    client['Parties.DiscoverAccounts'] = vi.fn(async () => {
      revision += 1
      return { id: 'r', revision }
    })
    client['Parties.DecideAccount'] = vi.fn(async () => {
      row.state = 'deferred'
      candidate.version++
      revision += 1
      return { revision }
    })
    let held
    const batch = () => page([row, invalid, repeat], revision)
    client['Parties.ReviewAccounts'] = vi.fn(async ({ view }) => {
      if (view === 'run') {
        return held?.promise ?? batch()
      }
      return page(view === 'queue' ? [] : [row], revision)
    })
    client['Parties.ReviewHistory'] = async () => page([], revision)
    client['Parties.PreviewReview'] = vi.fn(async () => ({
      rows: [{ ...row, state: 'unclaimed', owner: null, accountId: null, standing: 'live' }],
      changes: 1,
      files: 2,
      posts: 1,
      revision,
      token: 'selected',
      lost: 0,
      gained: 2,
      existing: 0,
      retainedByAccount: 0,
      retainedByAppearance: 0,
      uncertain: 0
    }))
    client['Parties.ApplyAccounts'] = vi.fn(async () => ({ revision: revision + 1 }))
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(d.title)).toBeTruthy())
    button(d.title).click()
    await wait(() => expect(button(d.add)).toBeTruthy())
    expect(client['Parties.DiscoverAccounts']).not.toHaveBeenCalled()
    button(d.add).click()
    await wait(() => expect(find('.party-discovery textarea')).toBeTruthy())
    const field = find('.party-discovery textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
      field,
      `${url}\nbad\n${url}`
    )
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(() => expect(button(`${d.start} · 3`)).toBeTruthy())
    button(`${d.start} · 3`).click()
    await wait(() => expect(find('.party-discovery').textContent).toContain(a.invalid))
    expect(client['Parties.DiscoverAccounts']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'discover',
      urls: [url, 'bad', url],
      accountIds: [],
      requestId: expect.any(String)
    })
    expect(document.querySelectorAll('.party-review-title input')).toHaveLength(1)
    // Status can catch up between a button press and release. A batch already at that
    // revision must stay interactive. A genuinely newer revision must block stale actions.
    const report = async (pending) => {
      reported = { revision, pending }
      button(p.refresh).click()
      await wait(() =>
        expect(find('.party-index [role="status"]').textContent).toBe(
          p.pendingCount_other.replace('{{count}}', String(pending))
        )
      )
    }
    const reads = () =>
      client['Parties.ReviewAccounts'].mock.calls.filter(([q]) => q.view === 'run')
    held = Promise.withResolvers()
    await report(2)
    expect(reads()).toHaveLength(1)
    expect(button(d.defer).disabled).toBe(false)
    revision += 1
    await report(3)
    await wait(() => expect(reads()).toHaveLength(2))
    expect(button(d.defer).disabled).toBe(true)
    held.resolve(batch())
    held = undefined
    await wait(() => expect(button(d.defer)?.disabled).toBe(false))
    button(d.why).click()
    await wait(() => expect(find('.party-review-evidence')?.textContent).toContain('profiles/1'))
    find('.party-review-title input').click()
    await wait(() => expect(button(`${a.previewLink} · 1`)).toBeTruthy())
    button(d.defer).click()
    await wait(() => expect(find('.party-review-state').textContent).toContain(d.deferred))
    expect(client['Parties.DecideAccount']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'discover',
      candidate,
      action: 'defer',
      requestId: expect.any(String)
    })
    expect(find('.party-review-title input').checked).toBe(false)
    expect(button(`${a.previewLink} · 0`).disabled).toBe(true)
    const readsAfterDefer = reads().length
    await report(4)
    expect(reads()).toHaveLength(readsAfterDefer)
    find('.party-review-title input').click()
    await wait(() => expect(button(`${a.previewLink} · 1`)?.disabled).toBe(false))
    button(`${a.previewLink} · 1`).click()
    await wait(() => expect(button(d.accept)?.disabled).toBe(false))
    expect(client['Parties.PreviewReview']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'discover',
      action: 'accept',
      selection: [candidate]
    })
    expect(client['Parties.ApplyAccounts']).not.toHaveBeenCalled()
    button(d.accept).click()
    await wait(() =>
      expect(client['Parties.ApplyAccounts']).toHaveBeenCalledExactlyOnceWith({ token: 'selected' })
    )
  })
)

it.live('retains the Connections camera across refreshes and isolates cursors and filters', () =>
  workspace('connection-pages', async ({ client, render }) => {
    const created = vi.fn()
    const kill = vi.fn()
    const setGraph = vi.fn()
    vi.stubGlobal('WebGL2RenderingContext', class {})
    vi.doMock('sigma', () => ({
      DEFAULT_STYLES: { nodes: {}, edges: {} },
      Sigma: class {
        constructor(graph) {
          created(graph)
        }
        on() {}
        kill = kill
        setGraph = setGraph
      }
    }))
    vi.doMock('sigma/rendering', () => ({ extremityArrow: () => ({ name: 'arrow' }) }))
    try {
      const item = {
        id: 'fact/one',
        kind: 'fact',
        direction: 'out',
        relation: 'name',
        label: '',
        value: 'Northline',
        acquired: null,
        observed: null,
        choice: 'ready'
      }
      const draw = (revision) =>
        render(
          createElement(PartyConnections, {
            partyId: 'connection-pages',
            generation: 1,
            name: 'Northline',
            revision,
            busy: false
          })
        )
      const refresh = Promise.withResolvers()
      const filtered = Promise.withResolvers()
      const read = vi
        .fn()
        .mockResolvedValueOnce({ ...page([item]), next: 'page-two' })
        .mockResolvedValueOnce({ ...page([{ ...item }]), next: 'page-three' })
        .mockReturnValueOnce(refresh.promise)
        .mockReturnValueOnce(filtered.promise)
      client['Parties.Connections'] = read
      draw(1)
      await wait(() => expect(created).toHaveBeenCalledTimes(1))
      const panel = find('.party-connections')
      button(p.next, panel).click()
      await wait(() => expect(button(p.previous, panel)?.disabled).toBe(false))
      expect(read.mock.lastCall[0].cursor).toBe('page-two')
      const entry = find('.party-connection-open')
      entry.focus()
      draw(2)
      await wait(() => expect(read).toHaveBeenCalledTimes(3))
      expect(read.mock.lastCall[0]).not.toHaveProperty('cursor')
      expect(button(p.next, panel).disabled).toBe(true)
      expect(document.activeElement).toBe(entry)
      expect(setGraph).not.toHaveBeenCalled()
      refresh.resolve(page([{ ...item, id: 'fact/two', value: 'Updated' }], 2))
      await wait(() => expect(setGraph).toHaveBeenCalledTimes(1))
      expect(setGraph.mock.lastCall[0].hasNode('fact/two')).toBe(true)
      expect(created).toHaveBeenCalledTimes(1)
      expect(kill).not.toHaveBeenCalled()
      const kind = find('.party-connection-filter')
      kind.value = 'media'
      kind.dispatchEvent(new Event('change', { bubbles: true }))
      await wait(() => expect(read).toHaveBeenCalledTimes(4))
      expect(read.mock.lastCall[0]).toEqual({
        partyId: 'connection-pages',
        limit: 18,
        kind: 'media'
      })
      expect(find('.party-connection-open')).toBeNull()
      expect(find('.party-network')).toBeNull()
      expect(kill).toHaveBeenCalledTimes(1)
      filtered.resolve(page([], 2))
      await wait(() => expect(panel.textContent).toContain(en.partyDiscovery.empty))
    } finally {
      vi.doUnmock('sigma')
      vi.doUnmock('sigma/rendering')
      vi.unstubAllGlobals()
    }
  })
)

it.live('keeps the same suggestion review available from the Connections list without WebGL', () =>
  workspace('network', async ({ client, render }) => {
    const d = en.partyDiscovery
    const candidate = { id: 'one', version: 1, evidenceId: 'input', runId: 'run' }
    const url = 'https://github.com/rei'
    const profile = {
      id: 'input',
      runId: 'run',
      candidate,
      account: 'rei',
      problem: 'eligible',
      source: 'paste',
      site: 'github',
      acquired: 1,
      observed: null,
      position: 1,
      parser: 'profiles/1',
      original: url,
      url,
      state: 'pending',
      files: 0,
      posts: 0,
      score: 4,
      contradictions: 0,
      origins: 1,
      neighbors: 0,
      native: null,
      verified: null,
      visible: null
    }
    const item = {
      id: 'proposal/one',
      kind: 'suggestion',
      relation: 'proposed',
      direction: 'out',
      source: 'paste',
      site: 'github',
      acquired: 1,
      observed: null,
      candidateId: 'one',
      peerLabel: '',
      label: '',
      value: 'rei',
      choice: 'private',
      url,
      coverage: 'complete'
    }
    let revision = 1
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.Connections'] = vi.fn(async () => page([item]))
    client['Parties.ReviewAccounts'] = vi.fn(async () => page([profile]))
    client['Parties.ReviewHistory'] = async () => page([])
    client['Parties.PreviewReview'] = vi.fn(async () => ({
      rows: [{ ...profile, state: 'unclaimed', owner: null, accountId: null, standing: 'live' }],
      changes: 1,
      files: 0,
      posts: 0,
      revision: 1,
      token: 'one',
      lost: 0,
      gained: 0,
      existing: 0,
      retainedByAccount: 0,
      retainedByAppearance: 0,
      uncertain: 0
    }))
    client['Parties.StartDiscoveryJob'] = vi.fn()
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(d.graph)).toBeTruthy())
    button(d.graph).click()
    await wait(() => expect(find('.party-connections')?.textContent).toContain(d.graphFallback))
    const entry = find('.party-connection-open')
    expect(entry.textContent).toContain('rei')
    entry.focus()
    entry.click()
    await wait(() => expect(button(d.reviewOne)?.disabled).toBe(false))
    const refresh = Promise.withResolvers()
    client['Parties.Connections'].mockReturnValueOnce(refresh.promise)
    revision++
    await wait(() => expect(find('.party-connection-list')?.getAttribute('aria-busy')).toBe('true'))
    expect(find('.party-connection-open')).toBe(entry)
    expect(find('.party-connections').textContent).toContain(d.graphFallback)
    expect(document.activeElement).toBe(entry)
    expect(button(d.reviewOne).disabled).toBe(true)
    refresh.resolve(page([{ ...item }], revision))
    await wait(() =>
      expect(find('.party-connection-list')?.getAttribute('aria-busy')).toBe('false')
    )
    expect(find('.party-connection-open')).toBe(entry)
    expect(document.activeElement).toBe(entry)
    await wait(() => expect(button(d.reviewOne)?.disabled).toBe(false))
    expect(client['Parties.ReviewAccounts']).toHaveBeenCalledWith({
      partyId: 'network',
      view: 'candidate',
      candidateId: 'one',
      limit: 1
    })
    expect(button(d.defer)).toBeTruthy()
    expect(button(d.reject)).toBeTruthy()
    button(d.reviewOne).click()
    await wait(() => expect(button(d.accept)).toBeTruthy())
    expect(client['Parties.PreviewReview']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'network',
      action: 'accept',
      selection: [candidate]
    })
    expect(client['Parties.StartDiscoveryJob']).not.toHaveBeenCalled()
  })
)

it.live(
  'makes a friend preview from individual rows and requires a separate start and confirmed stop',
  () =>
    workspace('sharing', async ({ client, render }) => {
      const d = en.partyDiscovery
      const fact = {
        id: 'name',
        kind: 'fact',
        relation: 'name',
        direction: 'out',
        source: 'owner',
        observed: null,
        acquired: null,
        label: '',
        value: 'Northline',
        site: '',
        url: '',
        choice: 'ready',
        coverage: '',
        peerLabel: '',
        related: null,
        candidateId: null
      }
      const privateItem = {
        ...fact,
        id: 'source/1',
        kind: 'source',
        value: 'private',
        choice: 'private'
      }
      const saved = {
        id: 's',
        name: 'Sam',
        live: false,
        partyId: 'sharing',
        records: ['name'],
        version: 1
      }
      const ref = { partyId: 'sharing', id: 's', version: 1 }
      let list = []
      const refreshed = Promise.withResolvers()
      client['Parties.Connections'] = vi.fn(async () => page([fact, privateItem]))
      client['Parties.FriendSelections'] = vi.fn(async () =>
        list[0]?.live ? refreshed.promise : list
      )
      client['Parties.PreviewFriend'] = vi.fn(async () => ({
        token: 'preview',
        omitted: [],
        view: { records: [{ ...fact, id: 'public-id' }] }
      }))
      client['Parties.PublishFriend'] = vi.fn(async () => {
        list = [saved]
        return saved
      })
      client['Parties.ConnectFriend'] = vi.fn(async () => {
        list = [{ ...saved, live: true }]
        return list[0]
      })
      client['Parties.StopFriend'] = vi.fn(async () => {
        list = []
        return { revision: 2 }
      })
      render()
      await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
      find('.party-accounts-trigger').click()
      await wait(() => expect(button(d.graph)).toBeTruthy())
      button(d.graph).click()
      await wait(() => expect(button(d.share)).toBeTruthy())
      expect(client['Parties.FriendSelections']).not.toHaveBeenCalled()
      button(d.share).click()
      await wait(() => expect(find('.party-connection-heading input')).toBeTruthy())
      expect(document.querySelectorAll('.party-connection-heading input')).toHaveLength(1)
      input(find('.party-connections .party-review-inputs input'), 'Sam')
      find('.party-connection-heading input').click()
      await wait(() => expect(button(`${d.preview} · 1`)?.disabled).toBe(false))
      button(`${d.preview} · 1`).click()
      await wait(() => expect(button(d.save)?.disabled).toBe(false))
      expect(client['Parties.PreviewFriend']).toHaveBeenCalledExactlyOnceWith({
        name: 'Sam',
        partyId: 'sharing',
        records: ['name']
      })
      const seen = find('.party-recipient-preview').textContent
      expect(seen).toContain('Northline')
      expect(seen).not.toContain('private')
      expect(seen).not.toContain('Sam')
      expect(client['Parties.PublishFriend']).not.toHaveBeenCalled()
      button(d.save).click()
      await wait(() => expect(button(d.startLive)?.disabled).toBe(false))
      expect(client['Parties.PublishFriend']).toHaveBeenCalledExactlyOnceWith({
        partyId: 'sharing',
        token: 'preview'
      })
      expect(client['Parties.ConnectFriend']).not.toHaveBeenCalled()
      button(d.startLive).click()
      await wait(() => expect(find('.party-connections').textContent).toContain(d.copied))
      expect(client['Parties.ConnectFriend']).toHaveBeenCalledExactlyOnceWith(ref)
      // Copying can finish before the refreshed selection arrives.
      expect(button(d.stopLive).disabled).toBe(true)
      refreshed.resolve(list)
      await wait(() => expect(button(d.stopLive)?.disabled).toBe(false))
      button(d.stopLive).click()
      await wait(() => expect(find('.party-connections').textContent).toContain(d.confirmStop))
      expect(client['Parties.StopFriend']).not.toHaveBeenCalled()
      const actions = [...document.querySelectorAll('.party-connections button')]
      actions
        .filter((item) => item.textContent === d.stopLive)
        .at(-1)
        .click()
      await wait(() => expect(find('.party-connections').textContent).toContain(d.stopConfirmed))
      expect(client['Parties.StopFriend']).toHaveBeenCalledExactlyOnceWith(ref)
    })
)

it.live(
  'selects only the checked contact fields and never starts an account provider implicitly',
  () =>
    workspace('fields', async ({ client, render }) => {
      const d = en.partyDiscovery
      const row = {
        group: 'Sample',
        label: 'URL',
        value: 'https://github.com/rei',
        position: 4,
        observed: null
      }
      client['Parties.ReviewAccounts'] = async () => page([])
      client['Parties.PreviewParticipant'] = vi.fn(async () => ({
        token: 'staged',
        parser: 'test/1',
        categories: [{ category: 'contact', count: 2, status: 'complete' }]
      }))
      client['Parties.ParticipantRows'] = async () =>
        page([row, { ...row, label: 'Phone', value: 'private phone', position: 5 }])
      client['Parties.ImportParticipant'] = vi.fn(async () => ({ id: 'i', source: 'contact' }))
      client['Parties.StartDiscoveryJob'] = vi.fn()
      render()
      await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
      find('.party-accounts-trigger').click()
      await wait(() => expect(button(d.title)).toBeTruthy())
      button(d.title).click()
      await wait(() => expect(button(d.add)).toBeTruthy())
      button(d.add).click()
      await wait(() => expect(button(d.chooseFile)).toBeTruthy())
      expect(client['Parties.PreviewParticipant']).not.toHaveBeenCalled()
      button(d.chooseFile).click()
      await wait(() =>
        expect(document.querySelectorAll('.party-participant-fields input')).toHaveLength(2)
      )
      expect(client['Parties.ImportParticipant']).not.toHaveBeenCalled()
      find('.party-participant-fields input').click()
      await wait(() => expect(button(`${d.importSelected} · 1`)?.disabled).toBe(false))
      button(`${d.importSelected} · 1`).click()
      await wait(() =>
        expect(client['Parties.ImportParticipant']).toHaveBeenCalledExactlyOnceWith({
          partyId: 'fields',
          token: 'staged',
          positions: [4]
        })
      )
      expect(client['Parties.StartDiscoveryJob']).not.toHaveBeenCalled()
    })
)

it.live('announces absent and empty sections and requests only selectable Instagram fields', () =>
  workspace('export', async ({ client, render }) => {
    const d = en.partyDiscovery
    const categories = [
      { category: 'profile', count: 0, status: 'missing' },
      { category: 'connections', count: 0, status: 'empty' },
      { category: 'media', count: 1, status: 'partial' }
    ]
    client['Parties.ReviewAccounts'] = async () => page([])
    client['Parties.PreviewParticipant'] = vi.fn(async () => ({
      source: 'instagram',
      token: 'staged',
      parser: 'test/1',
      categories,
      partial: true
    }))
    client['Parties.ParticipantRows'] = vi.fn(async () =>
      page([{ group: 'Sample', label: 'Post', value: 'media/1.jpg', position: 1, observed: null }])
    )
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(d.title)).toBeTruthy())
    button(d.title).click()
    await wait(() => expect(button(d.add)).toBeTruthy())
    button(d.add).click()
    await wait(() => expect(button(d.chooseFile)).toBeTruthy())
    button(d.chooseFile).click()
    await wait(() => expect(find('.party-participant-fields input')).toBeTruthy())
    const summary = find('.party-review-inputs [role="status"]')
    expect(summary.textContent).toContain(d.notIncluded)
    expect(summary.textContent).toContain(d.status.empty)
    expect(summary.textContent).toContain(d.status.partial)
    expect(button(`${d.profile} · 0`)).toBeUndefined()
    expect(button(`${d.connections} · 0`)).toBeUndefined()
    expect(client['Parties.ParticipantRows']).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ token: 'staged', category: 'media' })
    )
    button(en.parties.cancel, summary.closest('.party-review-inputs')).click()
    await wait(() => expect(find('.party-participant-fields')).toBeNull())
    client['Parties.PreviewParticipant'].mockResolvedValueOnce({
      source: 'instagram',
      token: 'empty',
      parser: 'test/1',
      partial: false,
      categories: [...categories.slice(0, 2), { category: 'media', count: 0, status: 'missing' }]
    })
    button(d.chooseFile).click()
    await wait(() => expect(button(`${d.importSelected} · 0`)?.disabled).toBe(true))
    expect(find('.party-participant-fields')).toBeNull()
    expect(client['Parties.ParticipantRows']).toHaveBeenCalledTimes(1)
  })
)

it.live('explains a busy source and lets the owner reopen its batch to cancel the check', () =>
  workspace('checks', async ({ client, render }) => {
    const d = en.partyDiscovery
    const job = {
      id: 'a',
      source: 'discord',
      parser: 'test/1',
      revision: 1,
      status: 'running',
      started: 1,
      count: 0,
      withdrawn: null,
      finished: null
    }
    client['Parties.ReviewAccounts'] = async () => page([])
    client['Parties.DiscoveryTools'] = async () => ({ discord: true, sidecars: false, sites: [] })
    client['Parties.StartDiscoveryJob'] = vi.fn().mockRejectedValue({ code: 'collecting' })
    client['Parties.DiscoveryRuns'] = async () => page([job])
    client['Parties.DiscoveryCoverage'] = async () => ({ run: job, rows: [] })
    client['Parties.CancelDiscoveryJob'] = vi.fn(async () => ({ ...job, status: 'cancelled' }))
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(d.title)).toBeTruthy())
    button(d.title).click()
    await wait(() => expect(button(d.add)).toBeTruthy())
    button(d.add).click()
    await wait(() => expect(find('details.party-review-inputs')).toBeTruthy())
    const details = find('details.party-review-inputs')
    details.open = true
    details.dispatchEvent(new Event('toggle'))
    await wait(() => expect(button(d.connectDiscord)?.disabled).toBe(false))
    button(d.connectDiscord).click()
    await wait(() => expect(find('[role="dialog"] [role="alert"]')?.textContent).toBe(d.sourceBusy))
    button(d.sources).click()
    await wait(() => expect(button(d.batch)).toBeTruthy())
    button(d.batch).click()
    await wait(() => expect(find('.party-review-evidence')).toBeTruthy())
    button(en.parties.cancel, find('.party-review-evidence')).click()
    await wait(() =>
      expect(client['Parties.CancelDiscoveryJob']).toHaveBeenCalledExactlyOnceWith({
        partyId: 'checks',
        runId: 'a'
      })
    )
  })
)

it('uses the same one-hop page for the graph with incoming, outgoing and mutual arrows', () => {
  const points = Array.from({ length: 18 }, (_, index) => ({
    id: `record/${index}`,
    label: `Item ${index}`,
    kind: index ? 'relationship' : 'account',
    direction: index === 1 ? 'in' : index === 2 ? 'both' : 'out'
  }))
  const graph = partyNetwork('Focus', points, {
    ink: '#111',
    line: '#ddd',
    accent: '#751',
    subtle: '#999',
    background: '#fff'
  })
  expect(graph.order).toBe(19)
  expect(graph.size).toBe(18)
  expect(graph.extremities('record/0')).toEqual(['focus', 'record/0'])
  expect(graph.extremities('record/1')).toEqual(['record/1', 'focus'])
  expect(graph.getEdgeAttribute('record/2', 'both')).toBe(true)
  expect(graph.getEdgeAttribute('record/1', 'both')).toBe(false)
  expect(graph.getNodeAttribute('record/0', 'color')).toBe('#751')
  expect(graph.nodes()).toEqual(['focus', ...points.map((point) => point.id)])
})

it.live(
  'confirms, references and trains one photo apart, and returns to the reference filter',
  () =>
    workspace('independent-choices', async ({ client, render }) => {
      const people = en.partyPeople
      const owner = { ...(await client['Parties.Get']()), kind: 'person' }
      let revision = 1
      let ridge = { ...photos[2], reference: true }
      let draft = {
        partyId: owner.id,
        generation: 0,
        draftVersion: 1,
        rows: [],
        issues: ['empty'],
        trigger: '',
        use: '',
        history: [],
        stale: 0,
        confirmed: false,
        digest: '2'.repeat(64)
      }
      client['Parties.Get'] = async () => owner
      client['Parties.Status'] = async () => ({ revision, pending: 0 })
      client['Parties.Profiles'] = async () => page([], revision)
      client['Parties.Websites'].mockImplementation(async () => page([], revision))
      client['Parties.Library'].mockImplementation(async ({ references }) =>
        page(references ? [ridge] : [photos[0], photos[1], ridge], revision)
      )
      client['Parties.Appearances'] = async ({ verdict }) =>
        page(
          [photos[0], photos[1], ridge].filter((row) => !verdict || row.verdict === verdict),
          revision
        )
      client['Parties.OpenMedia'] = async () => ridge
      client['Parties.Details'] = async ({ section }) =>
        page(
          section === 'parties'
            ? [{ party: owner, verdict: ridge.verdict, version: revision }]
            : [],
          revision
        )
      client['Parties.Judge'].mockImplementation(async ({ verdict }) => {
        ridge = { ...ridge, verdict }
        revision += 1
        return { revision }
      })
      client['Parties.SetReference'] = vi.fn()
      const rendered = { width: 800, height: 800, sha256: '1'.repeat(64), detail: 8, light: 120 }
      client['Parties.PreviewCrop'] = async () => ({
        image: 'data:image/png;base64,AA==',
        rendered
      })
      const saving = Promise.withResolvers()
      client['Parties.Curate'] = vi.fn(async (request) => {
        if (request.action === 'save') {
          await saving.promise
          draft = {
            ...draft,
            draftVersion: 2,
            rows: [{ assessment: { edit: request.edit, rendered } }]
          }
        }
        return {
          ...draft,
          revision,
          rows:
            ridge.verdict === 'appears'
              ? [
                  {
                    source: {
                      itemId: 'ridge',
                      reference: true,
                      groupShot: false,
                      copies: [{ id: 'copy', path: ridge.path, available: true }]
                    },
                    reserved: false,
                    duplicate: null,
                    assessment: draft.rows[0]?.assessment ?? null
                  }
                ]
              : []
        }
      })
      render()
      const references = () =>
        [...document.querySelectorAll('.party-library-checks label')].find(
          (label) => label.textContent.trim() === p.references
        )
      const box = () => references()?.querySelector('input')
      await wait(() => expect(box()).toBeTruthy())
      box().click()
      await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(1))
      find('.party-tile').click()
      await wait(() =>
        expect(find('.party-question')?.textContent).toBe('Is Northline in this image?')
      )
      const answer = (label) => button(label, find('.party-appearance'))
      await wait(() => expect(answer(p.verdict_appears).disabled).toBe(false))
      expect(button(people.showConfirmed)).toBeUndefined()
      answer(p.verdict_appears).click()
      const open = () => button(people.training, find('.party-appearance'))
      await wait(() => expect(open()).toBeTruthy())
      open().click()
      await wait(() => expect(button(people.select)?.disabled).toBe(false))
      const dialog = find('.party-training')
      button(people.select).click()
      // An unrelated change reloads the viewer verdict while this selection is being saved.
      const reads = client['Parties.Library'].mock.calls.length
      revision += 1
      try {
        await vi.waitFor(
          () => expect(client['Parties.Library'].mock.calls.length).toBeGreaterThan(reads),
          { timeout: 2500, interval: 10 }
        )
        expect(dialog.isConnected).toBe(true)
      } finally {
        saving.resolve()
      }
      await wait(() =>
        expect(find('.party-training').textContent).toContain('Saved training images: 1')
      )
      find('.party-training [aria-label="Close"]').click()
      await wait(() => expect(find('.party-training')).toBeNull())
      // The same reference is still open behind its filter.
      expect(box().checked).toBe(true)
      expect(find('.party-inspector h2').textContent).toBe('ridge.jpg')
      await wait(() => expect(answer(p.clearAnswer).disabled).toBe(false))
      answer(p.clearAnswer).click()
      await wait(() => expect(open()).toBeUndefined())
      expect(draft.rows[0].assessment.edit.decision).toBe('train')
      expect(ridge.reference).toBe(true)
      expect(client['Parties.SetReference']).not.toHaveBeenCalled()
      await wait(() => expect(answer(p.verdict_appears).disabled).toBe(false))
      answer(p.verdict_appears).click()
      await wait(() => expect(button(people.showConfirmed)?.disabled).toBe(false))
      button(people.showConfirmed).click()
      await wait(() => expect(find('.party-people-tools')).toBeTruthy())
      await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(1))
      expect(find('.party-inspector')).toBeNull()
      expect(document.activeElement === find('.party-gallery-heading h2')).toBe(true)
      expect(find('.party-people-tools [data-testid="faces-open-suggestions"]')).toBeTruthy()
      button(p.library).click()
      await wait(() => expect(box()?.checked).toBe(true))
    })
)

it.live('names a guest in Library without offering the choices of the party', () =>
  workspace('library-guest', async ({ client, render }) => {
    const owner = { ...(await client['Parties.Get']()), kind: 'person' }
    client['Parties.Get'] = async () => owner
    client['Parties.Details'] = async ({ section }) =>
      page(section === 'parties' ? [{ party: guest, verdict: 'appears', version: 4 }] : [], 2)
    render()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    find('.party-tile').click()
    await wait(() => expect(button(p.changeTarget)).toBeTruthy())
    button(p.changeTarget).click()
    await wait(() => expect(find('.party-target-results button')).toBeTruthy())
    find('.party-target-results button').click()
    const appears = () => button(p.verdict_appears, find('.party-appearance'))
    await wait(() => expect(appears().getAttribute('aria-pressed')).toBe('true'))
    expect(find('.party-question').textContent).toBe('Is Rei in this image?')
    expect(button(en.partyPeople.showConfirmed)).toBeUndefined()
    expect(button(en.partyPeople.training)).toBeUndefined()
    const id = button(p.addReference).getAttribute('aria-describedby')
    expect(document.getElementById(id).textContent).toBe(`${p.references} · Northline`)
  })
)

/** A library whose linked accounts fill several pages of two rows, or of as many as were asked for. */
const manyAccounts = async (client, names, size = () => 2) => {
  const owner = await client['Parties.Get']()
  const library = { revision: 1, owner, stopped: [] }
  library.rows = names.map((account) => ({
    ...source,
    account,
    accountId: account,
    owner,
    standing: 'live',
    state: 'claimed',
    url: `https://www.instagram.com/${account}/`,
    files: 1,
    posts: 1
  }))
  client['Parties.Status'] = async () => ({ revision: library.revision, pending: 0 })
  client['Parties.Library'].mockImplementation(async () => page(photos, library.revision))
  client['Parties.Websites'].mockImplementation(async () => page([], library.revision))
  client['Parties.Profiles'] = vi.fn(async (query) => {
    const { partyId, accountId, renamedFrom, cursor } = query
    const rows = partyId
      ? library.rows
          .filter((row) => !accountId || row.accountId === accountId)
          .filter((row) => !renamedFrom || row.accountId !== renamedFrom)
          .map((row) =>
            library.stopped.includes(row.accountId) ? { ...row, updatesStopped: true } : row
          )
      : []
    const start = Number(cursor ?? 0)
    const end = start + size(query)
    return {
      ...page(rows.slice(start, end), library.revision),
      total: rows.length,
      next: end < rows.length ? String(end) : null
    }
  })
  return library
}
const focused = (account) => expect(document.activeElement).toBe(accountRow(account))

it.live('goes to a newly linked account that stands past the first page', () =>
  workspace('landing', async ({ client, render }) => {
    const library = await manyAccounts(client, ['ann', 'bea', 'cas', 'dee'])
    const [first] = library.rows
    const added = {
      ...first,
      account: 'zoe',
      accountId: 'zoe',
      url: 'https://www.instagram.com/zoe/'
    }
    client['Parties.PreviewAccounts'] = async () =>
      accountDraft([{ ...added, accountId: null, owner: null, state: 'unclaimed' }], {
        changes: 1,
        revision: library.revision,
        token: 'preview'
      })
    client['Parties.ApplyAccounts'] = vi.fn(async () => {
      library.rows = [...library.rows, added]
      library.revision += 1
      return { revision: library.revision }
    })
    render()
    await previewAddresses(added.url)
    await saveAddresses()
    await wait(() => focused('zoe'))
    expect(accountRow('zoe').getAttribute('aria-current')).toBe('true')
    expect(accountRow('ann').hasAttribute('aria-current')).toBe(false)
    expect(mapPartyAccount).not.toHaveBeenCalled()
    expect(mapAllPartyAccounts).not.toHaveBeenCalled()
    expect(client['Parties.ApplyAccounts']).toHaveBeenCalledTimes(1)
  })
)

it.live('keeps the new account in place and in focus when its list is read again', () =>
  workspace('landing-refresh', async ({ client, render }) => {
    const names = Array.from({ length: 59 }, (_, index) => `member${index + 1}`)
    const library = await manyAccounts(client, names, ({ limit }) => limit)
    const [first] = library.rows
    const added = {
      ...first,
      account: 'zoe',
      accountId: 'zoe',
      url: 'https://www.instagram.com/zoe/'
    }
    client['Parties.PreviewAccounts'] = async () =>
      accountDraft([{ ...added, accountId: null, owner: null, state: 'unclaimed' }], {
        changes: 1,
        revision: library.revision,
        token: 'preview'
      })
    client['Parties.ApplyAccounts'] = async () => {
      library.rows = [...library.rows, added]
      library.revision += 1
      return { revision: library.revision }
    }
    render()
    await previewAddresses(added.url)
    await saveAddresses()
    await wait(() => focused('zoe'))
    const accountRows = () => document.querySelectorAll('[role="dialog"] .party-account-row')
    expect(accountRows()).toHaveLength(60)
    // The list of the dialog. The page behind it asks for 48 rows, and Link for 20.
    const limits = () =>
      client['Parties.Profiles'].mock.calls
        .map(([query]) => query)
        .filter(({ partyId, limit }) => partyId && limit !== 48)
        .map(({ limit }) => limit)
    // Two revisions, because the first one alone could still answer from the read that found it.
    for (const posts of [7, 8]) {
      client['Parties.Profiles'].mockClear()
      library.rows = library.rows.map((row) => (row.account === 'zoe' ? { ...row, posts } : row))
      library.revision += 1
      await vi.waitFor(
        () => expect(accountRow('zoe')?.textContent).toContain(`${p.mapped} · ${posts}`),
        { interval: 10, timeout: 4000 }
      )
      expect(accountRows()).toHaveLength(60)
      focused('zoe')
      expect(limits()).toEqual([100])
    }
  })
)

it.live('stops and resumes the updates of one account from its details', () =>
  workspace('updates', async ({ client, render }) => {
    const copy = en.partyAccountActions
    const library = await manyAccounts(client, ['ann', 'bea', 'cas'])
    client['Parties.SetAccountUpdates'] = vi.fn(async ({ accountId, stopped }) => {
      library.stopped = stopped ? [accountId] : []
      library.revision += 1
      return { revision: library.revision }
    })
    render()
    await openLinked()
    // The list itself changes nothing.
    for (const label of ['stop', 'remove', 'reused', 'renamed']) {
      expect(button(copy[label])).toBeUndefined()
    }
    await wait(() => expect(button(en.partyAccounts.moreProfiles)?.disabled).toBe(false))
    button(en.partyAccounts.moreProfiles).click()
    await wait(() => expect(accountRow('cas')).toBeTruthy())
    await openAccount('cas')
    const stop = button(copy.stop)
    stop.focus()
    stop.click()
    await wait(() => expect(button(copy.resume)?.getAttribute('aria-disabled')).toBe('false'))
    // The same button takes the choice back, so it keeps the focus.
    expect(document.activeElement).toBe(button(copy.resume))
    expect(find('[role="dialog"]').textContent).toContain(copy.updatesOff)
    expect(client['Parties.SetAccountUpdates']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'updates',
      accountId: 'cas',
      stopped: true
    })
    button(en.partyAccounts.backToLinked).click()
    await wait(() => focused('cas'))
    expect(accountRow('cas').textContent).toContain(copy.updatesStopped)
    expect(accountRow('ann').textContent).not.toContain(copy.updatesStopped)

    await openAccount('cas')
    client['Parties.SetAccountUpdates'].mockRejectedValueOnce({ code: 'changed' })
    button(copy.resume).click()
    await wait(() => expect(find('[role="dialog"]').textContent).toContain(copy.changed))
    await wait(() => expect(button(copy.resume)?.getAttribute('aria-disabled')).toBe('false'))
    button(copy.resume).click()
    await wait(() => expect(button(copy.stop)).toBeTruthy())
  })
)

it.live('offers a change of username only with another name to choose, and goes back', () =>
  workspace('renamed', async ({ client, render }) => {
    const copy = en.partyAccountActions
    const library = await manyAccounts(client, ['ann', 'bea', 'cas', 'dee'])
    client['Parties.PreviewAccounts'] = vi.fn(async () =>
      accountDraft([library.rows[0], library.rows[3]], { changes: 1, token: 'preview' })
    )
    render()
    await openLinked()
    await openAccount('ann')
    await wait(() => expect(button(copy.renamed)?.disabled).toBe(false))
    button(copy.renamed).click()
    const select = () => find('[role="dialog"] select')
    await wait(() => expect(select()).toBeTruthy())
    await wait(() => expect(button(en.partyAccounts.moreProfiles)?.disabled).toBe(false))
    button(en.partyAccounts.moreProfiles).click()
    await wait(() => expect(select().querySelector('[value="dee"]')).toBeTruthy())
    expect(select().querySelector('[value="ann"]')).toBeNull()
    select().value = 'dee'
    select().dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => expect(button(en.partyAccounts.previewJoin).disabled).toBe(false))
    button(en.partyAccounts.previewJoin).click()
    await wait(() => expect(button(en.partyAccounts.applyJoin)).toBeTruthy())
    expect(client['Parties.PreviewAccounts']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'renamed',
      action: 'join',
      accountId: 'ann',
      targetId: 'dee'
    })
    const [old, current] = document.querySelectorAll('[role="dialog"] .party-account-list > li')
    expect(old.textContent).toContain(copy.oldName)
    expect(current.textContent).toContain(copy.currentName)
    button(en.partyAccounts.cancelPreview).click()
    await wait(() => expect(button(copy.backToAccount)).toBeTruthy())
    button(copy.backToAccount).click()
    await wait(() => expect(button(copy.remove)).toBeTruthy())

    button(en.partyAccounts.backToLinked).click()
    library.rows = library.rows.slice(0, 1)
    library.revision += 1
    await wait(() => focused('ann'))
    await openAccount('ann')
    await wait(() => expect(button(copy.reused)).toBeTruthy())
    await wait(() => expect(button(copy.renamed)).toBeUndefined())
  })
)

it.live('reviews a reused username for the chosen account only and leaves it unchanged', () =>
  workspace('reused', async ({ client, render }) => {
    const copy = en.partyAccountActions
    await manyAccounts(client, ['ann', 'bea'])
    client['Parties.PreviewAccounts'] = vi.fn()
    client['Parties.Sources'] = vi.fn(async () =>
      page([
        {
          ...source,
          id: 'observation',
          version: 1,
          account: 'ann',
          path: '/fixture/Moonrise.jpg',
          post: 'Moon1',
          reason: 'report',
          state: 'supported'
        }
      ])
    )
    render()
    await openLinked()
    await openAccount('ann')
    button(copy.reused).click()
    await wait(() => expect(find('[role="dialog"]').textContent).toContain('Moonrise.jpg'))
    expect(client['Parties.Sources']).toHaveBeenCalledWith(
      expect.objectContaining({ partyId: 'reused', accountId: 'ann', state: 'supported' })
    )
    button(copy.backToAccount).click()
    await wait(() => expect(button(copy.reused)).toBeTruthy())
    expect(client['Parties.PreviewAccounts']).not.toHaveBeenCalled()
  })
)
