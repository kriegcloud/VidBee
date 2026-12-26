// @vitest-environment happy-dom

import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createStore, Provider } from 'jotai'
import { createElement, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from '../../../../packages/ui/src/components/ui/context-menu.js'
import { PartyFolder } from '../../src/renderer/src/pages/parties/PartyFolder.js'
import { PartyLinkDialog } from '../../src/renderer/src/pages/parties/PartyLinkDialog.js'
import { PartyLinkHost } from '../../src/renderer/src/pages/parties/PartyLinkHost.js'
import { PartyLinkItem } from '../../src/renderer/src/pages/parties/PartyLinkItem.js'
import {
  LINK_PARTY_LIMIT,
  linkMedia,
  UNDO_DURATION,
  undoLink
} from '../../src/renderer/src/pages/parties/PartyMediaLinks.model.js'
import { PartyGallery } from '../../src/renderer/src/pages/parties/PartyUI.js'
import { usePartyPaste } from '../../src/renderer/src/pages/parties/usePartyPaste.js'
import { downloadRecordsAtom } from '../../src/renderer/src/store/downloads.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({
  client: {},
  connect: vi.fn(async () => undefined),
  navigate: vi.fn(),
  download: {},
  toast: {
    success: vi.fn((_message, options) => options?.id ?? 'other'),
    error: vi.fn((_message, options) => options?.id ?? 'other'),
    info: vi.fn(),
    loading: vi.fn(() => 'progress'),
    dismiss: vi.fn()
  }
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original()),
  useNavigate: () => fixture.navigate
}))
vi.mock('sonner', () => ({ toast: fixture.toast }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  bindPartyDocument: () => () => undefined,
  isPartyClientAvailable: () => true,
  partyClient: async () => {
    await fixture.connect()
    return fixture.client
  }
}))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { download: fixture.download, fs: { fileExists: async () => true } },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
}

const m = en.partyMedia
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === text)
const talk = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const post = 'https://www.instagram.com/p/StageSet/'
const parties = [
  { id: 'band', name: 'Northline', kind: 'collective' },
  { id: 'rei', name: 'Rei', kind: 'person' }
]

afterEach(() => {
  vi.clearAllMocks()
  document.body.replaceChildren()
})

const added = (started, extra) => ({
  started,
  existing: [],
  link: { linked: 0, waiting: started.length, missing: 0, already: [], restored: [] },
  skipped: [],
  ...extra
})

/** Rendered after the tested element, so its effect runs once the element listens. */
function Ready({ resolve }) {
  useEffect(() => resolve(), [resolve])
  return null
}

const screen = (element, check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() => Effect.sync(() => root.unmount()))
      const store = createStore()
      fixture.client['Parties.LinkMedia'] = vi.fn(async ({ taskIds, linked }) => ({
        linked: linked ? taskIds.length : 0,
        waiting: 0,
        missing: 0,
        already: [],
        restored: []
      }))
      fixture.client['Parties.Find'] = vi.fn(async () => ({
        rows: parties,
        total: 2,
        next: null,
        partial: false,
        revision: 1
      }))
      fixture.client['Parties.AddLinks'] = vi.fn(async ({ urls }) => added(urls))
      fixture.download.cancelDownload = vi.fn(async () => true)
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        await new Promise((resolve) => {
          root.render(
            createElement(
              Provider,
              { store },
              createElement(I18nextProvider, { i18n }, element, createElement(Ready, { resolve }))
            )
          )
        })
        await check(store)
      })
    })
  )

const paste = (text, target = document.body) => {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      items: [],
      types: ['text/plain'],
      getData: (type) => (type === 'text/plain' ? text : '')
    }
  })
  target.dispatchEvent(event)
  return event
}
function Page() {
  usePartyPaste(parties[0])
  return createElement(
    'div',
    null,
    createElement('input', { type: 'search' }),
    createElement('input', { type: 'checkbox' })
  )
}

it.live('downloads pasted links in the main process and links them to the open party', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(added(['one', 'two']))
    expect(paste(`${talk}\n${post}`).defaultPrevented).toBe(true)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'band',
      urls: [talk, post]
    })
    const [message, { action, duration }] = fixture.toast.success.mock.calls[0]
    expect(message).toBe('Downloading for Northline. Downloads: 2.')
    expect(duration).toBe(UNDO_DURATION)
    action.onClick()
    await wait(() => expect(fixture.download.cancelDownload).toHaveBeenCalledTimes(2))
    expect(fixture.client['Parties.LinkMedia']).toHaveBeenCalledExactlyOnceWith({
      partyIds: ['band'],
      taskIds: ['one', 'two'],
      linked: false
    })
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(m.undone))
  })
)

for (const [name, counts, message, description] of [
  [
    'says that a link is still in the queue',
    { existing: ['waiting'], waiting: 1 },
    'Already in the download queue. Linked to Northline.'
  ],
  [
    'tells a new link from a queued and a finished one',
    { started: ['new'], existing: ['waiting', 'saved'], waiting: 2, linked: 1 },
    'Downloading for Northline. Downloads: 1.',
    'Already in the download queue: 1. Already downloaded: 1.'
  ],
  [
    'tells a queued link from a finished one',
    { existing: ['waiting', 'saved'], waiting: 1, linked: 1 },
    'Linked to Northline. Downloads: 2.',
    'Already in the download queue: 1. Already downloaded: 1.'
  ]
]) {
  it.live(name, () =>
    screen(createElement(Page), async () => {
      const { started = [], existing, waiting, linked = 0 } = counts
      fixture.client['Parties.AddLinks'].mockResolvedValue(
        added(started, {
          existing,
          link: { linked, waiting, missing: 0, already: [], restored: [] }
        })
      )
      paste(post)
      await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
      const [shown, options] = fixture.toast.success.mock.calls[0]
      expect([shown, options.description]).toEqual([message, description])
    })
  )
}

it.live('undo removes the link of a saved copy and keeps its download', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added([], {
        existing: ['old'],
        link: { linked: 1, waiting: 0, missing: 0, already: [], restored: [] }
      })
    )
    paste(post)
    await wait(() =>
      expect(fixture.toast.success.mock.calls[0]?.[0]).toBe(
        'Already downloaded. Linked to Northline.'
      )
    )
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(2))
    expect(fixture.client['Parties.LinkMedia'].mock.calls[0][0].taskIds).toEqual(['old'])
    expect(fixture.download.cancelDownload).not.toHaveBeenCalled()
  })
)

it.live('offers no undo for a link that the party already had', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added([], {
        existing: ['video'],
        link: {
          linked: 1,
          waiting: 0,
          missing: 0,
          already: [{ partyId: 'band', taskIds: ['video'] }],
          restored: []
        }
      })
    )
    paste(post)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.toast.success.mock.calls[0][1].action).toBeUndefined()
  })
)

it.live('undo takes back a file that the link brought back', () =>
  screen(createElement(Page), async () => {
    const file = { partyId: 'band', itemId: 'photo', version: 2 }
    fixture.client['Parties.UnlinkMedia'] = vi.fn(async () => 1)
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added([], {
        existing: ['photo'],
        link: {
          linked: 1,
          waiting: 0,
          missing: 0,
          already: [{ partyId: 'band', taskIds: ['photo'] }],
          restored: [file]
        }
      })
    )
    paste(post)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(m.undone))
    expect(fixture.client['Parties.UnlinkMedia'].mock.calls).toEqual([[file]])
    expect(fixture.client['Parties.LinkMedia']).not.toHaveBeenCalled()
  })
)

it.live('shows one progress message at once and replaces it with the result', () =>
  screen(createElement(Page), async () => {
    const pending = Promise.withResolvers()
    fixture.client['Parties.AddLinks'].mockImplementationOnce(() => pending.promise)
    paste(post)
    expect(fixture.toast.loading).toHaveBeenCalledExactlyOnceWith(
      m.checking.replace('{{name}}', 'Northline'),
      expect.objectContaining({ action: expect.objectContaining({ label: en.download.cancel }) })
    )
    // The same address is ignored while the first paste is still being handled.
    expect(paste(post).defaultPrevented).toBe(true)
    expect(fixture.toast.loading).toHaveBeenCalledTimes(1)
    pending.resolve(added([post]))
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.toast.success.mock.calls[0][1]).toMatchObject({
      id: 'progress',
      duration: UNDO_DURATION,
      action: { label: m.undo }
    })
    expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledTimes(1)
    expect(fixture.toast.dismiss).not.toHaveBeenCalled()
    // Afterwards the address is free again.
    await new Promise((resolve) => setTimeout(resolve, 0))
    paste(post)
    await wait(() => expect(fixture.toast.loading).toHaveBeenCalledTimes(2))
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(2))
  })
)

it.live('ends the progress message on an error, a collection and a profile', () =>
  screen(createElement(Page), async () => {
    const list = 'https://www.youtube.com/playlist?list=PL123'
    const profile = 'https://www.instagram.com/northline/'
    const answer = fixture.client['Parties.AddLinks']
    const skip = (url, reason) =>
      answer.mockResolvedValueOnce(added([], { skipped: [{ url, reason, message: null }] }))
    answer.mockRejectedValueOnce({ code: 'unavailable' })
    paste(post)
    await wait(() =>
      expect(fixture.toast.error).toHaveBeenLastCalledWith(
        en.parties.error_unavailable,
        expect.objectContaining({
          id: 'progress',
          description: `Northline\n${m.unconfirmed.replace('{{count}}', '1')}\n${post}`
        })
      )
    )
    for (const [url, reason] of [
      [post, 'failed'],
      [list, 'collection']
    ]) {
      skip(url, reason)
      paste(url)
      await wait(() =>
        expect(fixture.toast.error).toHaveBeenLastCalledWith(m[reason], {
          description: url,
          // The Cancel button of the progress message goes with it.
          action: undefined,
          id: 'progress'
        })
      )
    }
    // Only the first answer about the link that was pasted twice went away.
    expect(fixture.toast.dismiss).toHaveBeenCalledOnce()
    fixture.toast.dismiss.mockClear()
    skip(profile, 'profile')
    paste(profile)
    await wait(() => expect(fixture.toast.dismiss).toHaveBeenCalledExactlyOnceWith('progress'))
    expect(fixture.navigate).toHaveBeenCalledTimes(1)
  })
)

/** Press the Cancel button of the progress message, and tell whether the message stays open. */
const cancelPaste = () => {
  const preventDefault = vi.fn()
  fixture.toast.loading.mock.calls[0][1].action.onClick({ preventDefault })
  return preventDefault.mock.calls.length > 0
}
const many = Array.from({ length: 60 }, (_, index) => `https://example.test/${index}.mp4`)

it.live('cancel stops a running paste and takes back what it did', () =>
  screen(createElement(Page), async () => {
    const pending = Promise.withResolvers()
    fixture.client['Parties.AddLinks'].mockImplementationOnce(() => pending.promise)
    paste(many.join('\n'))
    await wait(() => expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledTimes(1))
    expect(cancelPaste()).toBe(true)
    expect(fixture.toast.loading).toHaveBeenLastCalledWith(m.cancelling, {
      id: 'progress',
      action: undefined
    })
    pending.resolve(
      added(['one', 'two', 'loose'], {
        existing: ['old'],
        link: {
          linked: 1,
          waiting: 2,
          missing: 0,
          already: [{ partyId: 'band', taskIds: ['old'] }],
          restored: []
        },
        unlinked: { code: 'cleanup', taskIds: ['loose'] },
        skipped: [
          { url: 'https://www.instagram.com/northline/', reason: 'profile', message: null },
          { url: post, reason: 'failed', message: null }
        ]
      })
    )
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.toast.success).toHaveBeenCalledWith(en.download.cancelled, {
      id: 'progress',
      action: undefined
    })
    // The rest of the links is never sent.
    expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledTimes(1)
    expect(fixture.client['Parties.LinkMedia'].mock.calls).toEqual([
      [{ partyIds: ['band'], taskIds: ['one', 'two'], linked: false }]
    ])
    expect(fixture.download.cancelDownload.mock.calls.flat().toSorted()).toEqual([
      'loose',
      'one',
      'two'
    ])
    expect(fixture.toast.error).not.toHaveBeenCalled()
    expect(fixture.navigate).not.toHaveBeenCalled()
  })
)

it.live('cancel before the first request sends nothing', () =>
  screen(createElement(Page), async () => {
    paste(post)
    cancelPaste()
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.toast.success.mock.calls[0][0]).toBe(en.download.cancelled)
    expect(fixture.client['Parties.AddLinks']).not.toHaveBeenCalled()
    expect(fixture.client['Parties.LinkMedia']).not.toHaveBeenCalled()
    expect(fixture.download.cancelDownload).not.toHaveBeenCalled()
  })
)

it.live('a cancelled paste names the links that may still run', () =>
  screen(createElement(Page), async () => {
    const pending = Promise.withResolvers()
    fixture.client['Parties.AddLinks'].mockImplementationOnce(() => pending.promise)
    paste(post)
    await wait(() => expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledTimes(1))
    cancelPaste()
    pending.reject({ code: 'unavailable' })
    await wait(() =>
      expect(fixture.toast.error).toHaveBeenCalledExactlyOnceWith(
        en.parties.error_unavailable,
        expect.objectContaining({
          id: 'progress',
          action: undefined,
          description: `Northline\n${m.unconfirmed.replace('{{count}}', '1')}\n${post}`
        })
      )
    )
    expect(fixture.toast.success).not.toHaveBeenCalled()
    expect(fixture.client['Parties.LinkMedia']).not.toHaveBeenCalled()
  })
)

it.live('says when what a cancelled paste did could not be taken back', () =>
  screen(createElement(Page), async () => {
    const pending = Promise.withResolvers()
    fixture.client['Parties.AddLinks'].mockImplementationOnce(() => pending.promise)
    fixture.client['Parties.LinkMedia'].mockRejectedValue({ code: 'cleanup' })
    paste(post)
    await wait(() => expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledTimes(1))
    cancelPaste()
    pending.resolve(added(['one']))
    await wait(() =>
      expect(fixture.toast.error).toHaveBeenCalledExactlyOnceWith(en.parties.error_cleanup, {
        id: 'progress',
        action: undefined
      })
    )
    expect(fixture.toast.success).not.toHaveBeenCalled()
    // The new download stops all the same.
    expect(fixture.download.cancelDownload).toHaveBeenCalledExactlyOnceWith('one')
  })
)

const failed = (...ids) =>
  new Map(ids.map((id) => [`history:${id}`, { id, url: talk, status: 'error', error: 'Private' }]))
const failure = (count) =>
  m.startedFailed.replace('{{name}}', 'Northline').replace('{{count}}', String(count))

it.live('tells as soon as a download that the paste started fails', () =>
  screen(createElement(Page), async (store) => {
    // One of the downloads can have failed before the answer arrives.
    store.set(downloadRecordsAtom, failed('one', 'other'))
    fixture.client['Parties.AddLinks'].mockResolvedValue(added(['one', 'two', 'three']))
    paste([talk, post].join('\n'))
    await wait(() => expect(fixture.toast.error).toHaveBeenCalledTimes(1))
    const [message, options] = fixture.toast.error.mock.calls[0]
    expect(message).toBe(failure(1))
    // The failure takes the place of the message that calls it a download, and Undo stays.
    expect(options).toMatchObject({ id: 'progress', action: { label: m.undo } })
    store.set(downloadRecordsAtom, failed('one', 'two', 'other'))
    expect(fixture.toast.error.mock.calls.map(([text]) => text)).toEqual([failure(1), failure(2)])
    store.set(downloadRecordsAtom, failed('one', 'two', 'other', 'another'))
    expect(fixture.toast.error).toHaveBeenCalledTimes(2)
    fixture.toast.error.mock.calls[1][1].action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(m.undone))
    store.set(downloadRecordsAtom, failed('one', 'two', 'three'))
    expect(fixture.toast.error).toHaveBeenCalledTimes(2)
  })
)

it.live('gives the reason of a failed download, or says that the reasons differ', () =>
  screen(createElement(Page), async (store) => {
    const broken = (errors) =>
      new Map(
        errors.map((error, id) => [
          `history:${id}`,
          { id: `${id}`, url: talk, status: 'error', error }
        ])
      )
    const reason = () => fixture.toast.error.mock.lastCall[1].description
    fixture.client['Parties.AddLinks'].mockResolvedValue(added(['0', '1', '2']))
    paste([talk, post].join('\n'))
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    const full = 'OSError: [Errno 28] No space left on device'
    store.set(downloadRecordsAtom, broken([full]))
    expect(reason()).toBe(en.downloadNotice.reason['disk-full'])
    store.set(downloadRecordsAtom, broken([full, full]))
    expect(reason()).toBe(en.downloadNotice.reason['disk-full'])
    store.set(downloadRecordsAtom, broken([full, full, 'Private']))
    expect(reason()).toBe(en.downloadNotice.different)
  })
)

for (const [retry, gone] of [
  [[`${talk}\n${post}`], ['first', 'second']],
  [
    [post, talk],
    ['second', 'first']
  ],
  [
    [talk, post],
    ['first', 'second']
  ]
]) {
  it.live(`takes back what an earlier paste said about the same links (${retry.join(', ')})`, () =>
    screen(createElement(Page), async () => {
      const answer = fixture.client['Parties.AddLinks']
      fixture.toast.error.mockReturnValueOnce('first').mockReturnValueOnce('second')
      answer.mockRejectedValueOnce({ code: 'unavailable' })
      paste(`${talk}\n${post}`)
      await wait(() => expect(fixture.toast.error).toHaveBeenCalledTimes(1))
      // One of the two links says nothing about the other.
      answer.mockRejectedValueOnce({ code: 'unavailable' })
      paste(post)
      await wait(() => expect(fixture.toast.error).toHaveBeenCalledTimes(2))
      expect(fixture.toast.dismiss).not.toHaveBeenCalled()
      for (const [index, links] of retry.entries()) {
        answer.mockResolvedValueOnce(added([`file-${index}`]))
        paste(links)
        await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(index + 1))
        expect(fixture.toast.dismiss).toHaveBeenCalledTimes(retry.length === 1 ? 2 : index + 1)
      }
      expect(fixture.toast.dismiss.mock.calls).toEqual(gone.map((id) => [id]))
    })
  )
}

for (const end of ['onAutoClose', 'onDismiss']) {
  it.live(`follows the downloads of a paste only until its message is gone (${end})`, () =>
    screen(createElement(Page), async (store) => {
      fixture.client['Parties.AddLinks'].mockResolvedValue(added(['one']))
      paste(post)
      await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
      fixture.toast.success.mock.calls[0][1][end]()
      store.set(downloadRecordsAtom, failed('one'))
      expect(fixture.toast.error).not.toHaveBeenCalled()
    })
  )
}

it.live('names the links that a missing folder kept from starting', () =>
  screen(createElement(Page), async () => {
    const refused = { url: post, reason: 'folder', message: null }
    const message = m.folder.replace('{{name}}', 'Northline')
    fixture.client['Parties.AddLinks'].mockResolvedValueOnce(added([], { skipped: [refused] }))
    paste(post)
    await wait(() =>
      expect(fixture.toast.error).toHaveBeenCalledExactlyOnceWith(
        message,
        expect.objectContaining({ id: 'progress', action: undefined, description: post })
      )
    )
    expect(fixture.toast.dismiss).not.toHaveBeenCalled()
    // A copy that is already saved is still linked.
    fixture.client['Parties.AddLinks'].mockResolvedValueOnce(
      added([], {
        existing: ['saved'],
        link: { linked: 1, waiting: 0, missing: 0, already: [], restored: [] },
        skipped: [{ ...refused, url: many[0] }]
      })
    )
    paste(`${talk}\n${many[0]}`)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.toast.success.mock.calls[0]).toEqual([
      m.existing.replace('{{name}}', 'Northline'),
      expect.objectContaining({ id: 'progress' })
    ])
    expect(fixture.toast.error).toHaveBeenLastCalledWith(
      message,
      expect.not.objectContaining({ id: 'progress' })
    )
  })
)

it.live('says so when a pasted link added nothing', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added([], {
        existing: ['gone'],
        link: { linked: 0, waiting: 0, missing: 1, already: [], restored: [] }
      })
    )
    paste(post)
    await wait(() => expect(fixture.toast.error.mock.calls[0]?.[0]).toBe(m.noFiles))
    expect(fixture.toast.success).not.toHaveBeenCalled()
  })
)

it.live('undo cancels only downloads that the paste started and that still run', () =>
  screen(createElement(Page), async (store) => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added(['fresh', 'finished'], { existing: ['running'] })
    )
    paste('https://onlyfans.com/123/northline')
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    store.set(
      downloadRecordsAtom,
      new Map([
        ['active:running', { id: 'running', url: talk, status: 'downloading' }],
        ['history:finished', { id: 'finished', url: post, status: 'completed' }]
      ])
    )
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() =>
      expect(fixture.download.cancelDownload).toHaveBeenCalledExactlyOnceWith('fresh')
    )
  })
)

it.live('sends many pasted links in bounded requests and keeps what a failure left behind', () =>
  screen(createElement(Page), async () => {
    const urls = Array.from({ length: 120 }, (_, index) => `https://example.test/${index}.mp4`)
    const long = `https://example.test/${'a'.repeat(8192)}`
    fixture.client['Parties.AddLinks']
      .mockResolvedValueOnce(added(['one']))
      .mockRejectedValueOnce({ code: 'folder' })
    paste([...urls, long].join('\n'))
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(
      fixture.client['Parties.AddLinks'].mock.calls.map(([{ urls: batch }]) => batch.length)
    ).toEqual([50, 50])
    const errors = fixture.toast.error.mock.calls.map(([message, { description }]) => [
      message,
      description.split('\n')
    ])
    // The second request may have started some links. The third one was never sent.
    expect(errors).toEqual([
      ['Links not started: 21.', [`${long.slice(0, 100)}…`, urls[100], urls[101], '…']],
      [
        en.parties.error_folder,
        ['Northline', m.unconfirmed.replace('{{count}}', '50'), ...urls.slice(50, 53), '…']
      ]
    ])
  })
)

it.live('calls no link unconfirmed when the library cannot be reached at all', () =>
  screen(createElement(Page), async () => {
    fixture.connect.mockRejectedValueOnce({ code: 'unavailable' })
    paste(`${talk}\n${post}`)
    await wait(() => expect(fixture.toast.error).toHaveBeenCalledTimes(2))
    expect(fixture.toast.error.mock.calls).toEqual([
      [
        m.failedMany.replace('{{count}}', '2'),
        expect.objectContaining({ description: `${talk}\n${post}` })
      ],
      [
        en.parties.error_unavailable,
        { id: 'progress', action: undefined, description: 'Northline' }
      ]
    ])
  })
)

it.live('after a refused link, cancel stops only what the party does not have', () =>
  screen(createElement(Page), async () => {
    const urls = Array.from({ length: 51 }, (_, index) => `https://example.test/${index}.mp4`)
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added(['one', 'two'], {
        existing: ['old'],
        link: { linked: 0, waiting: 1, missing: 0, already: [], restored: [] },
        unlinked: { code: 'cleanup', taskIds: ['two', 'old'] }
      })
    )
    paste(urls.join('\n'))
    await wait(() => expect(fixture.toast.error).toHaveBeenCalledTimes(2))
    // The second request would only meet the same refusal.
    expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledOnce()
    expect(fixture.toast.error.mock.calls[0]).toEqual([m.failed, { description: urls[50] }])
    const [message, { action, description }] = fixture.toast.error.mock.calls[1]
    expect(message).toBe(en.parties.error_cleanup)
    expect(description).toBe(m.notLinked.replace('{{name}}', 'Northline'))
    action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(en.download.cancelled))
    expect(fixture.download.cancelDownload.mock.calls).toEqual([['two']])
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(m.undone))
    expect(fixture.client['Parties.LinkMedia'].mock.calls[0][0].taskIds).toEqual(['one'])
    expect(fixture.download.cancelDownload.mock.calls).toEqual([['two'], ['one']])
  })
)

it.live('undoes only the links that the action added', () =>
  screen(null, async () => {
    const file = { partyId: 'band', itemId: 'photo', version: 2 }
    fixture.client['Parties.UnlinkMedia'] = vi.fn(async () => 1)
    await undoLink(['band', 'rei'], {
      taskIds: ['a', 'b'],
      already: [{ partyId: 'band', taskIds: ['a'] }],
      restored: [file]
    })
    expect(fixture.client['Parties.UnlinkMedia'].mock.calls).toEqual([[file]])
    expect(fixture.client['Parties.LinkMedia'].mock.calls).toEqual([
      [{ partyIds: ['band'], taskIds: ['b'], linked: false }],
      [{ partyIds: ['rei'], taskIds: ['a', 'b'], linked: false }]
    ])
  })
)

it.live('leaves text fields and dialogs alone and routes other links safely', () =>
  screen(createElement(Page), async () => {
    const profile = 'https://www.instagram.com/northline/'
    const playlist = 'https://www.youtube.com/playlist?list=PL123'
    const [search, check] = document.querySelectorAll('input')
    expect(paste(talk, search).defaultPrevented).toBe(false)
    expect(paste('no link here').defaultPrevented).toBe(false)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    expect(paste(talk).defaultPrevented).toBe(false)
    dialog.remove()
    expect(fixture.client['Parties.AddLinks']).not.toHaveBeenCalled()
    fixture.client['Parties.AddLinks'].mockResolvedValueOnce(
      added([], {
        skipped: [
          { url: profile, reason: 'profile', message: null },
          { url: playlist, reason: 'collection', message: null }
        ]
      })
    )
    paste(`${profile}\n${playlist}`)
    await wait(() =>
      expect(fixture.navigate).toHaveBeenCalledExactlyOnceWith({
        to: '/parties/$partyId',
        params: { partyId: 'band' },
        search: { link: profile },
        resetScroll: false
      })
    )
    expect(fixture.toast.error.mock.calls).toEqual([[m.collection, { description: playlist }]])
    expect(fixture.toast.success).not.toHaveBeenCalled()
    expect(paste(talk, check).defaultPrevented).toBe(true)
    await wait(() => expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledTimes(2))
  })
)

const close = vi.fn()
it.live('links many downloads to several chosen parties and can undo it', () =>
  screen(createElement(PartyLinkDialog, { close, taskIds: ['a', 'b', 'c'] }), async () => {
    await wait(() => expect(document.querySelectorAll('.party-link-option')).toHaveLength(2))
    expect(button(m.confirm).disabled).toBe(true)
    for (const box of document.querySelectorAll('.party-link-option input')) {
      box.click()
    }
    await wait(() => expect(button(m.confirm).disabled).toBe(false))
    button(m.confirm).click()
    await wait(() => expect(close).toHaveBeenCalledTimes(1))
    const request = { partyIds: expect.any(Array), taskIds: ['a', 'b', 'c'] }
    const { calls } = fixture.client['Parties.LinkMedia'].mock
    expect(calls).toEqual([[{ ...request, linked: true }]])
    expect([...calls[0][0].partyIds].sort()).toEqual(['band', 'rei'])
    const [, { action, duration }] = fixture.toast.success.mock.calls[0]
    expect(duration).toBe(UNDO_DURATION)
    action.onClick()
    await wait(() => expect(calls).toHaveLength(2))
    expect(calls[1]).toEqual([{ ...calls[0][0], linked: false }])
  })
)

it.live('holds the focus in the link dialog and gives it back to the row of the menu', () => {
  const menu = createElement(
    ContextMenu,
    null,
    createElement(
      ContextMenuTrigger,
      { asChild: true },
      createElement('div', { id: 'row', tabIndex: 0 })
    ),
    createElement(ContextMenuContent, null, createElement(PartyLinkItem, { taskIds: ['a'] }))
  )
  // The closing menu stays for its animation, like in the app.
  const style = createElement(
    'style',
    null,
    '[role="menu"][data-state="closed"] { animation-name: leave }'
  )
  return screen(createElement('div', null, style, menu, createElement(PartyLinkHost)), async () => {
    const row = document.getElementById('row')
    const dialog = () => document.querySelector('[role="dialog"]')
    // React shows the lazy dialog after up to 300 ms, which is still inside the animation here.
    const pause = () => new Promise((resolve) => setTimeout(resolve, 400))
    row.focus()
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await wait(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull())
    const list = document.querySelector('[role="menu"]')
    document.querySelector('[role="menuitem"]').click()
    await pause()
    expect(list.isConnected).toBe(true)
    const end = new Event('animationend', { bubbles: true })
    Object.defineProperty(end, 'animationName', { value: 'leave' })
    list.dispatchEvent(end)
    await wait(() => expect(list.isConnected).toBe(false))
    await wait(() => expect(dialog()).not.toBeNull())
    await pause()
    expect(dialog().contains(document.activeElement)).toBe(true)
    dialog().querySelector('[data-slot="dialog-close"]').click()
    await wait(() => expect(dialog()).toBeNull())
    await wait(() => expect(document.activeElement).toBe(row))
  })
})

it.live('keeps the choice and explains a failed link', () =>
  screen(createElement(PartyLinkDialog, { close, taskIds: ['a'] }), async () => {
    await wait(() => expect(document.querySelectorAll('.party-link-option')).toHaveLength(2))
    fixture.client['Parties.LinkMedia'].mockRejectedValueOnce({ code: 'cleanup' })
    document.querySelector('.party-link-option input').click()
    await wait(() => expect(button(m.confirm).disabled).toBe(false))
    button(m.confirm).click()
    await wait(() => expect(document.body.textContent).toContain(en.parties.error_cleanup))
    expect(document.querySelector('.party-link-option input').checked).toBe(true)
    expect(close).not.toHaveBeenCalled()
  })
)

it.live('keeps saved links undoable when a later request fails and retries only the rest', () => {
  const ids = Array.from({ length: 501 }, (_, index) => `task-${index}`)
  return screen(createElement(PartyLinkDialog, { close, taskIds: ids }), async () => {
    await wait(() => expect(document.querySelectorAll('.party-link-option')).toHaveLength(2))
    const answer = fixture.client['Parties.LinkMedia'].getMockImplementation()
    const { calls } = fixture.client['Parties.LinkMedia'].mock
    fixture.client['Parties.LinkMedia'].mockImplementationOnce(answer)
    fixture.client['Parties.LinkMedia'].mockRejectedValueOnce({ code: 'cleanup' })
    document.querySelector('.party-link-option input').click()
    await wait(() => expect(button(m.confirm).disabled).toBe(false))
    button(m.confirm).click()
    await wait(() => expect(document.body.textContent).toContain(en.parties.error_cleanup))
    expect(close).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain(m.linkHelp.replace('{{count}}', '1'))
    const [message, { action }] = fixture.toast.success.mock.calls[0]
    expect(message).toBe('Linked to Northline. Downloads: 500.')
    button(m.confirm).click()
    await wait(() => expect(close).toHaveBeenCalledTimes(1))
    expect(calls[2][0].taskIds).toEqual(ids.slice(500))
    action.onClick()
    await wait(() => expect(calls).toHaveLength(4))
    expect(calls[3][0]).toMatchObject({ taskIds: ids.slice(0, 500), linked: false })
  })
})

it.live('sends large selections in bounded requests', () =>
  screen(null, async () => {
    const ids = Array.from({ length: 1101 }, (_, index) => `task-${index}`)
    expect(await linkMedia(['band'], ids, true)).toEqual({
      linked: 1101,
      waiting: 0,
      missing: 0,
      already: [],
      restored: [],
      taskIds: ids
    })
    const sizes = fixture.client['Parties.LinkMedia'].mock.calls.map(
      ([{ taskIds }]) => taskIds.length
    )
    expect(sizes).toEqual([500, 500, 101])
  })
)

it.live('stops at the party limit for new parties too and says why', () =>
  screen(createElement(PartyLinkDialog, { close, taskIds: ['a'] }), async () => {
    const many = Array.from({ length: LINK_PARTY_LIMIT + 1 }, (_, index) => ({
      id: `party-${index}`,
      name: `Party ${index}`,
      kind: 'person'
    }))
    fixture.client['Parties.Find'].mockResolvedValue({
      rows: many,
      total: many.length,
      next: null,
      partial: false,
      revision: 1
    })
    const search = document.querySelector('input[type="search"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'party')
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(() => expect(document.querySelectorAll('.party-link-option')).toHaveLength(21))
    const boxes = [...document.querySelectorAll('.party-link-option input')]
    for (const box of boxes.slice(0, LINK_PARTY_LIMIT)) {
      box.click()
    }
    const status = () => document.querySelector('.party-actions [role="status"]').textContent
    await wait(() => expect(status()).toBe(m.limit.replace('{{count}}', '20')))
    expect(boxes[LINK_PARTY_LIMIT].disabled).toBe(true)
    expect(button(m.newParty).disabled).toBe(true)
    boxes[0].click()
    await wait(() => expect(status()).toBe(m.selected.replace('{{count}}', '19')))
    expect(button(m.newParty).disabled).toBe(false)
    boxes[LINK_PARTY_LIMIT].click()
    await wait(() => expect(status()).toBe(m.limit.replace('{{count}}', '20')))
    button(m.confirm).click()
    await wait(() => expect(close).toHaveBeenCalledTimes(1))
    expect(fixture.client['Parties.LinkMedia'].mock.calls[0][0].partyIds).toHaveLength(20)
  })
)

for (const [name, account] of [
  ['party', undefined],
  ['account', { id: 'one', label: 'Instagram · northline' }]
]) {
  it.live(`tells before a ${name} folder is chosen that moved images get new names`, () =>
    screen(
      createElement(PartyFolder, {
        partyId: 'band',
        account,
        folders: { general: '/fixture/general', directory: null, accounts: [] },
        onChanged: vi.fn()
      }),
      async () => {
        const box = document.querySelector('.party-folder input[type="checkbox"]')
        expect(document.getElementById(box.getAttribute('aria-describedby'))?.textContent).toBe(
          'Images get new names.'
        )
        expect(en.parties.moveAccountHint).toContain('Images get new names.')
      }
    )
  )
}

it.live('does not claim that files move while the folder picker may still be open', () => {
  const file = { id: 'photo', path: '/fixture/photo.jpg', kind: 'image', sources: [] }
  const gallery = createElement(PartyGallery, {
    items: [file],
    onOpen: vi.fn(),
    selection: { items: [file], busy: true, onMove: vi.fn(), onCheck: vi.fn(), onClear: vi.fn() }
  })
  const folder = createElement(PartyFolder, {
    partyId: 'band',
    folders: { general: '/fixture/general', directory: null, accounts: [] },
    onChanged: vi.fn()
  })
  return screen(createElement('div', null, gallery, folder), async () => {
    const text = 'Files move after you choose a folder. This can take a while.'
    const bar = document.querySelector('.party-move-bar')
    expect(bar.querySelector('[role="status"]').textContent).toBe(text)
    expect(bar.querySelector('button:last-child').textContent).toBe('Move (1)')
    fixture.client['Parties.SetFolder'] = vi.fn(() => new Promise(() => undefined))
    document.querySelector('.party-folder input[type="checkbox"]').click()
    button(en.partyFolders.choose).click()
    await wait(() =>
      expect(document.querySelector('.party-folder [role="status"]')?.textContent).toBe(text)
    )
  })
})
