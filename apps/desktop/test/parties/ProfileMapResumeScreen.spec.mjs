// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { ProfileMapBatchStatus } from '../../src/renderer/src/components/download/ProfileMapBatchStatus'
import { profileMapQueue } from '../../src/renderer/src/lib/batch-profile-mapping'

const fixture = vi.hoisted(() => {
  const url = 'https://www.instagram.com/fixture/'
  const storageKey = 'vidbee.profileMapBatch.v1'
  window.localStorage.setItem(
    storageKey,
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
  return { storageKey, url, inspect: vi.fn(), download: vi.fn() }
})
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }))
vi.mock('../../src/renderer/src/i18n', () => ({ default: { t: (key) => key } }))
vi.mock('../../src/renderer/src/hooks/use-mapping-jobs', () => ({ refreshMappingJobs: vi.fn() }))
vi.mock('../../src/renderer/src/lib/map-auto-download', () => ({ readMapAutoDownload: () => true }))
vi.mock('../../src/renderer/src/lib/ipc', () => ({
  ipcServices: {
    download: {
      inspectInstagramProfile: fixture.inspect,
      startInstagramProfileDownload: fixture.download
    }
  }
}))

it('shows paused work in the Parties directory and retries only the remaining source', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const button = (key) =>
    Array.from(host.querySelectorAll('button')).find(
      (node) => node.textContent === `profileMapBatch.${key}`
    )
  try {
    fixture.inspect
      .mockResolvedValueOnce({ categories: [{ category: 'stories', state: 'auth-required' }] })
      .mockResolvedValueOnce({
        inspectionId: 'fixture',
        categories: [
          {
            category: 'stories',
            state: 'ready',
            mappedAt: Date.now() + 60_000,
            items: [{ id: '1' }]
          }
        ]
      })
    root.render(createElement(ProfileMapBatchStatus, { scope: 'directory' }))
    await vi.waitFor(() => expect(button('resume')).toBeDefined())
    expect(button('discard')).toBeDefined()
    expect(fixture.inspect).not.toHaveBeenCalled()
    button('resume').click()
    await vi.waitFor(() => expect(button('retry')).toBeDefined())
    expect(fixture.inspect).toHaveBeenCalledExactlyOnceWith(fixture.url, ['stories'])
    expect(window.localStorage.getItem(fixture.storageKey)).toBeTruthy()
    button('retry').click()
    await vi.waitFor(() => expect(window.localStorage.getItem(fixture.storageKey)).toBeNull())
    expect(fixture.inspect).toHaveBeenCalledTimes(2)
    expect(fixture.inspect).toHaveBeenLastCalledWith(fixture.url, ['stories'])
    expect(fixture.download).not.toHaveBeenCalled()
    expect(profileMapQueue.snapshot()).toMatchObject({
      phase: 'finished',
      processed: 1,
      errors: []
    })
  } finally {
    root.unmount()
    host.remove()
    window.localStorage.removeItem(fixture.storageKey)
  }
})

it('explains known technical errors and keeps the original text as a detail', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const known = {
    'RateLimited: VK is limiting requests from this network. Retry later.': 'reason_limited',
    'Error: AuthRequired: X rejected the dedicated browser cookies.': 'reason_signIn',
    'Profile mapping stopped before traversal completed. Saved items were retained.':
      'reason_stopped',
    'No media pins were found on this Pinterest page.': 'reason_nothing',
    network: 'reason_network',
    'not-found': 'reason_missing'
  }
  const errors = [...Object.keys(known), 'Something new'].map((message, id) => ({
    id: String(id),
    label: 'Fixture',
    message
  }))
  const snapshot = vi.spyOn(profileMapQueue, 'snapshot').mockReturnValue({
    scope: 'directory',
    phase: 'finished',
    processed: 1,
    total: 1,
    errors,
    stopping: false
  })
  try {
    root.render(createElement(ProfileMapBatchStatus, { scope: 'directory' }))
    await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(errors.length))
    const rows = [...host.querySelectorAll('li')]
    for (const [at, [message, reason]] of Object.entries(known).entries()) {
      expect(rows[at].textContent).toBe(`Fixture · profileMapBatch.${reason}${message}`)
      expect(rows[at].querySelector('small').textContent).toBe(message)
    }
    expect(rows.at(-1).textContent).toBe('Fixture · Something new')
  } finally {
    snapshot.mockRestore()
    root.unmount()
    host.remove()
  }
})
