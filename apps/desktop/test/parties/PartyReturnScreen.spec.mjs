// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { Parties } from '../../src/renderer/src/pages/Parties.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({ client: {}, navigate: vi.fn() }))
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
  useNavigate: () => fixture.navigate,
  useParams: () => ({ partyId: 'returning' }),
  useSearch: () => ({})
}))
vi.mock('../../src/renderer/src/components/download/DownloadDialog.js', () => ({
  DownloadDialog: () => null
}))
vi.mock('../../src/renderer/src/pages/parties/usePartyPaste.js', () => ({ usePartyPaste: vi.fn() }))
vi.mock('../../src/renderer/src/lib/map-queue-client.js', () => ({
  profileMapScope: () => 'returning',
  useMapAutoDownload: () => false,
  useProfileMapQueue: () => null
}))
// The viewer only has to offer its way to the transcript.
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({
  PartyViewer: ({ item, onTranscript }) =>
    createElement(
      'button',
      { onClick: () => onTranscript(`task-${item.id}`), type: 'button' },
      'Transcript'
    )
}))

const files = Array.from({ length: 5 }, (_, index) => ({
  id: `file-${index}`,
  kind: 'video',
  version: 1,
  verified: true,
  path: `/fixture/file-${index}.mp4`,
  copies: 1,
  sources: [{ site: 'instagram', account: 'publisher', listing: 'posts' }],
  sourceCount: 1,
  verdict: 'unjudged',
  reference: false
}))
const page = (rows, next = null) => ({
  rows,
  total: files.length,
  next,
  partial: false,
  revision: 1
})
const tiles = () => document.querySelectorAll('.party-tile')
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === text)
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })

it.live('reads as many files as before when it returns from a transcript', () =>
  fromPromise(async () => {
    const owner = {
      id: 'returning',
      name: 'Northline',
      kind: 'collective',
      accounts: 1,
      items: files.length,
      waiting: 0,
      cover: null,
      unavailable: 0,
      withheld: 0,
      excluded: 0,
      uncertain: 0,
      gaps: []
    }
    fixture.client = {
      'Parties.Status': async () => ({ revision: 1, pending: 0 }),
      'Parties.UpdateParty': vi.fn(async () => null),
      'Parties.Get': async () => owner,
      'Parties.Profiles': async () => ({ ...page([]), total: 0 }),
      'Parties.Websites': async () => ({ ...page([]), total: 0 }),
      'Parties.Library': async ({ cursor }) => {
        const start = Number(cursor ?? 0)
        return page(files.slice(start, start + 2), start + 2 < files.length ? `${start + 2}` : null)
      },
      'Parties.OpenMedia': async ({ itemId }) => files.find((row) => row.id === itemId)
    }
    const i18n = createInstance()
    await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
    const open = () => {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      root.render(createElement(I18nextProvider, { i18n }, createElement(Parties)))
      return () => {
        root.unmount()
        host.remove()
      }
    }
    const leave = open()
    for (const count of [4, 5]) {
      await wait(() => expect(button(en.parties.loadMore)?.disabled).toBe(false))
      button(en.parties.loadMore).click()
      await wait(() => expect(tiles()).toHaveLength(count))
    }
    // A file of the first page: reading on until it appears would stop too early.
    tiles()[1].click()
    await wait(() => expect(button('Transcript')).toBeTruthy())
    button('Transcript').click()
    expect(fixture.navigate.mock.lastCall[0].params).toEqual({ downloadId: 'task-file-1' })
    leave()
    const close = open()
    await wait(() => expect(button('Transcript')).toBeTruthy())
    await wait(() => expect(tiles()).toHaveLength(5))
    expect(tiles()[1].getAttribute('aria-pressed')).toBe('true')
    close()

    // Coming back shows the files at once. They take no action until they were read again.
    let answer
    const { 'Parties.Library': library } = fixture.client
    fixture.client['Parties.Library'] = (query) =>
      new Promise((resolve) => {
        answer = () => resolve(library(query))
      })
    const last = open()
    await wait(() => expect(answer).toBeTruthy())
    expect(tiles().length).toBeGreaterThan(0)
    const gallery = document.querySelector('.party-gallery')
    expect(gallery.inert).toBe(true)
    // Not dimmed, or every return would flash.
    expect(gallery.classList.contains('party-kept')).toBe(true)
    fixture.client['Parties.Library'] = library
    answer()
    await wait(() => expect(document.querySelector('.party-gallery').inert).toBe(false))
    last()
  })
)
