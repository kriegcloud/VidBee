// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyHealth } from '../../src/renderer/src/pages/parties/PartyHealth.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const calls = vi.hoisted(() => ({
  health: vi.fn(),
  scan: vi.fn(),
  preview: vi.fn(),
  apply: vi.fn(),
  originals: vi.fn()
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({
    'Parties.Health': calls.health,
    'Parties.ScanHealth': calls.scan,
    'Parties.PreviewRecovery': calls.preview,
    'Parties.ApplyRecovery': calls.apply,
    'Parties.Originals': calls.originals
  })
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key, i18n: { language: 'en' } })
}))
// Posters need the desktop bridge, which this screen does not.
vi.mock('../../src/renderer/src/hooks/use-local-poster.js', () => ({ useLocalPoster: vi.fn() }))
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({ DetailRow: () => null }))

const scope = { partyId: 'P', accountId: 'A', listing: 'posts' }
const profile = {
  ...scope,
  site: 'instagram',
  party: 'Taylor',
  account: 'taylor',
  standing: 'live'
}
const counts = {
  present: 20,
  missing: 1,
  partial: 5,
  never: 0,
  unavailable: 1,
  unknown: 3,
  changed: 0
}
const media = { listed: 40, saved: 31, missing: 9, uncounted: 3, sourceChanged: 2 }
const row = {
  ...profile,
  mappedId: 'M',
  post: 'Gallery',
  state: 'partial',
  expected: 3,
  saved: 2,
  missing: 1,
  members: [{ itemId: 'I', name: 'third.jpg' }]
}
const get = (id) => document.querySelector(`[data-testid="health-${id}"]`)
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent === text)
const click = async (id) => {
  await vi.waitFor(() => expect(get(id)?.disabled).toBe(false))
  get(id).click()
}

const scenario = (props, test) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          vi.clearAllMocks()
        })
      )
      let scan = { phase: 'idle', checked: 0, total: 3, updatedAt: 0, scope: {} }
      calls.health.mockImplementation(async (input) => ({
        scan,
        counts,
        media,
        sources: [{ ...profile, counts, media }],
        rows: [row],
        total: input.state ? 5 : 30
      }))
      calls.scan.mockImplementation(async ({ action, ...selection }) => {
        scan = { ...scan, scope: selection, phase: action === 'pause' ? 'paused' : 'running' }
        return scan
      })
      calls.preview.mockResolvedValue({
        token: 'reviewed',
        eligible: 2,
        queued: 3,
        unavailable: 4,
        failed: 1
      })
      calls.apply.mockResolvedValue({ admitted: 1, skipped: 1, failed: 0 })
      calls.originals.mockResolvedValue({
        state: 'unscanned',
        files: 0,
        bytes: 0,
        linked: 0,
        unknown: 0,
        metadataGaps: 0,
        multiSource: 0,
        duplicateGroups: 0,
        derivativePairs: 0,
        review: 0,
        rows: []
      })
      root.render(createElement(PartyHealth, { revision: 1, ...props }))
      yield* fromPromise(async () => {
        await click('open')
        await vi.waitFor(() => expect(get('post')).toBeTruthy())
        await test()
      })
    })
  )

it.live('narrows global health to a source, post and missing file before explicit recovery', () =>
  scenario({}, async () => {
    expect(calls.health).toHaveBeenCalledWith({ limit: 25, offset: 0 })
    expect(get('filter-partial').textContent).toContain('5')
    // Once for the whole selection and once for its only account.
    const files = [...document.querySelectorAll('[data-testid="health-files"]')]
    expect(files).toHaveLength(2)
    for (const { textContent } of files) {
      expect(textContent).toContain('partyHealth.fileCounts')
      expect(textContent).toContain('partyHealth.uncounted')
      expect(textContent).toContain('partyHealth.sourceChanged')
    }
    get('sources').click()
    await click('source')
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({ ...scope, limit: 25, offset: 0 })
    )
    await click('post')
    await vi.waitFor(() => expect(get('post')).toBeNull())
    await vi.waitFor(() => expect(get('member')).toBeTruthy())
    get('member').closest('details').querySelector('summary').click()
    await click('member')
    await vi.waitFor(() => expect(document.querySelector('h3').textContent).toContain('third.jpg'))
    await click('preview')
    await vi.waitFor(() => expect(get('apply')).toBeTruthy())
    expect(calls.preview).toHaveBeenCalledWith({ ...scope, mappedId: 'M', itemId: 'I' })
    expect([...document.querySelectorAll('dd')].map((el) => el.textContent)).toEqual([
      '2',
      '1',
      '3',
      '4'
    ])
    expect(document.body.textContent).toContain('partyHealth.warning')
    expect(calls.apply).not.toHaveBeenCalled()
    button('parties.cancel').click()
    await vi.waitFor(() => expect(get('apply')).toBeNull())
    expect(calls.apply).not.toHaveBeenCalled()
    await click('preview')
    const applying = Promise.withResolvers()
    calls.apply.mockReturnValueOnce(applying.promise)
    await click('apply')
    await vi.waitFor(() => expect(get('apply').textContent).toContain('partyHealth.queueing'))
    expect(get('apply').disabled).toBe(true)
    expect(button('parties.cancel').matches(':disabled, [aria-disabled="true"]')).toBe(true)
    applying.resolve({ admitted: 1, skipped: 1, failed: 0 })
    await vi.waitFor(() => expect(get('result')).toBeTruthy())
    expect(calls.apply).toHaveBeenCalledExactlyOnceWith({ token: 'reviewed' })
  })
)

it.live('shows the saved count without implying a complete total when coverage is unknown', () =>
  scenario({}, async () => {
    const current = get('post').closest('.party-health-row')
    expect(current.textContent).toContain('partyHealth.saved')
    expect(current.textContent).toContain('partyHealth.missingCount')
    calls.health.mockResolvedValueOnce({
      scan: { phase: 'idle', checked: 0, total: 0, updatedAt: 0, scope: {} },
      counts,
      media,
      sources: [{ ...profile, counts, media }],
      rows: [{ ...row, state: 'unknown', expected: null, missing: 0, members: [] }],
      total: 1
    })
    await click('filter-unknown')
    await vi.waitFor(() =>
      expect(get('post').closest('.party-health-row').textContent).toContain('parties.savedFiles')
    )
    expect(get('post').closest('.party-health-row').textContent).not.toContain(
      'partyHealth.missingCount'
    )
  })
)

it.live('never shows more saved files than the total beside them', () =>
  scenario({}, async () => {
    calls.health.mockResolvedValueOnce({
      scan: { phase: 'idle', checked: 0, total: 0, updatedAt: 0, scope: {} },
      counts,
      media,
      sources: [{ ...profile, counts, media }],
      rows: [{ ...row, state: 'present', expected: 0, saved: 1, missing: 0, members: [] }],
      total: 1
    })
    await click('filter-present')
    await vi.waitFor(() =>
      expect(get('post').closest('.party-health-row').textContent).toContain('parties.savedFiles')
    )
    expect(get('post').closest('.party-health-row').textContent).not.toContain('partyHealth.saved')
  })
)

it.live('keeps pagination, state filtering and scan controls scoped to the Party', () =>
  scenario({ partyId: 'P', name: 'Taylor' }, async () => {
    expect(get('party')).toBeNull()
    button('partyHealth.next').click()
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({ partyId: 'P', offset: 25, limit: 25 })
    )
    await click('filter-partial')
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({
        partyId: 'P',
        offset: 0,
        limit: 25,
        state: 'partial'
      })
    )
    await click('start')
    await click('pause')
    await click('resume')
    await vi.waitFor(() => expect(get('pause')).toBeTruthy())
    expect(calls.scan.mock.calls).toEqual(
      ['start', 'pause', 'resume'].map((action) => [{ partyId: 'P', action }])
    )
  })
)

it.live(
  'shows progress and a completed preview with a next step when nothing can be recovered',
  () =>
    scenario({ partyId: 'P', name: 'Taylor' }, async () => {
      const pending = Promise.withResolvers()
      calls.preview.mockReturnValueOnce(pending.promise)
      await click('preview')
      await vi.waitFor(() => expect(get('preview').textContent).toContain('partyHealth.previewing'))
      expect(get('preview').disabled).toBe(true)
      pending.resolve({ token: 'none', eligible: 0, queued: 0, unavailable: 0, failed: 0 })
      await vi.waitFor(() =>
        expect(document.body.textContent).toContain('partyHealth.previewComplete')
      )
      expect(document.body.textContent).toContain('partyHealth.nothingQueued')
      expect(document.body.textContent).toContain('partyHealth.noRecovery')
      expect(document.body.textContent).not.toContain('partyHealth.warning')
      expect(document.querySelector('.party-recovery-stats')).toBeNull()
      expect(get('apply')).toBeNull()
      expect(button('parties.cancel')).toBeUndefined()
      button('parties.close').click()
      await vi.waitFor(() =>
        expect(document.body.textContent).not.toContain('partyHealth.previewComplete')
      )
      expect(calls.preview).toHaveBeenCalledWith({ partyId: 'P' })
      expect(calls.apply).not.toHaveBeenCalled()
    })
)

it.live('discards stale approvals and returns from an account to global health', () =>
  scenario({}, async () => {
    get('sources').click()
    await click('party')
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({ partyId: 'P', limit: 25, offset: 0 })
    )
    await vi.waitFor(() => expect(get('sources')).toBeTruthy())
    get('sources').click()
    await click('account')
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({
        partyId: 'P',
        accountId: 'A',
        limit: 25,
        offset: 0
      })
    )
    calls.apply.mockRejectedValueOnce({ code: 'stalePreview' })
    await click('preview')
    await click('apply')
    expect(calls.preview).toHaveBeenCalledWith({ partyId: 'P', accountId: 'A' })
    await vi.waitFor(() => {
      expect(get('apply')).toBeNull()
      expect(document.querySelector('[role="alert"]').textContent).toContain(
        'parties.error_stalePreview'
      )
    })
    expect(get('result')).toBeNull()
    await click('reset')
    await vi.waitFor(() => expect(calls.health).toHaveBeenLastCalledWith({ limit: 25, offset: 0 }))
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })
)

it.live('keeps the last report, its range and the focus while another page loads', () =>
  scenario({ partyId: 'P', name: 'Taylor' }, async () => {
    const pending = Promise.withResolvers()
    const answer = calls.health.getMockImplementation()
    const list = () => get('post')?.closest('ul')
    const next = button('partyHealth.next')
    calls.health.mockImplementationOnce(async (input) => {
      await pending.promise
      return answer(input)
    })
    next.focus()
    next.click()
    await vi.waitFor(() => expect(list()?.getAttribute('aria-busy')).toBe('true'))
    expect(list().inert).toBe(true)
    expect(document.activeElement).toBe(next)
    // Old rows never take the new offset, and a second click cannot skip a page.
    expect(next.getAttribute('aria-disabled')).toBe('true')
    const reads = calls.health.mock.calls.length
    next.click()
    pending.resolve()
    await vi.waitFor(() => expect(list().inert).toBe(false))
    expect(calls.health.mock.calls.length).toBe(reads)
    expect(calls.health).toHaveBeenLastCalledWith({ partyId: 'P', offset: 25, limit: 25 })
    expect(document.activeElement).toBe(next)
  })
)

it.live('reads a running scan again after a failed read', () =>
  scenario({}, async () => {
    await click('start')
    await vi.waitFor(() => expect(get('pause')).toBeTruthy())
    calls.health.mockRejectedValueOnce({ code: 'unavailable' })
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy(), {
      timeout: 4000
    })
    expect(get('post')).toBeTruthy()
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeNull(), {
      timeout: 6000
    })
  })
)

it.live('shows the original files of a whole party only', () =>
  scenario({}, async () => {
    const originals = () => document.querySelector('[data-testid="originals"]')
    expect(originals()).toBeNull()
    expect(calls.originals).not.toHaveBeenCalled()
    get('sources').click()
    await click('party')
    await vi.waitFor(() => expect(originals()).toBeTruthy())
    expect(calls.originals).toHaveBeenCalledExactlyOnceWith({ partyId: 'P', action: 'status' })
    await vi.waitFor(() => expect(get('sources')).toBeTruthy())
    get('sources').click()
    await click('account')
    await vi.waitFor(() => expect(originals()).toBeNull())
  })
)

it.live('closes before it hands missing files to the download planner', () => {
  const onMissing = vi.fn()
  return scenario({ partyId: 'P', name: 'Taylor', onMissing }, async () => {
    document.querySelector('[data-testid="originals-missing"]').click()
    await vi.waitFor(() => expect(get('post')).toBeNull())
    expect(onMissing).toHaveBeenCalledExactlyOnceWith(get('open'))
    expect(calls.apply).not.toHaveBeenCalled()
  })
})

it.live('explains only the queued and unavailable downloads present in each preview', () =>
  scenario({}, async () => {
    for (const [queued, unavailable] of [
      [1, 0],
      [0, 2],
      [1, 2]
    ]) {
      calls.preview.mockResolvedValueOnce({
        token: 'empty',
        eligible: 0,
        queued,
        unavailable,
        failed: 0
      })
      await click('preview')
      await vi.waitFor(() =>
        expect(document.body.textContent).toContain('partyHealth.nothingQueued')
      )
      const dialog = button('parties.close').closest('[role="dialog"]')
      expect(dialog.textContent.includes('partyHealth.queuedHint')).toBe(queued > 0)
      expect(dialog.textContent.includes('partyHealth.unavailableHint')).toBe(unavailable > 0)
      expect(dialog.textContent).not.toContain('partyHealth.noRecovery')
      expect(get('apply')).toBeNull()
      expect(button('parties.cancel')).toBeUndefined()
      button('parties.close').click()
      await vi.waitFor(() => expect(dialog.isConnected).toBe(false))
    }
    expect(calls.apply).not.toHaveBeenCalled()
  })
)
