// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyCuration } from '../../src/renderer/src/pages/parties/PartyCuration.js'
import { wholeImage } from '../../src/shared/PartyCuration.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const calls = vi.hoisted(() => ({ curate: vi.fn(), preview: vi.fn() }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({
    'Parties.Curate': calls.curate,
    'Parties.PreviewCrop': calls.preview
  })
}))
// Posters need the desktop bridge, which this screen does not.
vi.mock('../../src/renderer/src/hooks/use-local-poster.js', () => ({ useLocalPoster: vi.fn() }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'de' },
    t: (key, values) => {
      if (key === 'curation.saveFailed') {
        return `${values.saved} → ${values.attempted}`
      }
      return key === 'curation.savedNow' ? `${key} ${values.value}` : key
    }
  })
}))

const row = (itemId, reference, reserved) => ({
  source: {
    itemId,
    reference,
    groupShot: itemId === 'C',
    copies: [{ id: itemId, path: `/fixture/${itemId}.png`, available: true }]
  },
  reserved,
  assessment: null,
  duplicate: null
})
const button = (key) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === `curation.${key}`)
const until = (test) => fromPromise(() => vi.waitFor(test, { timeout: 5000, interval: 20 }))

it.live(
  'reviews a subject with an optional reference and confirms one pair from the saved selection',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
          })
        )
        const rendered = {
          width: 1024,
          height: 1024,
          sha256: '1'.repeat(64),
          detail: 2,
          light: 120
        }
        const edit = {
          itemId: 'C',
          crop: { ...wholeImage, right: 50 },
          decision: 'review',
          session: 'first',
          angle: 'front',
          outfit: 'blue',
          framing: 'portrait',
          notes: '',
          h3: 'abc portrait',
          krea: 'abc, portrait'
        }
        const current = { ...row('C', false, false), assessment: { edit, rendered } }
        const state = {
          partyId: 'P',
          draftVersion: 1,
          revision: 1,
          generation: 0,
          rows: [current, row('A', true, false), row('F', true, true)],
          issues: ['empty'],
          trigger: 'abc',
          use: 'test',
          warning: true,
          history: [],
          confirmed: false,
          digest: '2'.repeat(64)
        }
        calls.preview.mockResolvedValue({ image: 'data:image/png;base64,AA==', rendered })
        calls.curate.mockImplementation(async (request) => {
          if (request.action === 'resume') {
            return state
          }
          if (request.action === 'save') {
            return {
              ...state,
              issues: [],
              draftVersion: 2,
              rows: [{ ...current, assessment: { edit: request.edit, rendered } }]
            }
          }
          return {
            ...state,
            history: [{ at: 1, count: 1, warning: true, location: '/fixture/pair' }]
          }
        })
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        yield* until(() => expect(document.body.textContent).toContain('curation.quality'))
        expect(document.body.textContent).toContain('curation.group')
        expect(document.body.textContent).toContain('curation.warning')
        const references = document.querySelector('select[aria-label="parties.impact_references"]')
        expect([...references.options].map((o) => o.value)).toEqual(['', 'A'])
        references.value = 'A'
        references.dispatchEvent(new Event('change', { bubbles: true }))
        yield* until(() => expect(document.querySelector('img[alt="A.png"]')).toBeTruthy())
        expect(document.querySelectorAll('textarea')).toHaveLength(2)
        button('train').click()
        yield* until(() => expect(button('export')?.disabled).toBe(true))
        expect(calls.curate).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'save',
            previewDigest: rendered.sha256,
            edit: { ...edit, decision: 'train' }
          })
        )
        document.querySelector('input[type="checkbox"]').click()
        yield* until(() => expect(button('export').disabled).toBe(false))
        button('export').click()
        yield* until(() => expect(document.body.textContent).toContain('/fixture/pair'))
        expect(document.body.textContent).toContain(new Date(1).toLocaleString('de'))
        expect(calls.curate).toHaveBeenLastCalledWith({
          action: 'publish',
          partyId: 'P',
          generation: 0,
          revision: 1,
          draftVersion: 2,
          digest: state.digest,
          confirm: true
        })
      })
    ),
  20_000
)

const change = (field, value) => {
  const prototype = Object.getPrototypeOf(field)
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

it.live(
  'protects a failed exclusion, retries edits and only discards on explicit request',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
          })
        )
        const rendered = {
          width: 1024,
          height: 1024,
          sha256: '1'.repeat(64),
          detail: 8,
          light: 120
        }
        const edit = {
          itemId: 'A',
          crop: wholeImage,
          decision: 'train',
          session: 'initial',
          angle: 'front',
          outfit: 'blue',
          framing: 'portrait',
          notes: '',
          h3: 'abc photo',
          krea: 'abc, photo'
        }
        const current = row('A', false, false)
        const state = {
          partyId: 'P',
          draftVersion: 1,
          revision: 1,
          generation: 0,
          rows: [{ ...current, assessment: { edit, rendered } }, row('B', false, false)],
          issues: [],
          trigger: 'abc',
          use: 'test',
          history: [],
          confirmed: true,
          digest: '2'.repeat(64)
        }
        calls.preview.mockResolvedValue({ image: 'data:image/png;base64,AA==', rendered })
        calls.curate
          .mockReset()
          .mockResolvedValueOnce(state)
          .mockRejectedValueOnce({ code: 'unavailable' })
          .mockRejectedValueOnce({ code: 'invalid' })
          .mockImplementationOnce(async (request) => ({
            ...state,
            draftVersion: 2,
            issues: ['empty'],
            rows: [{ ...current, assessment: { edit: request.edit, rendered } }, state.rows[1]]
          }))
          .mockRejectedValueOnce({ code: 'unavailable' })
        const picker = () => document.querySelector('select[aria-label="parties.appearances"]')
        const retry = () =>
          [...document.querySelectorAll('button')].find((b) => b.textContent === 'parties.retry')
        const captions = () => [...document.querySelectorAll('textarea')]
        const right = () => document.querySelectorAll('input[type="number"]')[2]
        const session = () =>
          [...document.querySelectorAll('label')]
            .find((label) => label.textContent === 'curation.session')
            .querySelector('input')
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        yield* until(() => expect(button('train')?.disabled).toBe(false))
        expect(button('export').disabled).toBe(false)
        button('skip').click()
        yield* until(() => expect(retry()).toBeDefined())
        expect(retry().closest('[role="alert"]').textContent).toContain(
          'curation.decision.train → curation.decision.skip'
        )
        expect(picker().disabled).toBe(true)
        expect(button('export').closest('fieldset').disabled).toBe(true)
        retry().click()
        yield* until(() => expect(document.body.textContent).toContain('parties.error_invalid'))
        expect(calls.curate.mock.calls[2]).toEqual(calls.curate.mock.calls[1])
        expect(picker().disabled).toBe(true)
        change(right(), '50')
        change(session(), 'second')
        change(captions()[0], 'abc new')
        change(captions()[1], 'abc, new')
        yield* until(() => expect(button('train').disabled).toBe(false))
        retry().click()
        yield* until(() => expect(picker().disabled).toBe(false))
        expect(picker().options[0].textContent).toContain('curation.decision.skip')
        expect(retry()).toBeUndefined()
        expect(calls.curate).toHaveBeenLastCalledWith(
          expect.objectContaining({
            action: 'save',
            edit: {
              ...edit,
              decision: 'skip',
              session: 'second',
              crop: { ...wholeImage, right: 50 },
              h3: 'abc new',
              krea: 'abc, new'
            }
          })
        )
        yield* until(() => expect(button('review').disabled).toBe(false))
        change(captions()[0], 'unsaved')
        yield* until(() => expect(button('preflight').disabled).toBe(true))
        button('review').click()
        yield* until(() => expect(retry()).toBeDefined())
        expect(captions()[0].value).toBe('unsaved')
        button('discard').click()
        yield* until(() => expect(captions()[0].value).toBe('abc new'))
        expect(picker().disabled).toBe(false)
        expect(retry()).toBeUndefined()
        expect(calls.curate).toHaveBeenCalledTimes(5)

        // A long text stays in the field. Saving waits until it fits.
        const field = session()
        change(field, 'x'.repeat(161))
        yield* until(() => expect(field.getAttribute('aria-invalid')).toBe('true'))
        expect(field.value).toHaveLength(161)
        const problem = document.getElementById(field.getAttribute('aria-describedby'))
        expect(problem.textContent).toBe('parties.tooLong')
        for (const key of ['review', 'skip', 'evaluate', 'train']) {
          expect(button(key).disabled).toBe(true)
        }
        expect(
          document.getElementById(button('train').getAttribute('aria-describedby')).textContent
        ).toBe('curation.shorten')
        change(field, 'x'.repeat(160))
        yield* until(() => expect(button('train').disabled).toBe(false))
        expect(field.getAttribute('aria-invalid')).toBe('false')
        change(captions()[0], 'x'.repeat(4097))
        yield* until(() => expect(button('train').disabled).toBe(true))
        expect(captions()[0].value).toHaveLength(4097)
      })
    ),
  20_000
)

it.live(
  'recovers from a save conflict without losing typed text or hiding the other edit',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
          })
        )
        const rendered = {
          width: 1024,
          height: 1024,
          sha256: '1'.repeat(64),
          detail: 8,
          light: 120
        }
        const edit = {
          itemId: 'A',
          crop: wholeImage,
          decision: 'review',
          session: 'initial',
          angle: 'front',
          outfit: 'blue',
          framing: 'portrait',
          notes: '',
          h3: 'abc photo',
          krea: 'abc, photo'
        }
        const image = { ...row('A', false, false), assessment: { edit, rendered } }
        let server = {
          partyId: 'P',
          draftVersion: 1,
          revision: 1,
          generation: 0,
          rows: [image, row('B', false, false)],
          issues: ['empty'],
          trigger: 'abc',
          use: 'test',
          history: [],
          confirmed: false
        }
        const write = (values) => {
          const [first, ...others] = server.rows
          const assessment = { rendered, edit: { ...first.assessment.edit, ...values } }
          server = {
            ...server,
            draftVersion: server.draftVersion + 1,
            rows: [{ ...first, assessment }, ...others]
          }
        }
        calls.preview
          .mockReset()
          .mockResolvedValue({ image: 'data:image/png;base64,AA==', rendered })
        calls.curate.mockReset().mockImplementation(async (request) => {
          if (request.action === 'save') {
            if (request.draftVersion !== server.draftVersion) {
              throw Object.assign(new Error('conflict'), { code: 'conflict' })
            }
            write(request.edit)
          }
          return server
        })
        const saves = () =>
          calls.curate.mock.calls.flatMap(([r]) => (r.action === 'save' ? [r] : []))
        const retry = () =>
          [...document.querySelectorAll('button')].find((b) => b.textContent === 'parties.retry')
        const caption = () => document.querySelector('textarea')
        const session = () => document.querySelector('input[value="park"]')
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        yield* until(() => expect(button('train')?.disabled).toBe(false))

        // An agent saves this image while a person types.
        write({ decision: 'evaluate', session: 'park', h3: 'abc agent' })
        change(caption(), 'abc typed')
        button('train').click()
        yield* until(() => expect(document.body.textContent).toContain('parties.error_conflict'))
        yield* until(() => expect(document.querySelector('fieldset').disabled).toBe(false))
        expect(caption().value).toBe('abc typed')
        expect(
          document.getElementById(caption().getAttribute('aria-describedby')).textContent
        ).toBe('curation.savedNow abc agent')
        expect(session()).toBeTruthy()
        expect(retry().closest('[role="alert"]').textContent).toContain(
          'curation.decision.evaluate → curation.decision.train'
        )
        expect(saves()).toHaveLength(1)
        retry().click()
        yield* until(() => expect(retry()).toBeUndefined())
        expect(saves()).toHaveLength(2)
        expect(saves()[1]).toMatchObject({
          draftVersion: 2,
          edit: { decision: 'train', session: 'park', h3: 'abc typed' }
        })
        expect(document.body.textContent).not.toContain('curation.savedNow')

        write({ h3: 'abc agent again' })
        yield* until(() => expect(button('review').disabled).toBe(false))
        change(caption(), 'abc dropped')
        button('review').click()
        yield* until(() => expect(retry()).toBeDefined())
        yield* until(() => expect(document.querySelector('fieldset').disabled).toBe(false))
        button('discard').click()
        yield* until(() => expect(caption().value).toBe('abc agent again'))
        yield* until(() => expect(button('review').disabled).toBe(false))
        button('review').click()
        yield* until(() => expect(server.draftVersion).toBe(5))
        yield* until(() => expect(button('discard')).toBeUndefined())
        expect(retry()).toBeUndefined()

        // The image left the review. The text stays until the person drops it.
        yield* until(() => expect(button('review').disabled).toBe(false))
        change(caption(), 'abc orphan')
        server = { ...server, draftVersion: 6, rows: [row('B', false, false)] }
        button('review').click()
        yield* until(() => expect(retry()).toBeDefined())
        yield* until(() => expect(document.querySelector('fieldset').disabled).toBe(false))
        expect(caption().value).toBe('abc orphan')
        button('discard').click()
        yield* until(() => expect(document.querySelector('img[alt="B.png"]')).toBeTruthy())
        expect(caption().value).toBe('')
      })
    ),
  20_000
)

it.live(
  'checks whole originals on demand, flags both matches and ignores cancelled or stale scans',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
          })
        )
        const state = {
          partyId: 'P',
          generation: 0,
          revision: 1,
          draftVersion: 0,
          rows: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => row(id, false, false)),
          trigger: '',
          use: '',
          issues: ['empty'],
          history: [],
          confirmed: false
        }
        const base = { width: 512, height: 512, light: 30, detail: 3, hash: '0'.repeat(64) }
        const preview = ({ itemId }) => ({
          image: 'data:image/png;base64,AA==',
          rendered: {
            ...base,
            sha256: itemId.repeat(64),
            ...{
              B: { light: 58, hash: '1'.repeat(6) + '0'.repeat(58) },
              C: { width: 511, light: 226, detail: 2 },
              E: { light: 29, hash: '1'.repeat(64) },
              F: { light: 225, hash: '01'.repeat(32) }
            }[itemId]
          }
        })
        calls.curate.mockReset().mockResolvedValue(state)
        calls.preview.mockReset().mockImplementation(async (request) => preview(request))
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        yield* until(() => expect(document.querySelector('img[alt="A.png"]')).toBeTruthy())
        expect(calls.preview).toHaveBeenCalledTimes(1)
        const picker = document.querySelector('select[aria-label="parties.appearances"]')
        const before = picker.textContent
        const panel = document.querySelector('section[aria-label="curation.preflight"]')
        calls.preview.mockClear().mockImplementation(async (request) => {
          if (request.itemId === 'D') {
            throw Object.assign(new Error('gone'), { code: 'changed' })
          }
          return preview(request)
        })
        button('preflight').click()
        yield* until(() => expect(panel.querySelectorAll('li')).toHaveLength(5))
        expect(calls.preview.mock.calls.map(([r]) => r)).toEqual(
          state.rows.map(({ source }) => ({
            partyId: 'P',
            generation: 0,
            revision: 1,
            itemId: source.itemId,
            crop: wholeImage
          }))
        )
        const findings = [...panel.querySelectorAll('li')].map((li) => li.textContent)
        expect(findings[0]).toBe('A.pngcuration.duplicate · B.png')
        expect(findings[1]).toBe('B.pngcuration.duplicate · A.png')
        for (const key of ['small', 'bright', 'soft']) {
          expect(findings[2]).toContain(`curation.${key}`)
        }
        expect(findings[3]).toContain('curation.unreadable')
        expect(findings[4]).toContain('curation.dim')
        expect(picker.textContent).toBe(before)
        expect(picker.value).toBe('A')
        panel.querySelectorAll('li button')[1].click()
        yield* until(() => expect(document.querySelector('img[alt="B.png"]')).toBeTruthy())
        expect(picker.value).toBe('B')
        expect(picker.textContent).toBe(before)
        const pending = Promise.withResolvers()
        calls.preview.mockClear().mockReturnValueOnce(pending.promise)
        button('preflight').click()
        yield* until(() => expect(panel.textContent).toContain('parties.cancel'))
        panel.querySelector('button').click()
        yield* until(() => expect(button('preflight')).toBeDefined())
        pending.resolve(preview({ itemId: 'A' }))
        calls.preview.mockRejectedValueOnce({ code: 'changed' })
        calls.curate.mockResolvedValueOnce({ ...state, revision: 2 })
        button('preflight').click()
        yield* until(() => expect(panel.textContent).toContain('curation.libraryChanged'))
        expect(calls.preview).toHaveBeenCalledTimes(2)
        expect(panel.querySelector('li')).toBeNull()
        expect(calls.curate.mock.calls.every(([{ action }]) => action === 'resume')).toBe(true)
      })
    ),
  20_000
)

it.live(
  'links only saved unreserved reviews and recalculates gaps after manual approval',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
          })
        )
        const rendered = {
          width: 1024,
          height: 1024,
          light: 120,
          detail: 10,
          sha256: '1'.repeat(64)
        }
        const saved = (itemId, decision, angle, session, reserved = false) => ({
          ...row(itemId, false, reserved),
          assessment: {
            rendered,
            edit: {
              itemId,
              decision,
              angle,
              session,
              crop: wholeImage,
              framing: 'portrait',
              outfit: 'blue',
              notes: '',
              h3: 'abc portrait',
              krea: 'abc, portrait'
            }
          }
        })
        const state = {
          partyId: 'P',
          generation: 0,
          revision: 1,
          draftVersion: 1,
          rows: [
            saved('A', 'train', 'front', ' Studio '),
            saved('B', 'train', 'quarter', 'STUDIO'),
            saved('F', 'train', 'front', 'outside'),
            saved('G', 'review', 'profile', 'outside'),
            saved('H', 'review', 'front', 'park'),
            saved('I', 'review', 'front', 'studio'),
            saved('J', 'review', 'front', ''),
            saved('K', 'review', 'profile', 'park', true),
            saved('L', 'skip', 'profile', 'park'),
            saved('M', 'evaluate', 'profile', 'other', true),
            row('N', false, false)
          ],
          trigger: 'abc',
          use: 'test',
          history: [],
          issues: [],
          confirmed: false
        }
        const prior = structuredClone(state)
        calls.curate
          .mockReset()
          .mockResolvedValueOnce(state)
          .mockImplementationOnce(async ({ edit }) => ({
            ...state,
            draftVersion: 2,
            rows: state.rows.map((r) =>
              r.source.itemId === edit.itemId ? { ...r, assessment: { edit, rendered } } : r
            )
          }))
        calls.preview
          .mockReset()
          .mockResolvedValue({ image: 'data:image/png;base64,AA==', rendered })
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        const panel = () => document.querySelector('section[aria-label="curation.gaps"]')
        yield* until(() => expect(panel()?.textContent).toContain('studio (2/3)'))
        expect(panel().textContent).toContain('curation.missingView · curation.profile')
        const links = () => [...panel().querySelectorAll('button')]
        expect(links().map((b) => b.textContent)).toEqual(['G.png', 'G.png', 'H.png'])
        links()[2].click()
        yield* until(() => expect(document.querySelector('img[alt="H.png"]')).toBeTruthy())
        links()[0].click()
        yield* until(() => expect(document.querySelector('img[alt="G.png"]')).toBeTruthy())
        expect(state).toEqual(prior)
        expect(calls.curate.mock.calls).toEqual([[{ partyId: 'P', action: 'resume' }]])
        change(document.querySelector('textarea'), 'abc updated')
        yield* until(() => expect(links().every((b) => b.disabled)).toBe(true))
        button('train').click()
        yield* until(() => expect(panel()).toBeNull())
        expect(calls.curate).toHaveBeenCalledTimes(2)
        expect(calls.curate.mock.calls[1][0].edit).toMatchObject({
          decision: 'train',
          itemId: 'G',
          h3: 'abc updated'
        })
      })
    ),
  20_000
)

it.live(
  'audits saved captions per trainer and opens a finding without changing the selection',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
          })
        )
        const rendered = {
          width: 1024,
          height: 1024,
          light: 120,
          detail: 10,
          sha256: '1'.repeat(64)
        }
        const saved = (itemId, h3, krea, decision = 'train') => ({
          ...row(itemId, false, false),
          assessment: {
            rendered,
            edit: {
              itemId,
              decision,
              h3,
              krea,
              crop: wholeImage,
              angle: 'front',
              session: itemId,
              framing: 'portrait',
              outfit: 'blue',
              notes: ''
            }
          }
        })
        const state = {
          partyId: 'P',
          generation: 0,
          revision: 1,
          draftVersion: 1,
          rows: [
            saved('A', 'abc Portrait', 'abc,'),
            saved('B', 'abc  portrait', 'abc, studio'),
            saved('F', 'abc, studio', 'abc, snow'),
            saved('G', 'abc, studio', 'abc, snow', 'review'),
            saved('H', '', '', 'skip'),
            saved('J', 'abc, studio', 'abc, snow', 'evaluate')
          ],
          trigger: 'abc',
          use: 'test',
          history: [],
          issues: [],
          confirmed: true
        }
        const before = structuredClone(state)
        calls.curate.mockReset().mockResolvedValue(state)
        calls.preview
          .mockReset()
          .mockResolvedValue({ image: 'data:image/png;base64,AA==', rendered })
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        const panel = () => document.querySelector('section[aria-label="curation.captionAudit"]')
        yield* until(() => expect(panel()?.querySelectorAll('li')).toHaveLength(3))
        const entries = [...panel().querySelectorAll('li')]
        expect(entries.map((e) => e.querySelector('button').textContent)).toEqual([
          'A.png · MiniMax H3 Image',
          'B.png · MiniMax H3 Image',
          'A.png · Krea 2 Raw'
        ])
        expect(entries[0].textContent).toContain('curation.captionRepeated')
        expect(entries[2].textContent).toContain('curation.descriptionMissing')
        expect(button('export').disabled).toBe(false)
        entries[1].querySelector('button').click()
        yield* until(() => expect(document.querySelector('textarea').value).toBe('abc  portrait'))
        change(document.querySelector('textarea'), 'incorrect trigger')
        yield* until(() =>
          expect(document.querySelector('textarea').closest('label').textContent).toContain(
            'curation.triggerCount'
          )
        )
        expect(entries.every((e) => e.querySelector('button').disabled)).toBe(true)
        expect(state).toEqual(before)
        expect(calls.curate.mock.calls).toEqual([[{ partyId: 'P', action: 'resume' }]])
      })
    ),
  20_000
)

it.live(
  'compares up to three eligible originals without changing the draft or losing crop edits',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
          })
        )
        const state = {
          partyId: 'P',
          generation: 0,
          revision: 1,
          draftVersion: 1,
          rows: [
            row('C', true, false),
            row('F', true, true),
            row('N', false, false),
            ...['A', 'B', 'G', 'H'].map((id) => row(id, true, false))
          ],
          trigger: 'abc',
          use: 'test',
          issues: ['empty'],
          history: [],
          confirmed: false
        }
        const before = structuredClone(state)
        let unavailable = true
        calls.curate.mockReset().mockResolvedValue(state)
        calls.preview.mockReset().mockImplementation(async ({ itemId }) => {
          if (itemId === 'B' && unavailable) {
            unavailable = false
            throw new Error('Reference unavailable')
          }
          return {
            image: 'data:image/png;base64,AA==',
            rendered: { width: 1024, height: 1024, detail: 10, light: 120, sha256: '1'.repeat(64) }
          }
        })
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        const select = (field, value) => {
          field.value = value
          field.dispatchEvent(new Event('change', { bubbles: true }))
        }
        const picker = () => document.querySelector('select[aria-label="parties.appearances"]')
        const refs = () => document.querySelector('select[aria-label="parties.impact_references"]')
        const images = () =>
          [...document.querySelectorAll('img.party-review-reference')].map((img) => img.alt)
        yield* until(() => expect(refs()).toBeTruthy())
        expect([...refs().options].map((o) => o.value)).toEqual(['', 'A', 'B', 'G', 'H'])
        for (const id of ['A', 'B', 'G']) {
          select(refs(), id)
          yield* until(() => expect([...refs().options].some((o) => o.value === id)).toBe(false))
        }
        expect(refs().disabled).toBe(true)
        yield* until(() => expect(images()).toEqual(['A.png', 'G.png']))
        document.querySelector('.party-comparison-tile [role=alert] button').click()
        yield* until(() => expect(images()).toEqual(['A.png', 'B.png', 'G.png']))
        document.querySelectorAll('.party-comparison-tile figcaption button')[1].click()
        yield* until(() => expect(refs().disabled).toBe(false))
        expect(images()).toEqual(['A.png', 'G.png'])
        select(refs(), 'H')
        yield* until(() => expect(images()).toEqual(['A.png', 'G.png', 'H.png']))
        expect(picker().disabled).toBe(false)
        select(picker(), 'N')
        yield* until(() => expect(images()).toEqual([]))
        change(document.querySelectorAll('input[type=number]')[2], '50')
        yield* until(() => expect(picker().disabled).toBe(true))
        select(refs(), 'A')
        yield* until(() => expect(images()).toEqual(['A.png']))
        expect(document.querySelectorAll('input[type=number]')[2].value).toBe('50')
        expect(calls.preview).toHaveBeenLastCalledWith({
          partyId: 'P',
          generation: 0,
          revision: 1,
          itemId: 'A',
          crop: wholeImage
        })
        expect(calls.curate.mock.calls).toEqual([[{ partyId: 'P', action: 'resume' }]])
        expect(state).toEqual(before)
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 2 }))
        yield* until(() => expect(refs()).toBeNull())
        expect(images()).toEqual([])
      })
    ),
  20_000
)

/** Open Training images on two or more plain stills. `render` passes a newer library revision. */
const training = (ids, check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
        })
      )
      const rendered = {
        width: 1024,
        height: 1024,
        sha256: '1'.repeat(64),
        detail: 8,
        light: 120
      }
      const server = {
        partyId: 'P',
        draftVersion: 1,
        revision: 1,
        generation: 0,
        rows: ids.map((id) => row(id, true, false)),
        issues: ['empty'],
        trigger: 'abc',
        use: 'test',
        history: [],
        confirmed: false
      }
      calls.preview.mockReset().mockImplementation(async ({ revision }) => {
        if (revision !== server.revision) {
          throw Object.assign(new Error('changed'), { code: 'changed' })
        }
        return { image: 'data:image/png;base64,AA==', rendered }
      })
      calls.curate.mockReset().mockImplementation(async (request) => {
        if (request.action !== 'resume' && request.revision !== server.revision) {
          throw Object.assign(new Error('changed'), { code: 'changed' })
        }
        return { ...server }
      })
      const render = (revision = 1) =>
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision }))
      render()
      yield* until(() => expect(button('title')).toBeDefined())
      button('title').click()
      yield* until(() => expect(button('review')?.disabled).toBe(false))
      yield* check({ render, server })
    })
  )
const retryButton = () =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === 'parties.retry')

it.live('returns to the caption and its selection after Keep editing', () =>
  training(['A', 'B'], () =>
    Effect.gen(function* () {
      const caption = document.querySelector('textarea')
      const close = document.querySelector('button[aria-label="parties.close"]')
      // Escape leaves the caption focused. The close button takes the focus first.
      for (const leave of [
        () =>
          caption.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
          ),
        () => {
          close.focus()
          close.click()
        }
      ]) {
        caption.focus()
        change(caption, 'abc typed text')
        caption.setSelectionRange(4, 9)
        leave()
        yield* until(() => expect(button('keepEditing')).toBeDefined())
        button('keepEditing').focus()
        button('keepEditing').click()
        yield* until(() => expect(button('keepEditing')).toBeUndefined())
        expect(document.activeElement === caption).toBe(true)
        expect([caption.value, caption.selectionStart, caption.selectionEnd]).toEqual([
          'abc typed text',
          4,
          9
        ])
      }
    })
  )
)

it.live('moves to the next comparison after a removal, else to References', () =>
  training(['A', 'B', 'C', 'D'], () =>
    Effect.gen(function* () {
      const references = document.querySelector('select[aria-label="parties.impact_references"]')
      const removals = () => [
        ...document.querySelectorAll('.party-comparison-tile figcaption button')
      ]
      for (const id of ['B', 'C', 'D']) {
        references.value = id
        references.dispatchEvent(new Event('change', { bubbles: true }))
        yield* until(() => expect(references.value).toBe(''))
      }
      yield* until(() => expect(removals()).toHaveLength(3))
      // All three places are taken, so References is still disabled when the last one goes.
      expect(references.disabled).toBe(true)
      const [first, second, last] = removals()
      last.focus()
      last.click()
      yield* until(() => expect(removals()).toHaveLength(2))
      expect(document.activeElement === references).toBe(true)
      first.focus()
      first.click()
      yield* until(() => expect(removals()).toHaveLength(1))
      expect(document.activeElement === second).toBe(true)
    })
  )
)

it.live('names a changed library, reloads it and keeps the edit in progress', () =>
  training(['A', 'B', 'C'], ({ render, server }) =>
    Effect.gen(function* () {
      const caption = () => document.querySelector('textarea')
      const alerts = () =>
        [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent).join()
      const libraryChange = (rows) => {
        server.revision += 1
        server.rows = rows
      }

      // Another file is hidden while a person types. The save finds out before the next status.
      const [a, b, c] = server.rows
      change(caption(), 'abc typed')
      libraryChange([a, c])
      button('review').click()
      yield* until(() => expect(alerts()).toContain('curation.libraryChangedEdit'))
      expect(document.body.textContent).not.toContain('parties.error_changed')
      expect(button('review').disabled).toBe(true)
      render(2)
      yield* until(() => expect(document.querySelector('fieldset').disabled).toBe(false))
      retryButton().click()
      yield* until(() => expect(button('review').disabled).toBe(false))
      expect(caption().value).toBe('abc typed')
      expect(alerts()).toBe('')
      expect(
        document.querySelectorAll('select[aria-label="parties.appearances"] option')
      ).toHaveLength(2)

      // The edited image itself is hidden. Its text stays until the person drops it.
      libraryChange([b])
      render(3)
      yield* until(() => expect(alerts()).toContain('curation.libraryChangedEdit'))
      retryButton().click()
      yield* until(() => expect(alerts()).toBe('parties.error_missing'))
      expect(retryButton()).toBeUndefined()
      expect(caption().value).toBe('abc typed')
      button('discard').click()
      yield* until(() => expect(document.querySelector('img[alt="B.png"]')).toBeTruthy())
      expect(alerts()).toBe('')

      // Without an edit the review closes until it is loaded again.
      libraryChange([a, b])
      render(4)
      yield* until(() => expect(alerts()).toBe('curation.libraryChangedparties.retry'))
      retryButton().click()
      yield* until(() => expect(button('review')?.disabled).toBe(false))
      expect(alerts()).toBe('')

      // The next image can be gone before the status says so.
      libraryChange([a])
      const picker = document.querySelector('select[aria-label="parties.appearances"]')
      picker.value = 'B'
      picker.dispatchEvent(new Event('change', { bubbles: true }))
      yield* until(() => expect(alerts()).toBe('curation.libraryChangedparties.retry'))
      retryButton().click()
      yield* until(() => expect(document.querySelector('img[alt="A.png"]')).toBeTruthy())
      expect(alerts()).toBe('')
    })
  )
)

it.live('keeps the warning for a saved file that really changed', () =>
  training(['A', 'B'], () =>
    Effect.gen(function* () {
      calls.preview.mockRejectedValue({ code: 'changed' })
      change(document.querySelectorAll('input[type="number"]')[2], '50')
      yield* until(() =>
        expect(document.querySelector('.party-review-image').textContent).toContain(
          'parties.error_changed'
        )
      )
      expect(document.body.textContent).not.toContain('curation.libraryChanged')
    })
  )
)

it.live(
  'draws one preview for fast crop changes and saves only the digest of the crop in the fields',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
          })
        )
        const measure = { width: 1024, height: 1024, detail: 8, light: 120 }
        const digest = (crop) => String(crop.right % 10).repeat(64)
        calls.preview.mockReset().mockImplementation(async ({ crop }) => ({
          image: 'data:image/png;base64,AA==',
          rendered: { ...measure, sha256: digest(crop) }
        }))
        const state = {
          partyId: 'P',
          draftVersion: 1,
          revision: 1,
          generation: 0,
          rows: [row('A', false, false)],
          issues: ['empty'],
          trigger: 'abc',
          use: 'test',
          history: [],
          confirmed: false
        }
        calls.curate.mockReset().mockImplementation(async () => state)
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        const picture = () => document.querySelector('.party-review-image img')
        const status = () => document.querySelector('.party-review-image [role="status"]')
        const right = () => document.querySelectorAll('input[type="number"]')[2]
        yield* until(() => expect(picture()).toBeTruthy())
        expect(calls.preview).toHaveBeenCalledTimes(1)

        for (const value of ['81', '82', '83', '84']) {
          change(right(), value)
          yield* until(() => expect(right().value).toBe(value))
          // The old picture leaves with the first change, so no old digest can be saved.
          expect(picture()).toBeNull()
          expect(status()).toBeTruthy()
        }
        expect(calls.preview).toHaveBeenCalledTimes(1)
        expect(button('review').disabled).toBe(true)
        yield* until(() => expect(picture()).toBeTruthy())
        expect(calls.preview).toHaveBeenCalledTimes(2)
        expect(calls.preview.mock.lastCall[0].crop.right).toBe(84)
        yield* until(() => expect(button('review').disabled).toBe(false))
        button('review').click()
        yield* until(() => expect(calls.curate).toHaveBeenCalledTimes(2))
        expect(calls.curate.mock.lastCall[0]).toMatchObject({
          previewDigest: '4'.repeat(64),
          edit: { crop: { right: 84 } }
        })
      })
    ),
  20_000
)
