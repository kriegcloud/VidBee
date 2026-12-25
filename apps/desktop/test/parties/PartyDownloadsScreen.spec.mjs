// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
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
    t: (key, values) => (values?.size ? `${key} ${values.size}` : key),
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
      ['pause', 'resume', 'retry', 'cancel'].map((action) => [{ id: 'batch', action }])
    )
  })
)

it.live(
  'names global post types and warns before controlling a shared batch from one party',
  () => {
    const batch = {
      id: 'global',
      createdAt: 1000,
      phase: 'running',
      scope: { partyIds: [], accountIds: [], listings: ['posts'], policy: 'new', media: 'all' },
      total: 2,
      active: 0,
      pending: 1,
      completed: 0,
      failed: 1,
      skipped: 0
    }
    return scenario({ partyId: 'A', name: 'Alice' }, async () => {
      await vi.waitFor(() => expect(all('batch')).toHaveLength(2))
      const [global, shared] = all('batch')
      expect(global.textContent).toContain('partyHealth.global')
      expect(global.textContent).toContain('partyDownloads.listings')
      expect(global.textContent).toContain('posts')
      expect(shared.textContent).not.toContain('partyHealth.global')
      expect(shared.textContent).toContain('partyDownloads.partyIds · 2')
      expect(shared.textContent).toContain('partyDownloads.accountIds · 2')
      expect(shared.textContent).not.toContain('private-id')
      for (const row of [global, shared]) {
        for (const action of ['pause', 'retry', 'cancel']) {
          const control = row.querySelector(`[data-testid="downloads-${action}"]`)
          const warning = document.getElementById(control.getAttribute('aria-describedby'))
          expect(row.contains(warning)).toBe(true)
          expect(warning.textContent).toBe('partyDownloads.sharedBatch')
        }
      }
      await click('pause', 1)
      await vi.waitFor(() => expect(shared.dataset.phase).toBe('paused'))
      expect(global.dataset.phase).toBe('running')
      expect(calls.control).toHaveBeenCalledExactlyOnceWith({ id: 'joint', action: 'pause' })
      const resume = shared.querySelector('[data-testid="downloads-resume"]')
      expect(document.getElementById(resume.getAttribute('aria-describedby')).textContent).toBe(
        'partyDownloads.sharedBatch'
      )
    }, [
      batch,
      {
        ...batch,
        id: 'joint',
        scope: {
          ...batch.scope,
          partyIds: ['A', 'private-id-party'],
          accountIds: ['A1', 'private-id-account']
        }
      }
    ])
  }
)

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
    calls.health.mockResolvedValue({
      sources: sources.slice(1, 2).map((source) => ({ ...source, counts })),
      counts,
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
