// @vitest-environment happy-dom
import { afterEach, expect, it } from '@effect/vitest'
import { OnlyFansProfileState } from '@vidbee/downloader-core/onlyfans-profile'
import {
  InstagramCategoryState,
  InstagramInspectionErrorCode
} from '@vidbee/downloader-core/Profile.model'
import { SocialProfileState } from '@vidbee/downloader-core/ProfilePersistence.model'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { makePartyMapQueue } from '../../src/main/lib/parties/PartyMapQueue'
import { MapProblem } from '../../src/main/lib/parties/PartyMapQueue.model'
import { DownloadDialog } from '../../src/renderer/src/components/download/DownloadDialog'
import { FailureCode, PartyFailure } from '../../src/shared/Parties.model'
import { MapErrorCode } from '../../src/shared/PartyMapQueue.model'

const fixture = vi.hoisted(() => ({ client: {}, toast: vi.fn(), ipc: {} }))
vi.mock('../../src/renderer/src/lib/ipc', () => ({
  ipcServices: fixture.ipc,
  ipcEvents: { on: vi.fn(), removeListener: vi.fn(), getPathForFile: () => '' }
}))
vi.mock('../../src/renderer/src/components/subscription/useProfileSubscribe', () => ({
  useProfileSubscribe: () => ({ dialog: null, isSubscribed: () => false, openSubscribe: vi.fn() })
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => String(key) }) }))
vi.mock('../../src/renderer/src/i18n', () => ({ default: { t: (key) => key } }))
vi.mock('sonner', () => ({ toast: { error: fixture.toast } }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry', () => ({
  bindPartyDocument: () => () => undefined,
  partyClient: async () => fixture.client
}))

const url = 'https://www.instagram.com/fixture/'
const batchKey = 'vidbee.profileMapBatch.v1'
const choiceKey = 'vidbee.mapAutoDownload'
const categories = ['highlights', 'posts', 'reels', 'tagged', 'stories']
let cleanup = []

/** The queue of the main process, with a mapper that a test can hold or fail. */
const connect = (map) => {
  const download = vi.fn()
  const queue = makePartyMapQueue({
    attempts: { read: Effect.succeed(null), setAside: Effect.void, write: () => Effect.void },
    canMap: () => Effect.succeed(true),
    accounts: () => Effect.succeed([{ url, name: 'Fixture', site: 'instagram' }]),
    closing: () => false,
    describe: (_url, key) => ({ category: key, labelKey: null }),
    download: (_account, key) =>
      Effect.try({
        try: () => {
          download(key)
          return true
        },
        catch: ({ message }) => MapProblem.make({ code: 'failed', state: null, message })
      }),
    sources: () =>
      Stream.fromIterable(
        categories.map((key) => ({
          key,
          category: key,
          labelKey: null,
          map: (wanted) =>
            Effect.andThen(
              // Like a real mapper, an interruption waits until it has let go of the profile.
              Effect.uninterruptible(
                Effect.tryPromise({
                  try: () => map(key),
                  catch: () => MapProblem.make({ code: 'authRequired', state: null, message: null })
                })
              ),
              Effect.map(wanted, (isWanted) => (isWanted ? 'later' : 'skipped'))
            )
        }))
      ),
    store: { read: Effect.succeed(null), setAside: Effect.void, write: () => Effect.void }
  })
  const control = vi.fn((input) => Effect.runPromise(queue.control(input)))
  fixture.client = {
    'Parties.MapQueue': (input) => Effect.runPromise(queue.status(input)),
    'Parties.ControlMapQueue': control
  }
  const read = () => Effect.runPromise(queue.status({}))
  return { control, download, queue, read }
}
const mount = (content) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const close = () => {
    root.unmount()
    host.remove()
  }
  cleanup.push(close)
  root.render(content)
  return { close, host }
}
const show = async (scope) => {
  const { ProfileMapBatchStatus } = await import(
    '../../src/renderer/src/components/download/ProfileMapBatchStatus'
  )
  const { close, host } = mount(createElement(ProfileMapBatchStatus, { scope }))
  const button = (key) =>
    Array.from(host.querySelectorAll('button')).find(
      (node) =>
        node.textContent === (key === 'retry' ? 'profileChecks.retryAll' : `profileMapBatch.${key}`)
    )
  return { button, close, host }
}
const open = (scope) => {
  // A fresh module is a reloaded window: it knows nothing about earlier runs.
  vi.resetModules()
  return show(scope)
}
/** What Home knows in the window that was opened last. */
const home = async () => {
  const { getDefaultStore } = await import('jotai')
  const store = await import('../../src/renderer/src/store/download-notices')
  return {
    clear: store.clearStartFailures,
    notices: () => getDefaultStore().get(store.startFailureGroupsAtom),
    report: store.reportStartFailure
  }
}
const saveInWindow = () => {
  window.localStorage.setItem(choiceKey, 'off')
  window.localStorage.setItem(
    batchKey,
    JSON.stringify({
      version: 1,
      scope: 'party:fixture',
      enabled: false,
      entries: [
        {
          account: { url, label: 'Fixture' },
          complete: false,
          done: ['highlights', 'posts', 'reels', 'tagged'],
          failed: [],
          pending: []
        }
      ]
    })
  )
}
afterEach(() => {
  for (const close of cleanup) {
    close()
  }
  cleanup = []
  window.localStorage.clear()
  fixture.toast.mockReset()
})

it('hands work saved by the window over and retries only the remaining source', async () => {
  saveInWindow()
  const map = vi.fn().mockRejectedValueOnce(new Error('Sign in')).mockResolvedValue(undefined)
  const { control, download, read } = connect(map)
  const { button } = await open('directory')
  await vi.waitFor(() => expect(button('resume')).toBeDefined())
  expect(button('discard')).toBeDefined()
  expect(control).toHaveBeenCalledExactlyOnceWith({
    action: 'import',
    batch: expect.any(String),
    autoDownload: false
  })
  expect(window.localStorage.length).toBe(0)
  expect(map).not.toHaveBeenCalled()
  button('resume').click()
  await vi.waitFor(() => expect(button('retry')).toBeDefined(), { timeout: 5000 })
  expect(map).toHaveBeenCalledExactlyOnceWith('stories')
  button('retry').click()
  await pressed('profileChecks.confirm')
  await vi.waitFor(
    async () =>
      expect((await read()).queue).toMatchObject({
        phase: 'finished',
        processed: 1,
        errors: []
      }),
    { timeout: 5000 }
  )
  expect(map).toHaveBeenCalledTimes(2)
  expect(map).toHaveBeenLastCalledWith('stories')
  expect(download).not.toHaveBeenCalled()
})

it('keeps the saved work in the window until the main process has taken it', async () => {
  saveInWindow()
  const { control } = connect(vi.fn())
  control.mockRejectedValueOnce(PartyFailure.make({ code: 'unavailable' }))
  const first = await open('directory')
  await vi.waitFor(() => expect(control).toHaveBeenCalledOnce())
  expect(window.localStorage.getItem(batchKey)).toBeTruthy()
  first.close()
  const second = await open('directory')
  await vi.waitFor(() => expect(second.button('resume')).toBeDefined())
  expect(window.localStorage.getItem(batchKey)).toBeNull()
})

it('hands the download choice over although an agent was first with a run', async () => {
  saveInWindow()
  const release = Promise.withResolvers()
  const { download, queue, read } = connect(() => release.promise)
  await Effect.runPromise(queue.control({ action: 'start', partyId: 'other' }))
  const { button } = await open('directory')
  await vi.waitFor(() => expect(button('pause')).toBeDefined())
  expect((await read()).autoDownload).toBe(false)
  expect(window.localStorage.length).toBe(0)
  release.resolve()
  await vi.waitFor(async () => expect((await read()).queue?.phase).toBe('finished'))
  expect(download).not.toHaveBeenCalled()
})

it('tells Home which downloads of a run did not start, also after its page was closed', async () => {
  const release = Promise.withResolvers()
  const map = vi.fn(() => release.promise)
  const { download, read } = connect(map)
  const broken = (key) => {
    if (key === 'posts' || key === 'reels') {
      throw new Error('The folder is gone')
    }
  }
  download.mockImplementation(broken)
  const page = await open('directory')
  const { notices } = await home()
  const { mapAllPartyAccounts } = await import('../../src/renderer/src/lib/map-queue-client')
  await mapAllPartyAccounts('fixture')
  await vi.waitFor(() => expect(page.button('pause')).toBeDefined())
  page.close()
  release.resolve()
  await vi.waitFor(() => expect(notices()).toHaveLength(1), { timeout: 5000 })
  expect(notices()).toMatchObject([{ message: 'The folder is gone', owner: '@Fixture' }])
  expect(notices()[0].names).toEqual(['instagram:fixture:posts', 'instagram:fixture:reels'])

  // The notice outlives the window. A dismissed one stays away until the downloads fail again.
  await open('directory')
  const second = await home()
  expect(second.notices()).toHaveLength(1)
  second.clear(second.notices()[0].names)
  expect(second.notices()).toEqual([])
  const again = await open('directory')
  const third = await home()
  await vi.waitFor(() => expect(again.button('retry')).toBeDefined())
  expect(third.notices()).toEqual([])
  const { runId } = (await read()).queue
  const { profileMapQueue } = await import('../../src/renderer/src/lib/map-queue-client')
  await profileMapQueue.retry(runId)
  await vi.waitFor(() => expect(third.notices()).toHaveLength(1), { timeout: 5000 })

  download.mockImplementation(() => undefined)
  await profileMapQueue.retry(runId)
  await vi.waitFor(() => expect(third.notices()).toEqual([]), { timeout: 5000 })
  expect(map).toHaveBeenCalledTimes(categories.length)
})

it('keeps the notice of a map by hand until a run downloads the same part', async () => {
  const map = vi.fn(async (key) => {
    if (key === 'posts' && map.mock.calls.length <= categories.length) {
      throw new Error('Sign in')
    }
  })
  const { download, queue, read } = connect(map)
  await open('directory')
  const { notices, report } = await home()
  const client = await import('../../src/renderer/src/lib/map-queue-client')
  const names = () => notices().flatMap((notice) => notice.names)
  const run = async (count) => {
    const previous = (await read()).queue
    await client.mapAllPartyAccounts('fixture', previous?.errorCount ? previous.runId : null)
    await vi.waitFor(
      async () => {
        expect(map).toHaveBeenCalledTimes(count * categories.length)
        expect((await read()).queue.phase).toBe('finished')
      },
      { timeout: 5000 }
    )
    // This reads the end of the run as well.
    await client.readMapAutoDownload()
  }
  report({ message: 'The folder is gone', name: 'instagram:fixture:posts', owner: '@fixture' })
  report({ message: 'The folder is gone', name: 'instagram:other:posts', owner: '@other' })
  // A first run cannot read the posts, and a second one only maps them.
  await run(1)
  expect(names()).toEqual(['instagram:fixture:posts', 'instagram:other:posts'])
  await Effect.runPromise(queue.control({ action: 'autoDownload', enabled: false }))
  await run(2)
  expect(names()).toEqual(['instagram:fixture:posts', 'instagram:other:posts'])
  expect(download).toHaveBeenCalledTimes(categories.length - 1)

  await Effect.runPromise(queue.control({ action: 'autoDownload', enabled: true }))
  await run(3)
  expect(names()).toEqual(['instagram:other:posts'])
})

it('learns what runs did while no page was open, although they are gone', async () => {
  const { download, queue, read } = connect(async () => undefined)
  await open('directory')
  const before = await home()
  before.report({ message: 'No space', name: 'instagram:fixture:posts', owner: '@fixture' })
  before.report({ message: 'No space', name: 'instagram:fixture:tagged', owner: '@fixture' })
  for (const close of cleanup.splice(0)) {
    close()
  }
  download.mockImplementation((key) => {
    if (key === 'highlights') {
      throw new Error('The folder is gone')
    }
  })
  const control = (input) => Effect.runPromise(queue.control(input))
  await control({ action: 'start', url })
  await vi.waitFor(async () => expect((await read()).queue?.phase).toBe('finished'))
  expect((await control({ action: 'cancel' })).queue).toBeNull()

  await open('directory')
  const { notices } = await home()
  await vi.waitFor(() =>
    expect(notices()).toEqual([
      {
        message: 'The folder is gone',
        names: ['instagram:fixture:highlights'],
        owner: '@fixture',
        site: 'instagram'
      }
    ])
  )
})

it('drops a notice on every page once an agent starts the downloads, and asks only while one is open', async () => {
  const { queue } = connect(vi.fn())
  const asked = vi.spyOn(fixture.client, 'Parties.MapQueue')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  cleanup.push(() => vi.useRealTimers())
  vi.resetModules()
  const { createElement: element, useEffect } = await import('react')
  const { createRoot: mount } = await import('react-dom/client')
  const { useStartNoticeUpdates } = await import('../../src/renderer/src/lib/map-queue-client')
  const { notices, report } = await home()
  const shown = vi.fn()
  const Page = () => {
    useStartNoticeUpdates()
    useEffect(shown, [])
    return null
  }
  const root = mount(document.createElement('div'))
  cleanup.push(() => root.unmount())
  root.render(element(Page))
  await vi.waitFor(() => expect(shown).toHaveBeenCalled())
  await vi.advanceTimersByTimeAsync(20_000)
  expect(asked).not.toHaveBeenCalled()

  report({ message: 'No space', name: 'instagram:fixture:posts', owner: '@fixture' })
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(5000)
    expect(asked.mock.calls.length).toBeGreaterThan(1)
  })
  expect(notices()).toHaveLength(1)
  await Effect.runPromise(queue.started({ site: 'instagram', profile: url, listing: 'posts' }))
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(5000)
    expect(notices()).toEqual([])
  })
  await vi.waitFor(async () => {
    asked.mockClear()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(asked).not.toHaveBeenCalled()
  })
})

it('downloads nothing after a map while the shared choice cannot be read', async () => {
  const { queue } = connect(vi.fn())
  const answer = fixture.client['Parties.MapQueue']
  fixture.client['Parties.MapQueue'] = () =>
    Promise.reject(PartyFailure.make({ code: 'unavailable' }))
  vi.resetModules()
  const { readMapAutoDownload } = await import('../../src/renderer/src/lib/map-queue-client')
  expect(await readMapAutoDownload()).toBe(false)
  fixture.client['Parties.MapQueue'] = answer
  expect(await readMapAutoDownload()).toBe(true)
  await Effect.runPromise(queue.control({ action: 'autoDownload', enabled: false }))
  expect(await readMapAutoDownload()).toBe(false)
})

it('keeps unrelated controls out of party and download surfaces across window restarts', async () => {
  const release = Promise.withResolvers()
  const { queue } = connect(() => release.promise)
  await Effect.runPromise(queue.control({ action: 'start', partyId: 'other' }))
  const first = await open('directory')
  await vi.waitFor(() => expect(first.button('pause')).toBeDefined())
  first.close()
  const foreign = await Promise.all(
    ['party:fixture', url, 'https://onlyfans.com/example', 'https://x.com/example'].map((scope) =>
      show(scope)
    )
  )
  const second = await show('directory')
  await vi.waitFor(() => expect(second.button('pause')).toBeDefined())
  for (const screen of foreign) {
    expect(screen.host.querySelector('button')).toBeNull()
  }
  second.button('pause').click()
  await vi.waitFor(() => expect(second.host.textContent).toContain('profileMapBatch.stopping'))
  release.resolve()
  await vi.waitFor(() => expect(second.button('resume')).toBeDefined(), { timeout: 5000 })
  second.button('discard').click()
  await pressed('profileChecks.confirmDiscard')
  await vi.waitFor(() => expect(second.host.textContent).toBe(''))
})

it('discards the run on screen, never one that an agent started since the last poll', async () => {
  const release = Promise.withResolvers()
  const map = vi.fn().mockRejectedValue(new Error('Sign in'))
  const { control, queue, read } = connect(map)
  await Effect.runPromise(queue.control({ action: 'start', url }))
  await vi.waitFor(async () => expect((await read()).queue?.phase).toBe('finished'))
  const { button, host } = await open('directory')
  await vi.waitFor(() => expect(button('discard')).toBeDefined())
  const shown = (await read()).queue.runId
  map.mockReset().mockReturnValue(release.promise)
  const { queue: started } = await Effect.runPromise(
    queue.control({ action: 'start', partyId: 'other' })
  )
  // An idle window reads the queue every five seconds, so it still shows the finished run.
  button('discard').click()
  await pressed('profileChecks.confirmDiscard')
  await vi.waitFor(() => expect(button('pause')).toBeDefined())
  expect(host.textContent).not.toContain('profileMapBatch.otherParty')
  expect(control).toHaveBeenCalledExactlyOnceWith({ action: 'cancel', runId: shown })
  expect(fixture.toast).toHaveBeenCalledWith('parties.error_conflict')
  expect((await read()).queue).toMatchObject({
    runId: started.runId,
    phase: 'mapping',
    stopping: false
  })
  button('cancel').click()
  await vi.waitFor(() => expect(host.textContent).toContain('profileMapBatch.stopping'))
  expect(control).toHaveBeenLastCalledWith({ action: 'cancel', runId: started.runId })
  release.resolve()
})

it('removes a run that was cancelled after an account failed, also from the page of another party', async () => {
  const release = Promise.withResolvers()
  const map = vi.fn().mockRejectedValueOnce(new Error('Sign in')).mockReturnValue(release.promise)
  const { control, queue, read } = connect(map)
  await Effect.runPromise(queue.control({ action: 'start', partyId: 'other' }))
  await vi.waitFor(() => expect(map).toHaveBeenCalledTimes(2))
  const screens = [await open('directory')]
  const unrelated = [await show('party:fixture'), await show(url)]
  for (const { button } of screens) {
    await vi.waitFor(() => expect(button('cancel')).toBeDefined())
  }
  screens[0].button('cancel').click()
  // The mapper still works, so nothing can be removed yet.
  await vi.waitFor(() => expect(screens[0].button('cancel').disabled).toBe(true))
  expect(screens[0].button('discard')).toBeUndefined()
  release.resolve()
  const { runId } = (await read()).queue
  for (const { button, host } of screens) {
    await vi.waitFor(() => expect(button('discard')).toBeDefined(), { timeout: 8000 })
    expect(button('discard').disabled).toBe(false)
    expect(host.textContent).toContain('profileMapBatch.cancelled')
    // The queue refuses to retry a cancelled run.
    for (const key of ['cancel', 'pause', 'resume', 'retry']) {
      expect(button(key), key).toBeUndefined()
    }
  }
  for (const screen of unrelated) {
    expect(screen.host.querySelector('button')).toBeNull()
  }
  const { button, host } = screens[0]
  button('discard').click()
  await pressed('profileChecks.confirmDiscard')
  await vi.waitFor(() => expect(host.textContent).toBe(''))
  expect(control).toHaveBeenLastCalledWith({ action: 'cancel', runId })
  expect((await read()).queue).toBeNull()
})

it('says when a command did not reach the queue and keeps the run on screen', async () => {
  const { control, queue } = connect(() => new Promise(() => undefined))
  await Effect.runPromise(queue.control({ action: 'start', url }))
  const { button, host } = await open(url)
  await vi.waitFor(() => expect(button('pause')).toBeDefined())
  expect(host.textContent).not.toContain('profileMapBatch.otherProfile')
  control.mockRejectedValueOnce(PartyFailure.make({ code: 'pending' }))
  button('pause').click()
  await vi.waitFor(() =>
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith('parties.error_pending')
  )
  expect(button('pause')).toBeDefined()
})

const label = { account: 'Fixture', site: null, category: 'posts', labelKey: null }
const failure = (part, id) => ({ id, label, code: 'failed', state: null, message: null, ...part })
/** The rows of the problem list of a finished run with these errors. */
const problems = async (parts) => {
  const errors = parts.map(failure)
  fixture.client = {
    'Parties.MapQueue': async () => ({
      autoDownload: true,
      queue: {
        runId: 'run',
        partyId: 'fixture',
        url: null,
        phase: 'finished',
        total: 1,
        processed: 1,
        current: null,
        stopping: false,
        problem: null,
        errorCount: errors.length,
        errors
      }
    })
  }
  const { host } = await open('directory')
  await vi.waitFor(() => expect(host.querySelector('li')).not.toBeNull())
  for (let count = 25; count < errors.length; count += 25) {
    await pressed('profileChecks.more')
    await vi.waitFor(() => expect(host.querySelectorAll('li').length).toBeGreaterThan(count))
  }
  expect(host.querySelectorAll('li')).toHaveLength(errors.length)
  return [...host.querySelectorAll('li')]
}
const english = (key) => key.split('.').reduce((texts, part) => texts?.[part], en)

it('has a plain text for every code and state that a mapping step can end with', async () => {
  const fallback = 'profileMapBatch.incomplete'
  // These say nothing about the cause, so the general text is the right one for them.
  const general = ['cancelled', 'unscanned', 'idle', 'mapping', 'ready', 'empty', 'complete']
  const states = [
    ...InstagramInspectionErrorCode.literals,
    ...InstagramCategoryState.literals,
    ...SocialProfileState.literals,
    ...OnlyFansProfileState.literals,
    // A state no literal knows, and no state at all.
    'something-new',
    null
  ]
  const parts = [
    ...MapErrorCode.literals.map((code) => ({ code })),
    ...states.map((state) => ({ code: 'incomplete', state })),
    ...FailureCode.literals.map((state) => ({ label: null, state }))
  ]
  const rows = await problems(parts)
  for (const [at, { code, label, state }] of parts.entries()) {
    const name = `${code ?? 'party'} ${state}`
    const [key] = rows[at].textContent.replace('Fixture · posts · ', '').split(',')
    expect(english(key), name).toBeTypeOf('string')
    expect(english(key), name).not.toContain('{{')
    const unnamed =
      state === undefined
        ? ['incomplete', 'failed'].includes(code)
        : label !== null && [...general, 'something-new', null].includes(state)
    expect(key === fallback, name).toBe(unnamed)
  }
})

it('explains known technical errors and keeps the original text as a detail', async () => {
  const known = [
    [
      { message: 'RateLimited: VK is limiting requests from this network. Retry later.' },
      'reason_limited'
    ],
    [
      { message: 'Error: AuthRequired: X rejected the dedicated browser cookies.' },
      'reason_signIn'
    ],
    [
      {
        code: 'incomplete',
        message: 'Profile mapping stopped before traversal completed. Saved items were retained.',
        state: 'partial'
      },
      'reason_stopped'
    ],
    [{ message: 'No media pins were found on this Pinterest page.' }, 'reason_nothing'],
    [{ code: 'incomplete', state: 'partial', message: 'Read timed out' }, 'reason_stopped'],
    [{ message: 'Something new' }, 'incomplete']
  ]
  const rows = await problems([
    ...known.map(([part]) => part),
    { code: 'incomplete', state: 'network' },
    { state: 'network', label: null }
  ])
  for (const [at, [{ message }, reason]] of known.entries()) {
    expect(rows[at].textContent).toBe(`Fixture · posts · profileMapBatch.${reason}${message}`)
    expect(rows[at].querySelector('small').textContent).toBe(message)
  }
  // A code is not a message of the site, so it has no detail.
  expect(rows.at(-2).textContent).toBe('Fixture · posts · profileMapBatch.reason_network')
  // The accounts of the party could not be read. That is not a message of a site.
  expect(rows.at(-1).textContent).toBe('parties.error_network,parties.error_unavailable')
})

const pressed = async (text) => {
  const find = () =>
    [...document.querySelectorAll('button')].find((node) => node.textContent === text)
  await vi.waitFor(() => expect(find()?.disabled).toBe(false))
  find().click()
}

it('starts one run for the party from the button of its accounts', async () => {
  const release = Promise.withResolvers()
  const { control, queue } = connect(() => release.promise)
  vi.resetModules()
  const { PartyMapAccounts } = await import('../../src/renderer/src/pages/parties/PartyMapAccounts')
  const { host } = mount(
    createElement(PartyMapAccounts, {
      partyId: 'fixture',
      disabled: false,
      fallback: { current: null }
    })
  )
  await pressed('profileMapBatch.mapLinked')
  await vi.waitFor(() => expect(control).toHaveBeenCalledOnce())
  expect(host.textContent).not.toContain('profileMapBatch.pause')
  expect(control).toHaveBeenCalledExactlyOnceWith({
    action: 'start',
    replaceRunId: null,
    partyId: 'fixture'
  })
  expect((await Effect.runPromise(queue.status({}))).queue).toMatchObject({
    partyId: 'fixture',
    stopping: false
  })
  // The queue is taken, so the button waits.
  const start = [...host.querySelectorAll('button')].find(
    (node) => node.textContent === 'profileMapBatch.mapLinked'
  )
  expect(start.disabled).toBe(true)
  release.resolve()
})

it('turns the shared download choice off and on again from its box', async () => {
  const { control, queue } = connect(vi.fn())
  vi.resetModules()
  const { MapAutoDownloadToggle } = await import(
    '../../src/renderer/src/components/download/MapAutoDownloadToggle'
  )
  const { host } = mount(createElement(MapAutoDownloadToggle))
  const box = () => host.querySelector('[role="checkbox"]')
  await vi.waitFor(() => expect(box()?.getAttribute('aria-checked')).toBe('true'))
  for (const enabled of [false, true]) {
    box().click()
    await vi.waitFor(async () =>
      expect((await Effect.runPromise(queue.status({}))).autoDownload).toBe(enabled)
    )
    expect(control).toHaveBeenLastCalledWith({ action: 'autoDownload', enabled })
    await vi.waitFor(() => expect(box().getAttribute('aria-checked')).toBe(String(enabled)))
  }
  expect(control).toHaveBeenCalledTimes(2)
})

it.each([
  ['the account has an override', undefined, {}, '/account', '/party'],
  ['the party folder is inherited', undefined, {}, null, '/party'],
  ['the general folder is inherited', undefined, {}, null, null],
  ['no folder is chosen', '', {}],
  ['a folder is chosen', '/fixture/media', { destination: '/fixture/media' }]
])(
  'starts every source of a profile from its dialog while %s',
  async (_name, folder, chosen, directory, party) => {
    const profile = 'https://x.com/fixture'
    const { control } = connect(vi.fn())
    Object.assign(fixture.ipc, {
      download: {
        getSocialProfile: async () => ({
          platform: 'x',
          owner: 'fixture',
          profileUrl: profile,
          categories: {}
        }),
        listMappingJobs: async () => []
      },
      settings: { getAll: async () => ({ downloadPath: '' }) }
    })
    fixture.client['Parties.ResolveAccounts'] = async () => [
      {
        state: 'claimed',
        standing: 'live',
        owner: { id: 'p' },
        accountId: 'a'
      }
    ]
    fixture.client['Parties.Folders'] = async () => ({
      partyId: 'p',
      directory: party,
      general: '/general',
      accounts: [{ accountId: 'a', directory }]
    })
    mount(createElement(DownloadDialog, { profilesOnly: true, partyId: 'p' }))
    const field = () => document.querySelector('input[id$="-directory"]')
    await vi.waitFor(() => {
      window.dispatchEvent(new CustomEvent('vidbee:open-profile-mapper', { detail: profile }))
      expect(field()).not.toBeNull()
    })
    const type = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    expect(field().value).toBe(directory ?? party ?? '/general')
    if (folder !== undefined) {
      type.call(field(), folder)
      field().dispatchEvent(new window.Event('input', { bubbles: true }))
    }
    await pressed('instagramResume.mapAll')
    await vi.waitFor(() => expect(control).toHaveBeenCalled())
    expect(control).toHaveBeenCalledExactlyOnceWith({
      action: 'start',
      replaceRunId: null,
      url: profile,
      ...chosen
    })
  }
)

it.each([1, 2])(
  'shows an OnlyFans source while keeping counts for a batch of %i',
  async (total) => {
    const source = 'https://onlyfans.com/sample/media'
    fixture.client = {
      'Parties.MapQueue': async () => ({
        autoDownload: true,
        queue: {
          runId: 'check',
          url: total === 1 ? source : null,
          partyId: total === 1 ? null : 'fixture',
          total,
          processed: 0,
          current: { account: source, site: null, category: 'Posts', labelKey: null },
          phase: 'mapping',
          errorCount: 0,
          errors: [],
          stopping: false,
          problem: null
        }
      })
    }
    const { host, button } = await open(total === 1 ? source : 'directory')
    await vi.waitFor(() => expect(button('pause')).toBeDefined())
    expect(host.textContent).toContain('Posts')
    expect(host.textContent).toContain(total === 1 ? 'onlyFans.mapping' : 'profileMapBatch.mapping')
    if (total === 1) {
      expect(host.textContent).not.toContain('profileMapBatch.mapping')
    }
  }
)

const evidence = {
  incidentId: 'aec31201-0c4b-4739-a722-c112180c742c',
  attemptId: '64c143d2-e0d2-43df-8f12-9f4f1f046abc',
  stepId: 'opaque/private',
  partyId: 'party-secret',
  accountId: 'account-secret',
  at: Date.UTC(2026, 11, 28, 10),
  label: { ...label, account: 'sample_handle', site: 'instagram', category: 'stories' },
  outcome: 'failed',
  stage: 'map',
  code: 'authRequired',
  state: 'auth-required',
  message: 'sample_handle Cookie: sid=secret /home/owner https://host/a?sig=secret',
  saved: 'C:\\Users\\owner'
}

it('previews exactly what is copied and excludes URLs, paths, cookies and handles unless selected', async () => {
  vi.resetModules()
  const { CheckLog } = await import('../../src/renderer/src/pages/parties/ProfileChecks')
  const { DesktopChromeContext } = await import('../../src/renderer/src/desktop-chrome')
  const history = [
    evidence,
    {
      ...evidence,
      at: evidence.at + 5000,
      attemptId: 'second',
      outcome: 'succeeded',
      code: null,
      state: null
    },
    {
      ...evidence,
      attemptId: 'foreign',
      partyId: null,
      accountId: null,
      label: { ...label, account: 'https://host/private?token=secret' }
    }
  ]
  fixture.client = {
    'Parties.MapQueue': async () => ({ autoDownload: true, queue: null, history })
  }
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
  try {
    const { host } = mount(
      createElement(
        DesktopChromeContext.Provider,
        { value: { appVersion: '2.3.0' } },
        createElement(CheckLog, { scope: evidence })
      )
    )
    await vi.waitFor(() => expect(host.querySelectorAll('summary')).toHaveLength(2))
    host.querySelector('summary').click()
    await pressed('profileChecks.copy')
    const preview = () => host.querySelector('textarea')?.value
    await vi.waitFor(() => expect(preview()).toContain('VidBeep 2.3.0'))
    for (const field of [
      evidence.incidentId,
      evidence.attemptId,
      'instagram',
      'stories',
      'Sign-in required',
      'succeeded',
      '2026-12-28T10:00:00'
    ]) {
      expect(preview()).toContain(field)
    }
    expect(preview().match(/Account 1/g)).toHaveLength(2)
    expect(preview()).not.toMatch(/secret|sample_handle|Cookie|host|owner|opaque/)
    await pressed('profileChecks.clipboard')
    expect(copy).toHaveBeenLastCalledWith(preview())
    host.querySelector('input').click()
    await vi.waitFor(() => expect(preview()).toContain('@sample_handle'))
    expect(preview()).not.toMatch(/secret|Cookie|host|owner|opaque/)
    await pressed('profileChecks.clipboard')
    expect(copy).toHaveBeenLastCalledWith(preview())
    const { checkReport } = await import('../../src/renderer/src/pages/parties/check-report')
    expect(checkReport(history, '2.3.0', true)).not.toMatch(/https|secret|Cookie|host|owner|opaque/)
  } finally {
    copy.mockRestore()
  }
})

it('opens the empty directory log from its permanent button and returns focus on close', async () => {
  vi.resetModules()
  const { ChecksButton, ProfileChecks } = await import(
    '../../src/renderer/src/pages/parties/ProfileChecks'
  )
  fixture.client = {
    'Parties.MapQueue': async () => ({ autoDownload: true, queue: null, history: [] })
  }
  const { host } = mount(
    createElement('main', null, createElement(ChecksButton), createElement(ProfileChecks))
  )
  await vi.waitFor(() => expect(host.querySelector('button')).not.toBeNull())
  const button = host.querySelector('button')
  button.focus()
  button.click()
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('profileChecks.empty')
  )
  document.querySelector('[aria-label="parties.close"]').click()
  await vi.waitFor(() => expect(document.activeElement).toBe(button))
})

it('reviews one selected step and sends only its opaque id with the displayed run', async () => {
  const control = vi.fn()
  const errors = ['stories', 'highlights'].map((category, id) =>
    failure({ stepId: `step-${id}`, label: { ...label, category } }, id)
  )
  const status = {
    autoDownload: true,
    queue: {
      runId: 'reviewed',
      phase: 'finished',
      partyId: 'party',
      processed: 1,
      total: 1,
      errors,
      errorCount: 2
    }
  }
  fixture.client = {
    'Parties.MapQueue': async () => status,
    'Parties.ControlMapQueue': async (input) => {
      control(input)
      return status
    }
  }
  const { host } = await open('directory')
  await vi.waitFor(() => expect(host.querySelectorAll('input')).toHaveLength(2))
  host.querySelector('input').click()
  await pressed('profileChecks.selected')
  await vi.waitFor(() => expect(host.textContent).not.toContain('highlights'))
  expect(host.textContent).toContain('stories')
  expect(control).not.toHaveBeenCalled()
  await pressed('profileChecks.confirm')
  await vi.waitFor(() =>
    expect(control).toHaveBeenCalledExactlyOnceWith({
      action: 'retry',
      runId: 'reviewed',
      stepIds: ['step-0']
    })
  )
})

it('can report restored steps without fabricating an earlier timestamp or cause', async () => {
  const { currentReport, checkReport } = await import(
    '../../src/renderer/src/pages/parties/check-report'
  )
  const errors = ['stories', 'highlights'].map((category, id) =>
    failure({ code: 'previousFailure', label: { ...label, account: url, category } }, id)
  )
  const rows = currentReport({ runId: 'old', partyId: null, errors }, [])
  const preview = checkReport(rows, '2.3.0', false)
  expect(preview).toContain('instagram · stories')
  expect(preview).toContain('instagram · highlights')
  expect(preview).toContain('Earlier check did not retain a reason.')
  expect(preview).not.toMatch(/1970|fixture|https:|network|sign-in/i)
})

it.each([true, false])(
  'only offers a fresh check for an account still linked (live=%s)',
  async (live) => {
    vi.resetModules()
    const { CheckLog } = await import('../../src/renderer/src/pages/parties/ProfileChecks')
    const status = { autoDownload: false, queue: null, history: [evidence] }
    const control = vi.fn(async () => ({ ...status, accepted: true }))
    fixture.client = {
      'Parties.MapQueue': async () => status,
      'Parties.ControlMapQueue': control,
      'Parties.Profiles': async () => ({
        rows: live
          ? [{ standing: 'live', accountId: evidence.accountId, account: 'current_handle' }]
          : [],
        next: null
      })
    }
    const { host } = mount(createElement(CheckLog, { scope: null }))
    await vi.waitFor(() => expect(host.querySelector('summary')).toBeTruthy())
    host.querySelector('summary').click()
    await pressed('profileChecks.fresh')
    await vi.waitFor(() =>
      expect(host.textContent).toContain(
        live ? 'profileChecks.newWarning' : 'profileMapBatch.reason_missing'
      )
    )
    expect(control).not.toHaveBeenCalled()
    const start = [...host.querySelectorAll('button')].find((b) =>
      b.textContent.includes('profileChecks.confirmNew')
    )
    if (!live) {
      expect(start).toBeUndefined()
      return
    }
    expect(start.textContent).toContain('current_handle')
    start.click()
    await vi.waitFor(() =>
      expect(control).toHaveBeenCalledExactlyOnceWith({
        action: 'start',
        partyId: evidence.partyId,
        accountId: evidence.accountId,
        replaceRunId: null
      })
    )
  }
)

it('names a restored standalone profile once and keeps its two category labels', async () => {
  const errors = ['stories', 'highlights'].map((category, id) =>
    failure({ code: 'previousFailure', label: { ...label, account: url, category } }, id)
  )
  fixture.client = {
    'Parties.MapQueue': async () => ({
      autoDownload: false,
      queue: {
        runId: 'old',
        partyId: null,
        url,
        phase: 'finished',
        errorCount: 2,
        errors,
        processed: 1,
        total: 1
      }
    })
  }
  const { host } = await open('directory')
  await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))
  expect(host.textContent.match(/@fixture/g)).toHaveLength(1)
  expect(host.textContent).not.toContain('https:')
  expect(host.textContent.match(/profileMapBatch.previousFailure/g)).toHaveLength(1)
  expect([...host.querySelectorAll('li')].map((row) => row.textContent)).toEqual([
    'stories',
    'highlights'
  ])
})

it('keeps checkpoint references stable across new run ids without inventing attempt numbers', async () => {
  const { currentReport, checkReport } = await import(
    '../../src/renderer/src/pages/parties/check-report'
  )
  const errors = [failure({ stepId: evidence.incidentId, code: 'previousFailure' }, 0)]
  const render = (runId) =>
    checkReport(currentReport({ runId, partyId: null, errors }, []), '2.4.0', false)
  expect(render(crypto.randomUUID())).toBe(render(crypto.randomUUID()))
  expect(render('run')).toContain(evidence.incidentId)
  expect(render('run')).toContain('Attempt and time unknown')
})

it.each([
  { code: 'downloadFailed' },
  { code: 'previousFailure', downloadOnly: true },
  { code: 'incomplete', downloadOnly: true }
])('blocks download-only retry while automatic downloads are disabled (%j)', async (cause) => {
  const errors = [failure({ stepId: 'pending-download', ...cause }, 0)]
  const status = {
    autoDownload: false,
    queue: {
      runId: 'old',
      problem: 'storageError',
      partyId: 'linked',
      phase: 'finished',
      total: 1,
      processed: 1,
      errorCount: 1,
      errors
    }
  }
  const control = vi.fn()
  fixture.client = { 'Parties.MapQueue': async () => status, 'Parties.ControlMapQueue': control }
  const { host } = await open('directory')
  await pressed('profileChecks.retryAll')
  await vi.waitFor(() => expect(host.textContent).toContain('parties.mapAutoOff'))
  expect(
    [...host.querySelectorAll('button')].find(
      (button) => button.textContent === 'profileChecks.confirm'
    ).disabled
  ).toBe(true)
  expect(control).not.toHaveBeenCalled()
})

it('uses one alias across a retained attempt and a legacy checkpoint for the same account', async () => {
  const { checkReport } = await import('../../src/renderer/src/pages/parties/check-report')
  const report = checkReport(
    [
      evidence,
      {
        ...evidence,
        accountId: null,
        label: {
          ...evidence.label,
          site: null,
          account: 'https://www.instagram.com/sample_handle/'
        }
      }
    ],
    '2.3.0',
    false
  )
  expect(report.match(/Account 1 · instagram/g)).toHaveLength(2)
  expect(report).not.toContain('sample_handle')
})

it.each([
  'https://onlyfans.com/my/chats/chat/7',
  'https://onlyfans.com/my/collections/user-lists/purchased/posts/7'
])('offers a fresh standalone check for a discarded route %s', async (url) => {
  vi.resetModules()
  const { CheckLog } = await import('../../src/renderer/src/pages/parties/ProfileChecks')
  const status = {
    autoDownload: false,
    queue: null,
    history: [
      {
        ...evidence,
        outcome: 'discarded',
        partyId: null,
        accountId: null,
        label: { ...evidence.label, site: null, account: url }
      }
    ]
  }
  const control = vi.fn(async () => ({ ...status, accepted: true }))
  fixture.client = { 'Parties.MapQueue': async () => status, 'Parties.ControlMapQueue': control }
  const { host } = mount(createElement(CheckLog, { scope: null }))
  await vi.waitFor(() => expect(host.querySelector('summary')).toBeTruthy())
  host.querySelector('summary').click()
  await pressed('profileChecks.fresh')
  await vi.waitFor(() => expect(host.textContent).toContain('partyFolders.general'))
  const start = [...host.querySelectorAll('button')].find((b) =>
    b.textContent.includes('profileChecks.confirmNew')
  )
  start.click()
  await vi.waitFor(() =>
    expect(control).toHaveBeenCalledExactlyOnceWith({ action: 'start', url, replaceRunId: null })
  )
})
