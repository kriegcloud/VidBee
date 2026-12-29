// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyOriginals } from '../../src/renderer/src/pages/parties/PartyOriginals.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const send = vi.hoisted(() => vi.fn())
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({ 'Parties.Originals': send })
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key),
    i18n: { language: 'en' }
  })
}))
vi.mock('../../src/renderer/src/hooks/use-local-poster.js', () => ({ useLocalPoster: vi.fn() }))
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({ DetailRow: () => null }))

const report = {
  state: 'complete',
  files: 1200,
  bytes: 2_500_000,
  linked: 900,
  unknown: 300,
  metadataGaps: 40,
  multiSource: 5,
  duplicateGroups: 1,
  derivativePairs: 0,
  review: 1,
  rows: [
    { kind: 'duplicate', path: 'a.jpg', other: 'copy/a.jpg', source: '' },
    { kind: 'review', path: 'b.jpg', other: '', source: 'https://example.test/b' }
  ]
}
const match = { kind: 'match', path: 'c.jpg', other: '', source: 'https://example.test/c' }
const get = (id) => document.querySelector(`[data-testid="originals-${id}"]`)
const text = () => document.body.textContent
const click = async (id) => {
  await vi.waitFor(() => expect(get(id)?.disabled).toBe(false))
  get(id).click()
}
const actions = () => send.mock.calls.map(([input]) => input.action)

/** Each party has its own repair to undo, so every test takes another one. */
const scenario = (partyId, answers, test) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      let root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          vi.clearAllMocks()
        })
      )
      send.mockImplementation(async ({ action }) => {
        const answer = answers[action] ?? report
        if (answer.code) {
          throw answer
        }
        return answer
      })
      const render = () => root.render(createElement(PartyOriginals, { partyId, name: 'Taylor' }))
      const reopen = () => {
        root.unmount()
        root = createRoot(host)
        render()
      }
      render()
      yield* fromPromise(() => test(reopen))
    })
  )

it.live('shows totals and keeps the duplicates in view after a comparison', () =>
  scenario(
    'totals',
    {
      derivatives: {
        ...report,
        derivativePairs: 1,
        rows: [{ kind: 'derivative', path: 'd.jpg', other: 'e.jpg', source: '' }]
      }
    },
    async () => {
      await vi.waitFor(() => expect(get('files')?.textContent).toBe('1,200'))
      expect(get('storage').textContent).toBe('2.5 MB')
      expect(get('coverage').textContent).toContain('"linked":"900"')
      expect(get('derivativePairs').textContent).toBe('partyOriginals.notCompared')
      expect(get('rows-duplicate')).toBeTruthy()
      expect(get('rows-derivative')).toBeNull()
      await click('derivatives')
      await vi.waitFor(() => expect(get('rows-derivative')).toBeTruthy())
      expect(get('derivativePairs').textContent).toBe('1')
      expect(get('rows-duplicate')).toBeTruthy()
      expect(actions()).toEqual(['status', 'derivatives'])
    }
  )
)

it.live('repairs only after a confirmation, and can undo it after the dialog was closed', () =>
  scenario(
    'repair',
    {
      preview: { ...report, rows: [match], token: 'reviewed' },
      repair: { ...report, token: 'undo', repaired: 1 },
      restore: { ...report, restored: 1 }
    },
    async (reopen) => {
      await click('preview')
      await vi.waitFor(() => expect(get('confirm')).toBeTruthy())
      expect(document.querySelector('[role="dialog"]').textContent).toContain('c.jpg')
      ;[...document.querySelectorAll('button')]
        .find((node) => node.textContent === 'parties.cancel')
        .click()
      await vi.waitFor(() => expect(get('confirm')).toBeNull())
      expect(actions()).toEqual(['status', 'preview'])
      await click('preview')
      await click('confirm')
      await vi.waitFor(() => expect(get('result')?.textContent).toContain('"total":"1"'))
      expect(send).toHaveBeenLastCalledWith({
        partyId: 'repair',
        action: 'repair',
        token: 'reviewed'
      })
      reopen()
      await click('restore')
      await vi.waitFor(() => expect(get('confirm')).toBeTruthy())
      expect(actions()).not.toContain('restore')
      await click('confirm')
      await vi.waitFor(() => expect(get('result')?.textContent).toContain('restored'))
      expect(send).toHaveBeenLastCalledWith({
        partyId: 'repair',
        action: 'restore',
        token: 'undo'
      })
      expect(get('restore')).toBeNull()
    }
  )
)

it.live('drops a refused preview and offers no repair without a match', () =>
  scenario(
    'refused',
    { preview: { ...report, rows: [match], token: 'old' }, repair: { code: 'stalePreview' } },
    async () => {
      await click('preview')
      await click('confirm')
      await vi.waitFor(() => expect(text()).toContain('parties.error_stalePreview'))
      expect(get('confirm')).toBeNull()
      expect(get('restore')).toBeNull()
      send.mockResolvedValueOnce({ ...report, token: 'empty' })
      await click('preview')
      await vi.waitFor(() => expect(text()).toContain('partyOriginals.nothingToRepair'))
      expect(get('confirm').disabled).toBe(true)
    }
  )
)

it.live('needs a complete scan for a preview and says where a report went', () =>
  scenario(
    'partial',
    {
      status: { ...report, state: 'unscanned', files: 0, rows: [] },
      scan: { ...report, state: 'partial', truncated: true },
      export: { ...report, exported: '/reports/taylor.json' }
    },
    async () => {
      await vi.waitFor(() => expect(text()).toContain('partyOriginals.state_unscanned'))
      expect(get('files')).toBeNull()
      expect(get('export').disabled).toBe(true)
      await click('scan')
      await vi.waitFor(() => expect(text()).toContain('partyOriginals.state_partial'))
      expect(get('preview').disabled).toBe(true)
      expect(text()).toContain('partyOriginals.truncated')
      await click('export')
      await vi.waitFor(() => expect(get('result')?.textContent).toContain('/reports/taylor.json'))
    }
  )
)

it.live('says that the check is unavailable and starts nothing', () =>
  scenario('missing', { status: { code: 'unavailable' } }, async () => {
    await vi.waitFor(() => expect(text()).toContain('parties.error_unavailable'))
    for (const id of ['scan', 'derivatives', 'preview', 'export']) {
      expect(get(id).disabled).toBe(true)
    }
  })
)

it.live('offers recovery after restarting with a prior repair and consumes it once', () =>
  scenario(
    'restarted',
    { status: { ...report, token: 'recovered' }, restore: { ...report, restored: 1 } },
    async () => {
      await click('restore')
      await click('confirm')
      await vi.waitFor(() => expect(get('restore')).toBeNull())
      expect(send).toHaveBeenLastCalledWith({
        partyId: 'restarted',
        action: 'restore',
        token: 'recovered'
      })
    }
  )
)
