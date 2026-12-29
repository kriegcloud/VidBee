// @vitest-environment happy-dom
import { afterEach, expect, it } from '@effect/vitest'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { SubscriptionFormDialog } from '../../src/renderer/src/components/subscription/SubscriptionFormDialog'

const fixture = vi.hoisted(() => ({
  select: vi.fn(),
  resolve: vi.fn(),
  folders: vi.fn(),
  feed: vi.fn()
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry', () => ({
  partyClient: async () => ({
    'Parties.ResolveAccounts': fixture.resolve,
    'Parties.Folders': fixture.folders
  })
}))
vi.mock('@renderer/composition/SubscriptionCapabilitiesProvider', () => ({
  useSubscriptionCapabilities: () => ({ selectDirectory: fixture.select })
}))
vi.mock('@renderer/store/settings', async () => ({
  settingsAtom: (await import('jotai')).atom({ downloadPath: '/general' })
}))
vi.mock('@renderer/runtime/SubscriptionProjection.atoms', async () => ({
  resolveFeedAtom: (await import('jotai')).atom(null, (_get, _set, url) => fixture.feed(url))
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }))
vi.mock('../../src/renderer/src/lib/logger', () => ({ logger: { error: vi.fn() } }))

const url = 'https://x.com/fixture'
const profile = {
  sourceKind: 'profile',
  platform: 'x',
  profileOwner: 'fixture',
  availableCategories: ['posts']
}
const directory = () => document.querySelector('input[dir=ltr][readonly]')
const click = (key) =>
  Array.from(document.querySelectorAll('button'))
    .find((node) => node.textContent === `subscriptions.actions.${key}`)
    .click()
let root
afterEach(() => {
  root.unmount()
  document.body.replaceChildren()
  vi.resetAllMocks()
})
const open = () => {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  fixture.feed.mockResolvedValue(profile)
  fixture.resolve.mockResolvedValue([
    {
      state: 'claimed',
      standing: 'live',
      owner: { id: 'p' },
      accountId: 'a',
      url
    }
  ])
  const onSave = vi.fn(async () => {})
  root.render(
    createElement(SubscriptionFormDialog, {
      mode: 'add',
      initialUrl: url,
      open: true,
      onClose: vi.fn(),
      onSave
    })
  )
  return onSave
}

it.each([false, true])(
  'shows the effective folder and saves only a picker override (picked %s)',
  async (picked) => {
    fixture.folders.mockResolvedValue({
      partyId: 'p',
      directory: '/party',
      general: '/general',
      accounts: [
        { accountId: 'other', directory: '/wrong' },
        { accountId: 'a', directory: '/account' }
      ]
    })
    const save = open()
    await vi.waitFor(() => expect(directory()?.value).toBe('/account'), { timeout: 3000 })
    expect(directory().labels[0].textContent).toBe('partyFolders.title')
    expect(fixture.resolve).toHaveBeenCalledExactlyOnceWith({ urls: [url] })
    expect(fixture.folders).toHaveBeenCalledExactlyOnceWith({ partyId: 'p' })
    if (picked) {
      fixture.select.mockResolvedValue('/general/custom')
      click('selectDirectory')
      await vi.waitFor(() => expect(directory().value).toBe('/general/custom'))
    }
    click('add')
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0]).toMatchObject({
      url,
      downloadDirectory: picked ? '/general/custom' : '/general/Subscriptions'
    })
  }
)

it('ignores a late folder reply after switching to an unrelated feed', async () => {
  const pending = Promise.withResolvers()
  fixture.folders.mockReturnValue(pending.promise)
  open()
  await vi.waitFor(() => expect(fixture.folders).toHaveBeenCalled(), { timeout: 3000 })
  fixture.feed.mockResolvedValue({ sourceKind: 'rss' })
  const field = document.querySelector('input[placeholder^="https"]')
  const feed = 'https://example.org/feed'
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, feed)
  field.dispatchEvent(new window.Event('input', { bubbles: true }))
  await vi.waitFor(() => expect(fixture.feed).toHaveBeenCalledWith(feed), { timeout: 3000 })
  pending.resolve({ partyId: 'p', accounts: [], directory: '/obsolete' })
  await pending.promise
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(directory().value).toBe('/general/Subscriptions')
  expect(fixture.resolve).toHaveBeenCalledTimes(1)
})
