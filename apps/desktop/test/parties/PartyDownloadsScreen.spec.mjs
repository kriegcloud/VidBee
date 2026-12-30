// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import en from '@vidbee/i18n/locales/en'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyDownloads } from '../../src/renderer/src/pages/parties/PartyDownloads.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const calls = vi.hoisted(() => ({
  health: vi.fn(),
  preview: vi.fn(),
  start: vi.fn(),
  list: vi.fn(),
  control: vi.fn()
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({
    'Parties.Health': calls.health,
    'Parties.PreviewDownloads': calls.preview,
    'Parties.StartDownloads': calls.start,
    'Parties.DownloadBatches': calls.list,
    'Parties.ControlDownloads': calls.control
  })
}))
// Posters need the desktop bridge, which this screen does not.
vi.mock('../../src/renderer/src/hooks/use-local-poster.js', () => ({ useLocalPoster: vi.fn() }))
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({ DetailRow: () => null }))
const locale = vi.hoisted(() => ({ language: 'en' }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, values) => {
      if (
        typeof key === 'string' &&
        key.startsWith('partyDownloads.') &&
        typeof values?.count === 'number'
      ) {
        const label =
          en.partyDownloads[`${key.split('.')[1]}_${values.count === 1 ? 'one' : 'other'}`]
        if (label) {
          return label.replace('{{count}}', values.count).replace('{{present}}', values.present)
        }
      }
      return values?.size ? `${key} ${values.size}` : key
    },
    i18n: locale
  })
}))

const all = (id) => document.querySelectorAll(`[data-testid="downloads-${id}"]`)
const get = (id) => all(id)[0]
async function click(id, index = 0) {
  await vi.waitFor(() => expect(all(id)[index]?.disabled).toBe(false))
  all(id)[index].click()
}
function select(id, value) {
  get(id).value = value
  get(id).dispatchEvent(new Event('change', { bubbles: true }))
}
const sources = ['A', 'B', 'C'].map((id) => ({
  partyId: id,
  party: id,
  accountId: `${id}1`,
  account: id,
  site: 'x',
  standing: 'live',
  listing: id === 'A' ? 'media' : 'posts'
}))
const preview = {
  token: 'reviewed',
  eligible: 3,
  excluded: 2,
  duplicates: 1,
  unavailable: 0,
  knownBytes: 1_250_000,
  unknownSizes: 2,
  destinations: [
    { path: '/archive', free: 3_000_000 },
    { path: '/external', free: null }
  ]
}
const running = {
  id: 'batch',
  createdAt: 1000,
  phase: 'running',
  scope: { partyIds: [], accountIds: [], listings: [], policy: 'new', media: 'all' },
  total: 2,
  active: 0,
  pending: 1,
  completed: 0,
  failed: 1,
  skipped: 0
}
const scenario = (props, test, initial = [], known = sources) =>
  Effect.scoped(
    Effect.fnUntraced(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          vi.resetAllMocks()
        })
      )
      let rows = initial
      calls.health.mockResolvedValue({ sources: props.partyId ? known.slice(0, 1) : known })
      calls.preview.mockResolvedValue(preview)
      calls.list.mockImplementation(async () => rows)
      calls.start.mockImplementation(async () => {
        rows = [
          {
            id: 'batch',
            createdAt: 1000,
            phase: 'running',
            scope: calls.preview.mock.lastCall?.[0] ?? {
              partyIds: [],
              accountIds: [],
              listings: [],
              policy: 'new',
              media: 'all'
            },
            total: 3,
            active: 1,
            pending: 1,
            completed: 0,
            failed: 1,
            skipped: 0
          }
        ]
        return rows[0]
      })
      calls.control.mockImplementation(async ({ id, action }) => {
        const updated = {
          ...rows.find((row) => row.id === id),
          phase: { pause: 'paused', resume: 'running', cancel: 'cancelled', retry: 'running' }[
            action
          ],
          reason: action === 'pause' ? 'space' : null
        }
        rows = rows.map((row) => (row.id === id ? updated : row))
        return updated
      })
      root.render(createElement(PartyDownloads, props))
      yield* fromPromise(async () => {
        if (props.initialBatch) {
          await vi.waitFor(() => expect(get('batch')).toBeTruthy())
          await test()
          return
        }
        await click('open')
        await vi.waitFor(() =>
          expect(
            get('preview') ?? document.body.textContent.includes('partyDownloads.empty')
          ).toBeTruthy()
        )
        await test()
      })
    })()
  )

it.live(
  'shows a batch that an agent started while the open dialog was idle',
  () =>
    scenario({}, async () => {
      await vi.waitFor(() => expect(document.body.textContent).toContain('partyDownloads.idle'))
      expect(all('pause')).toHaveLength(0)
      await calls.start()
      await vi.waitFor(() => expect(all('pause')).toHaveLength(1), { timeout: 15_000 })
    }),
  30_000
)

it.live('distinguishes saved posts, transfers and known file counts', () =>
  scenario({}, async () => {
    for (const [posts, eligible, expectedFiles, summary, start] of [
      [12, 18, null, '12 posts · 18 downloads', 'Start 18 downloads'],
      [1, 100, undefined, '1 post · 100 downloads', 'Start 100 downloads'],
      [1, 1, 3, '1 post · 1 download · 3 expected files', 'Start 1 download']
    ]) {
      calls.preview.mockResolvedValueOnce({
        ...preview,
        posts,
        eligible,
        files: { known: expectedFiles ?? 0, unknown: expectedFiles == null ? 1 : 0 }
      })
      await click('preview')
      await vi.waitFor(() => expect(get('counts')?.textContent).toBe(summary))
      expect(get('start').textContent).toBe(start)
    }
    expect(calls.start).not.toHaveBeenCalled()
  })
)

const plans = {
  ...preview,
  posts: 1,
  eligible: 1,
  files: { known: 1, unknown: 0 },
  parties: [
    { partyId: 'A', name: 'Alice' },
    { partyId: 'B', name: 'Bob' }
  ],
  galleries: ['first', 'second'].map((id, i) => ({
    id,
    partyIds: ['A'],
    post: id,
    additionalPosts: [id],
    site: 'x',
    missing: 1,
    files: i ? null : 10,
    bytes: null
  })),
  repairs: {
    downloads: 2,
    posts: 2,
    additionalPosts: 2,
    files: 10,
    unknownFiles: 1,
    unknownSizes: 2,
    knownBytes: 0
  },
  conflicts: []
}

it.live('leaves whole galleries out until selected, including after the group is cleared', () =>
  scenario({}, async () => {
    calls.preview.mockResolvedValueOnce(plans)
    await click('preview')
    await vi.waitFor(() => expect(all('gallery')).toHaveLength(2))
    expect(get('gallery').checked).toBe(false)
    expect(get('start').textContent).toBe('Start 1 download')
    expect(get('review').textContent).toContain('Up to 10 files may download again')
    await click('gallery')
    await vi.waitFor(() =>
      expect(get('counts').textContent).toBe('2 posts · 2 downloads · 11 expected files')
    )
    expect(get('gallery-all').indeterminate).toBe(true)
    await click('gallery-all')
    await vi.waitFor(() => expect(get('counts').textContent).toBe('3 posts · 3 downloads'))
    await click('gallery-all')
    await vi.waitFor(() => expect(get('start').textContent).toBe('Start 1 download'))
    await click('start')
    await vi.waitFor(() =>
      expect(calls.start).toHaveBeenCalledExactlyOnceWith({ token: 'reviewed' })
    )
  })
)

it.live('counts each post once across ordinary work and overlapping gallery repairs', () =>
  scenario({}, async () => {
    calls.preview.mockResolvedValueOnce({
      ...plans,
      galleries: plans.galleries.map((gallery, index) => ({
        ...gallery,
        additionalPosts: index ? ['shared'] : ['shared', 'other']
      })),
      repairs: { ...plans.repairs, posts: 3, additionalPosts: 2 }
    })
    await click('preview')
    await click('gallery')
    await vi.waitFor(() => expect(get('counts').textContent).toContain('3 posts · 2 downloads'))
    await click('gallery', 1)
    await vi.waitFor(() => expect(get('counts').textContent).toBe('3 posts · 3 downloads'))
    await click('gallery-all')
    await vi.waitFor(() => expect(get('counts').textContent).toContain('1 post · 1 download'))
    await click('gallery-all')
    await vi.waitFor(() => expect(get('counts').textContent).toBe('3 posts · 3 downloads'))
  })
)

it.live('requires affirmative approval when the preview contains only gallery retries', () =>
  scenario({}, async () => {
    calls.preview.mockResolvedValueOnce({
      ...plans,
      eligible: 0,
      posts: 0,
      files: { known: 0, unknown: 0 }
    })
    await click('preview')
    await vi.waitFor(() => expect(get('start')?.disabled).toBe(true))
    expect(get('nothing')).toBeUndefined()
    await click('gallery-all')
    await click('start')
    await vi.waitFor(() =>
      expect(calls.start).toHaveBeenCalledExactlyOnceWith({ token: 'reviewed', galleries: 'all' })
    )
  })
)

it.live('requires a destination for each selected conflict and submits only approved repairs', () =>
  scenario({}, async () => {
    calls.preview.mockResolvedValueOnce({
      ...plans,
      galleries: [{ ...plans.galleries[0], conflictId: 'two' }],
      repairs: { ...plans.repairs, downloads: 1 },
      destinations: ['/A', '/one', '/two'].map((path) => ({ path, free: null, downloads: 0 })),
      conflicts: ['one', 'two'].map((id, i) => ({
        id,
        downloads: i ? 0 : 1,
        galleries: i,
        folders: [
          { path: '/A', partyIds: ['A'] },
          { path: `/${id}`, partyIds: ['B'] }
        ]
      }))
    })
    await click('preview')
    await vi.waitFor(() => expect(all('folder')).toHaveLength(2))
    expect(get('start').disabled).toBe(true)
    await click('folder', 1)
    await vi.waitFor(() => expect(get('start').disabled).toBe(false))
    await click('gallery')
    await vi.waitFor(() => expect(all('folder')).toHaveLength(4))
    expect(get('start').disabled).toBe(true)
    await click('folder', 2)
    await vi.waitFor(() => expect(get('destinations').textContent).toContain('/A'))
    expect(get('destinations').textContent).toContain('/one')
    expect(get('destinations').textContent).not.toContain('/two')
    await click('start')
    await vi.waitFor(() =>
      expect(calls.start).toHaveBeenCalledExactlyOnceWith({
        token: 'reviewed',
        galleries: ['first'],
        folders: [
          { conflictId: 'one', path: '/one' },
          { conflictId: 'two', path: '/A' }
        ]
      })
    )
  })
)

const verified = {
  ...running,
  phase: 'complete',
  total: 1,
  completed: 1,
  pending: 0,
  failed: 0,
  files: { expected: 3, present: 2, incomplete: 1, missing: 1 }
}

it.live(
  'keeps transfer success, local coverage, disconnected storage and unknown evidence distinct',
  () =>
    scenario({}, async () => {
      await vi.waitFor(() => expect(all('verification')).toHaveLength(5))
      expect([...all('verification')].map((row) => row.textContent)).toEqual([
        '2 of 3 files present',
        '3 of 3 files present',
        'partyDownloads.drive',
        'partyDownloads.unknownFiles · 1',
        'partyDownloads.checking'
      ])
      expect(calls.start).not.toHaveBeenCalled()
      expect(calls.control).not.toHaveBeenCalled()
    }, [
      verified,
      { ...verified, id: 'full', files: { expected: 3, present: 3 } },
      { ...verified, id: 'offline', files: { expected: null, unavailable: 1 } },
      { ...verified, id: 'unknown', files: { expected: null, unknown: 1 } },
      { ...verified, id: 'waiting', files: { expected: null, waiting: 1 } }
    ])
)

it.live('loads file evidence only on demand and keeps the party on each page', () => {
  const party = { ...verified, partyId: 'A', name: 'Alice', folders: [] }
  const batch = { ...verified, shared: true, partiesKnown: true, parties: [party] }
  const item = {
    taskId: 'original',
    state: 'completed',
    site: 'x',
    post: 'River',
    path: '/shared',
    partyId: 'B',
    partyIds: ['A', 'B'],
    files: { state: 'incomplete', expected: 3, present: 2 }
  }
  return scenario({ partyId: 'A', name: 'Alice' }, async () => {
    await vi.waitFor(() => expect(get('file-details')).toBeTruthy())
    expect(calls.list).toHaveBeenCalledExactlyOnceWith({ partyId: 'A' })
    calls.list.mockResolvedValueOnce([
      {
        ...batch,
        nextItemsOffset: 1,
        items: [item, { ...item, taskId: 'other', partyIds: ['B'], path: '/private' }]
      }
    ])
    const details = get('file-details').closest('details')
    details.open = true
    details.dispatchEvent(new Event('toggle'))
    await vi.waitFor(() => expect(details.textContent).toContain('River — 2 of 3 files present'))
    expect(details.textContent).toContain('/shared')
    expect(details.textContent).not.toContain('/private')
    expect(calls.list).toHaveBeenLastCalledWith({
      id: 'batch',
      partyId: 'A',
      itemState: 'completed',
      itemsOffset: 0
    })
    calls.list.mockResolvedValueOnce([
      {
        ...batch,
        nextItemsOffset: null,
        items: [{ ...item, post: 'Hill', files: { state: 'unavailable', expected: null } }]
      }
    ])
    details.querySelector('button:last-child').click()
    await vi.waitFor(() => expect(details.textContent).toContain('Hill — partyDownloads.drive'))
    expect(calls.list).toHaveBeenLastCalledWith({
      id: 'batch',
      partyId: 'A',
      itemState: 'completed',
      itemsOffset: 1
    })
    expect(calls.start).not.toHaveBeenCalled()
  }, [batch])
})

it.live(
  'keeps the current file page and keyboard focus when the drive returns',
  () => {
    const offline = { ...verified, files: { unavailable: 1, expected: null, waiting: 0 } }
    return scenario({}, async () => {
      await vi.waitFor(() => expect(get('file-details')).toBeTruthy())
      let connected = false
      calls.list.mockImplementation(async ({ itemState, itemsOffset }) => {
        const batch = connected ? verified : offline
        const files = connected
          ? { state: 'incomplete', present: 2, expected: 3 }
          : { state: 'unavailable' }
        return itemState
          ? [
              {
                ...batch,
                nextItemsOffset: itemsOffset === 0 ? 1 : null,
                items: [
                  {
                    taskId: 't',
                    site: 'x',
                    post: itemsOffset ? 'Lake' : 'Hill',
                    state: 'completed',
                    files
                  }
                ]
              }
            ]
          : [batch]
      })
      const details = get('file-details').closest('details')
      details.open = true
      details.dispatchEvent(new Event('toggle'))
      await vi.waitFor(() => expect(details.textContent).toContain('partyDownloads.drive'))
      details.querySelector('button:last-child').click()
      await vi.waitFor(() => expect(details.textContent).toContain('Lake — partyDownloads.drive'))
      const previous = details.querySelector('button')
      previous.focus()
      connected = true
      await vi.waitFor(() => expect(details.textContent).toContain('Lake — 2 of 3 files present'), {
        timeout: 8500
      })
      expect(details.open).toBe(true)
      expect(document.activeElement).toBe(previous)
      expect(calls.start).not.toHaveBeenCalled()
    }, [offline])
  },
  12_000
)

it.live('uses the party breakdown even when the global summary includes other failures', () =>
  scenario({ partyId: 'A', name: 'Alice', onShared: vi.fn() }, async () => {
    await vi.waitFor(() => expect(get('verification')?.textContent).toBe('2 of 3 files present'))
    expect(get('batch').textContent).toContain('/chosen')
    expect(get('batch').textContent).not.toContain('/private')
    expect(get('batch').textContent).not.toContain('Bob')
    expect(get('batch').querySelector('progress').max).toBe(1)
    expect(get('retry')).toBeUndefined()
    expect(get('shared')).toBeTruthy()
  }, [
    {
      ...running,
      shared: true,
      partiesKnown: true,
      parties: [
        { ...verified, partyId: 'A', name: 'Alice', folders: [{ path: '/chosen', downloads: 1 }] },
        { ...running, partyId: 'B', name: 'Bob', folders: [{ path: '/private', downloads: 2 }] }
      ]
    }
  ])
)

it.live('previews just the held downloads and retains that restriction after expiry', () =>
  scenario({}, async () => {
    await vi.waitFor(() => expect(get('exceptions')?.textContent).toContain('partyHealth.warning'))
    expect(get('batch').textContent).toContain('partyDownloads.alreadyPresent · 1')
    expect(calls.start).not.toHaveBeenCalled()
    await click('review-changes')
    await vi.waitFor(() =>
      expect(get('review')?.textContent).toContain('partyDownloads.reviewOnly')
    )
    calls.start.mockRejectedValueOnce({ code: 'stalePreview' })
    await click('start')
    await click('renew')
    await vi.waitFor(() => expect(calls.preview).toHaveBeenCalledTimes(2))
    for (const [request] of calls.preview.mock.calls) {
      expect(request).toEqual({ ...running.scope, review: { batchId: 'batch' } })
    }
  }, [
    {
      ...verified,
      total: 3,
      present: 1,
      review: 1,
      items: [{ taskId: 'held', state: 'review', site: 'x', post: 'gallery', reason: 'wider' }]
    }
  ])
)

it.live('reviews intersecting library filters and invalidates a preview on edits', () =>
  scenario({}, async () => {
    expect(calls.list).toHaveBeenCalledWith({})
    expect(all('listings')).toHaveLength(2)
    await click('partyIds')
    await click('partyIds', 1)
    await click('accountIds')
    await click('accountIds', 1)
    await click('listings', 1)
    select('policy', 'partial')
    select('media', 'image')
    await click('preview')
    await vi.waitFor(() => expect(get('review')?.textContent).toContain('/archive'))
    await vi.waitFor(() => expect(document.activeElement).toBe(get('review')))
    expect(get('review').textContent).toContain('partyDownloads.unchecked')
    expect(get('review').textContent).toContain('partyDownloads.media_image')
    expect(calls.preview).toHaveBeenCalledWith({
      partyIds: ['A', 'B'],
      accountIds: ['A1', 'B1'],
      listings: ['posts'],
      policy: 'partial',
      media: 'image'
    })
    expect(calls.start).not.toHaveBeenCalled()
    select('media', 'video')
    await vi.waitFor(() => expect(get('start')).toBeUndefined())
    calls.preview.mockResolvedValueOnce({ ...preview, eligible: 0 })
    await click('preview')
    await vi.waitFor(() => expect(get('review')).toBeTruthy())
    expect(get('start')).toBeUndefined()
  })
)

it.live('locks the Party, consumes the reviewed token and controls the correct batch', () =>
  scenario({ partyId: 'A', name: 'Alice' }, async () => {
    expect(get('partyIds')).toBeUndefined()
    expect(calls.list).toHaveBeenCalledWith({ partyId: 'A' })
    expect(calls.health).toHaveBeenCalledWith({ partyId: 'A', offset: 0, limit: 1 })
    await click('preview')
    await vi.waitFor(() => expect(get('review')?.textContent).toContain('Alice'))
    expect(get('review').textContent).not.toContain('partyHealth.global')
    await click('start')
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent).toBe('partyDownloads.activity')
    )
    await click('pause')
    expect(calls.preview).toHaveBeenCalledWith({
      partyIds: ['A'],
      accountIds: [],
      listings: [],
      policy: 'new',
      media: 'all'
    })
    expect(calls.start).toHaveBeenCalledWith({ token: 'reviewed' })
    await vi.waitFor(() =>
      expect(get('batch')?.textContent).toContain('partyDownloads.reason_space')
    )
    expect(get('start')).toBeUndefined()
    expect(get('batch').querySelector('progress').value).toBe(1)
    expect(get('batch').textContent).not.toContain('partyDownloads.sharedBatch')
    expect(get('resume').hasAttribute('aria-describedby')).toBe(false)
    await click('resume')
    await vi.waitFor(() => expect(get('batch').dataset.phase).toBe('running'))
    await click('retry')
    await vi.waitFor(() => expect(calls.control).toHaveBeenCalledTimes(3))
    await click('cancel')
    await vi.waitFor(() => expect(get('batch').dataset.phase).toBe('cancelled'))
    expect(get('retry')).toBeUndefined()
    await vi.waitFor(() => expect(calls.control).toHaveBeenCalledTimes(4))
    expect(calls.control.mock.calls).toEqual(
      ['pause', 'resume', 'retry', 'cancel'].map((action) => [
        { id: 'batch', action, partyId: 'A' }
      ])
    )
  })
)

it.live('opens only the requested shared batch and drops the filter on close', () =>
  scenario({ initialBatch: 'joint' }, async () => {
    expect(calls.list).toHaveBeenCalledWith({ id: 'joint' })
    expect(all('batch')).toHaveLength(1)
    expect(get('batch').dataset.id).toBe('joint')
    expect(get('preview')).toBeUndefined()
    await click('pause')
    expect(calls.control).toHaveBeenCalledExactlyOnceWith({ id: 'joint', action: 'pause' })
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
    await vi.waitFor(() => expect(get('batch')).toBeUndefined())
    await click('open')
    await vi.waitFor(() => expect(all('batch')).toHaveLength(2))
    expect(get('preview')).toBeTruthy()
  }, [running, { ...running, id: 'joint', scope: { ...running.scope, partyIds: ['A', 'B'] } }])
)

it.live('keeps shared controls out of a party dialog and links the exact batch', () => {
  const onShared = vi.fn()
  return scenario({ partyId: 'A', name: 'Alice', onShared }, async () => {
    await vi.waitFor(() => expect(all('shared')).toHaveLength(2))
    for (const action of ['pause', 'retry', 'cancel', 'resume']) {
      expect(get(action)).toBeUndefined()
    }
    expect(get('batch').textContent).not.toContain('private-id')
    await click('shared', 1)
    expect(onShared).toHaveBeenCalledExactlyOnceWith('joint')
    expect(calls.control).not.toHaveBeenCalled()
  }, [
    running,
    {
      ...running,
      id: 'joint',
      scope: {
        ...running.scope,
        partyIds: ['A', 'private-id-party'],
        accountIds: ['A1', 'private-id-account']
      }
    }
  ])
})

it.live('requires a fresh review after a stale start', () =>
  scenario({}, async () => {
    calls.start.mockRejectedValueOnce({ code: 'stalePreview' })
    await click('preview')
    await click('start')
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        'parties.error_stalePreview'
      )
    )
    expect(get('start')).toBeUndefined()
    expect(get('preview').disabled).toBe(false)
    // The reviewed numbers stay readable next to the offer to check them again.
    expect(get('review').textContent).toContain('/archive')
    await click('renew')
    await vi.waitFor(() => expect(get('start')).toBeTruthy())
    expect(calls.preview).toHaveBeenCalledTimes(2)
  })
)

it.live('keeps the reviewed preview while another batch is paused or retried', () =>
  scenario({}, async () => {
    await click('preview')
    await vi.waitFor(() => expect(document.activeElement).toBe(get('review')))
    const review = get('review')
    await click('pause')
    await vi.waitFor(() => expect(get('batch').dataset.phase).toBe('paused'))
    await click('retry')
    await vi.waitFor(() => expect(calls.control).toHaveBeenCalledTimes(2))
    expect(get('review') === review).toBe(true)
    await click('start')
    await vi.waitFor(() => expect(get('review')).toBeUndefined())
    expect(calls.start).toHaveBeenCalledExactlyOnceWith({ token: 'reviewed' })
  }, [running])
)

it.live('says how many downloads were saved and failed, not that all are done', () =>
  scenario({}, async () => {
    await vi.waitFor(() => expect(all('batch')).toHaveLength(2))
    const [failed, mixed] = [...all('batch')].map((row) => ({
      line: row.querySelector('[role="status"]').textContent,
      bar: row.querySelector('progress')
    }))
    expect(failed.line).toBe(
      'partyDownloads.complete · partyDownloads.completed 0/5 · partyDownloads.failed 5'
    )
    expect(failed.bar.getAttribute('aria-valuetext')).toBe(
      'partyDownloads.completed 0/5 · partyDownloads.failed 5'
    )
    expect(failed.bar.style.getPropertyValue('--party-saved')).toBe('0%')
    expect(failed.bar.style.getPropertyValue('--party-failed')).toBe('100%')
    // The bar is full to 4 of 5. A quarter of that is saved, half of it failed and the rest was skipped.
    expect(mixed.line).toContain('partyDownloads.completed 1/5 · partyDownloads.failed 2')
    expect(mixed.bar.style.getPropertyValue('--party-saved')).toBe('25%')
    expect(mixed.bar.style.getPropertyValue('--party-failed')).toBe('75%')
  }, [
    { ...running, phase: 'complete', total: 5, pending: 0, failed: 5 },
    { ...running, id: 'mixed', total: 5, completed: 1, failed: 2, skipped: 1 }
  ])
)

it.live('gives no size when none is known', () =>
  scenario({}, async () => {
    calls.preview.mockResolvedValueOnce({ ...preview, knownBytes: 0, unknownSizes: 3 })
    await click('preview')
    await vi.waitFor(() =>
      expect(get('review')?.textContent).toContain('partyDownloads.sizeUnknown')
    )
    expect(get('review').textContent).not.toContain('0 byte')
    calls.preview.mockResolvedValueOnce({ ...preview, eligible: 0, knownBytes: 0, unknownSizes: 0 })
    await click('preview')
    await vi.waitFor(() => expect(get('review')?.textContent).toContain('0 byte'))
  })
)

const former = { ...sources[0], accountId: 'A0', standing: 'historical' }

it.live('offers no former account, and tells it from the present one in a batch', () =>
  scenario(
    {},
    async () => {
      expect([...all('accountIds')].map((node) => node.closest('label').textContent)).toEqual([
        'A · X · A',
        'B · X · B',
        'C · X · C'
      ])
      await vi.waitFor(() => expect(all('batch')).toHaveLength(1))
      expect(get('batch').textContent).toContain('X · A · partyAccounts.former')
    },
    [{ ...running, scope: { ...running.scope, accountIds: ['A0'] } }],
    [former, ...sources]
  )
)

it.live('has nothing to download for a party with only former accounts', () =>
  scenario(
    { partyId: 'A', name: 'Alice' },
    async () => {
      expect(document.body.textContent).toContain('partyDownloads.empty')
      expect(get('preview')).toBeUndefined()
    },
    [],
    [former]
  )
)

it.live('shows a group without a choice as fully included', () =>
  scenario({}, async () => {
    await vi.waitFor(() => expect(all('accountIds')).toHaveLength(3))
    expect(get('accountIds-all').checked).toBe(true)
    await click('accountIds', 1)
    await vi.waitFor(() => expect(get('accountIds-all').checked).toBe(false))
    expect(all('accountIds')[1].checked).toBe(true)
    await click('accountIds-all')
    await vi.waitFor(() => expect(get('accountIds-all').checked).toBe(true))
    expect(all('accountIds')[1].checked).toBe(false)
    await click('preview')
    await vi.waitFor(() =>
      expect(calls.preview).toHaveBeenCalledWith(expect.objectContaining({ accountIds: [] }))
    )
  })
)

it.live('names the only account of a party without a choice', () =>
  scenario({ partyId: 'A', name: 'Alice' }, async () => {
    expect(all('accountIds')).toHaveLength(0)
    expect(get('accountIds-only').textContent).toBe('A · X · A')
  })
)

it.live('keeps batch controls and progress working while a preview is read', () =>
  scenario({}, async () => {
    await vi.waitFor(() => expect(get('pause')).toBeTruthy())
    calls.preview.mockReturnValueOnce(new Promise(() => undefined))
    await click('preview')
    await vi.waitFor(() => expect(get('preview').disabled).toBe(true))
    expect(get('pause').disabled).toBe(false)
    expect(get('cancel').disabled).toBe(false)
    const reads = calls.list.mock.calls.length
    await vi.waitFor(() => expect(calls.list.mock.calls.length).toBeGreaterThan(reads), {
      timeout: 4000
    })
    await click('pause')
    await vi.waitFor(() => expect(get('batch').dataset.phase).toBe('paused'))
    expect(get('preview').disabled).toBe(true)
  }, [running])
)

it.live('says why a preview has nothing to download', () =>
  scenario({}, async () => {
    calls.preview.mockResolvedValueOnce({ ...preview, eligible: 0 })
    await click('preview')
    await vi.waitFor(() => expect(get('nothing')?.textContent).toContain('nothing_excluded'))
    expect(get('nothing').textContent).toContain('nothing_duplicates')
    expect(get('nothing').textContent).not.toContain('nothing_unavailable')
    calls.preview.mockResolvedValueOnce({ ...preview, eligible: 0, excluded: 0, duplicates: 0 })
    await click('preview')
    await vi.waitFor(() => expect(get('nothing')?.textContent).toContain('nothing_scope'))
  })
)

it.live('points posts with an unknown file state to Check files for the chosen party', () =>
  scenario({}, async () => {
    calls.preview.mockResolvedValueOnce({
      ...preview,
      eligible: 0,
      excluded: 0,
      duplicates: 0,
      unknownFiles: 9
    })
    await click('partyIds', 1)
    await click('preview')
    await vi.waitFor(() => expect(get('review')?.textContent).toContain('unknownFiles9'))
    expect(get('unknown').textContent).toContain('partyDownloads.unknownFilesHelp')
    expect(get('nothing').textContent).not.toContain('nothing_unavailable')
    expect(get('nothing').textContent).not.toContain('nothing_scope')
    calls.health.mockClear()
    const counts = {
      present: 0,
      missing: 0,
      partial: 0,
      never: 0,
      unavailable: 0,
      unknown: 9,
      changed: 0
    }
    const media = { listed: 0, saved: 0, missing: 0, uncounted: 9, sourceChanged: 0 }
    calls.health.mockResolvedValue({
      sources: sources.slice(1, 2).map((source) => ({ ...source, counts, media })),
      counts,
      media,
      scan: { phase: 'idle', checked: 0, total: 9, updatedAt: 0, scope: {} },
      rows: [],
      total: 0
    })
    get('unknown').querySelector('[data-testid="health-open"]').click()
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenCalledWith({ partyId: 'B', offset: 0, limit: 25 })
    )
  })
)

it.live.each([
  ['the account', [1], { partyId: 'B', accountId: 'B1' }],
  ['the party of its accounts', [1, 3], { partyId: 'B' }],
  ['all parties for accounts of several', [0, 1], {}]
])('opens Check files for %s', ([, picks, scope]) =>
  scenario(
    {},
    async () => {
      calls.preview.mockResolvedValueOnce({ ...preview, unknownFiles: 9 })
      await vi.waitFor(() => expect(all('accountIds')).toHaveLength(4))
      for (const pick of picks) {
        await click('accountIds', pick)
      }
      await click('preview')
      await vi.waitFor(() => expect(get('unknown')).toBeTruthy())
      calls.health.mockClear()
      get('unknown').querySelector('[data-testid="health-open"]').click()
      await vi.waitFor(() =>
        expect(calls.health).toHaveBeenCalledWith({ ...scope, offset: 0, limit: 25 })
      )
    },
    [],
    [...sources, { ...sources[1], accountId: 'B2', account: 'B-two' }]
  )
)

it.live('writes dates and sizes in the language of the app', () =>
  scenario({}, async () => {
    locale.language = 'de'
    await click('preview')
    await vi.waitFor(() => expect(get('review')?.textContent).toContain('1,25 MB'))
    expect(get('review').textContent).toContain('partyDownloads.free 3 MB')
    expect(get('batch').getAttribute('aria-label')).toContain(
      new Date(running.createdAt).toLocaleString('de')
    )
  }, [running]).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        locale.language = 'en'
      })
    )
  )
)

it.live('reads progress again after a failed read', () =>
  scenario({}, async () => {
    await vi.waitFor(() => expect(get('batch')).toBeTruthy())
    calls.list.mockRejectedValueOnce({ code: 'unavailable' })
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy(), {
      timeout: 4000
    })
    expect(get('batch')).toBeTruthy()
    const reads = calls.list.mock.calls.length
    await vi.waitFor(() => expect(calls.list.mock.calls.length).toBe(reads + 1), {
      timeout: 6000
    })
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeNull())
  }, [running])
)

it.live('opens with the choices of a post and returns focus to it', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      const trigger = document.createElement('button')
      document.body.append(host, trigger)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          trigger.remove()
          vi.resetAllMocks()
        })
      )
      calls.health.mockResolvedValue({ sources: sources.slice(0, 1) })
      calls.preview.mockResolvedValue(preview)
      calls.list.mockResolvedValue([])
      const show = (plan) =>
        root.render(
          createElement(PartyDownloads, { partyId: 'A', plan, onPlanClose: () => show(undefined) })
        )
      show({ accountId: 'A1', policy: 'new', trigger })
      yield* fromPromise(async () => {
        await click('preview')
        await vi.waitFor(() =>
          expect(calls.preview).toHaveBeenCalledExactlyOnceWith({
            partyIds: ['A'],
            accountIds: ['A1'],
            listings: [],
            policy: 'new',
            media: 'all'
          })
        )
        document.querySelector('[data-slot="dialog-close"]').click()
        await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull())
        await vi.waitFor(() => expect(document.activeElement).toBe(trigger))
      })
    })
  )
)
