// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyTraining } from '../../src/renderer/src/pages/parties/PartyTraining.js'
import { wholeImage } from '../../src/shared/PartyCuration.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const calls = vi.hoisted(() => ({ curate: vi.fn(), preview: vi.fn() }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({
    'Parties.Curate': calls.curate,
    'Parties.PreviewCrop': calls.preview
  })
}))
vi.mock('../../src/renderer/src/pages/parties/PartyPicture.js', () => ({
  PartyPicture: ({ path }) => createElement('img', { 'data-path': path })
}))
vi.mock('../../src/renderer/src/hooks/use-local-poster.js', () => ({ useLocalPoster: vi.fn() }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key, values) => (key === 'partyPeople.savedCount' ? `saved ${values.count}` : key)
  })
}))

const rendered = { width: 1024, height: 1024, sha256: '1'.repeat(64), detail: 8, light: 120 }
const row = (itemId, changes) => ({
  source: {
    itemId,
    reference: false,
    groupShot: false,
    copies: [{ id: itemId, path: `/fixture/${itemId}.jpg`, available: true }]
  },
  reserved: false,
  assessment: null,
  duplicate: null,
  ...changes
})
const edit = {
  itemId: 'ridge',
  crop: { ...wholeImage, right: 50 },
  decision: 'review',
  session: 'walk',
  angle: 'front',
  outfit: 'blue',
  framing: 'portrait',
  notes: 'keep',
  h3: 'abc one',
  krea: 'abc, one'
}
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === text)
const tile = (id) =>
  [...document.querySelectorAll('.party-training-photos button')].find((node) =>
    node.textContent.includes(`${id}.jpg`)
  )
const heading = () => document.querySelector('.party-training h3')?.textContent

/** A small host with one saved draft. Only an accepted save changes it. */
const training = (props, test) =>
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
      const store = {
        draft: {
          partyId: 'P',
          generation: 0,
          revision: 1,
          draftVersion: 1,
          rows: [
            row('ridge', { assessment: { edit, rendered } }),
            row('lake'),
            row('held', { reserved: true })
          ],
          issues: ['empty'],
          trigger: 'abc',
          use: 'test',
          history: [],
          stale: 0,
          confirmed: false,
          digest: '2'.repeat(64)
        }
      }
      calls.preview.mockResolvedValue({ image: 'data:image/png;base64,AA==', rendered })
      calls.curate.mockImplementation(async (request) => {
        if (request.action === 'save') {
          if (request.draftVersion !== store.draft.draftVersion) {
            throw Object.assign(new Error('conflict'), { code: 'conflict' })
          }
          store.draft = {
            ...store.draft,
            draftVersion: store.draft.draftVersion + 1,
            rows: store.draft.rows.map((old) =>
              old.source.itemId === request.edit.itemId
                ? { ...old, assessment: { edit: request.edit, rendered } }
                : old
            )
          }
        }
        return store.draft
      })
      root.render(
        createElement(PartyTraining, { partyId: 'P', name: 'Moth', revision: 1, ...props })
      )
      const open = async () => {
        await wait(() => expect(button('partyPeople.training')).toBeDefined())
        button('partyPeople.training').click()
        await wait(() => expect(heading()).toBeTruthy())
      }
      const close = async () => {
        document.querySelector('[aria-label="parties.close"]').click()
        await wait(() => expect(document.querySelector('.party-training')).toBeNull())
      }
      const saves = () =>
        calls.curate.mock.calls.map(([request]) => request).filter((r) => r.action !== 'resume')
      yield* fromPromise(() => test({ close, open, saves, store }))
    })
  )

it.live('selects one photo on request, finds it again after reopening and removes it', () =>
  training({ itemId: 'ridge' }, async ({ close, open, saves }) => {
    await open()
    expect(heading()).toBe('saved 0')
    await wait(() => expect(button('partyPeople.select')?.disabled).toBe(false))
    // Opening the photo is no choice.
    expect(saves()).toEqual([])
    button('partyPeople.select').click()
    await wait(() => expect(heading()).toBe('saved 1'))
    expect(saves()).toEqual([
      {
        action: 'save',
        partyId: 'P',
        generation: 0,
        revision: 1,
        draftVersion: 1,
        trigger: 'abc',
        use: 'test',
        edit: { ...edit, decision: 'train' },
        previewDigest: rendered.sha256
      }
    ])
    await close()
    await open()
    expect(heading()).toBe('saved 1')
    const thumbnails = document.querySelector('ul[aria-label="saved 1"]')
    expect([...thumbnails.querySelectorAll('img')].map((image) => image.dataset.path)).toEqual([
      '/fixture/ridge.jpg'
    ])
    await wait(() => expect(button('partyPeople.unselect')?.disabled).toBe(false))
    button('partyPeople.unselect').click()
    await wait(() => expect(heading()).toBe('saved 0'))
    expect(saves().at(-1).edit).toEqual(edit)
  })
)

it.live('keeps a photo that is reserved for evaluation out of training', () =>
  training({}, async ({ open, saves }) => {
    await open()
    tile('held').click()
    await wait(() => expect(document.body.textContent).toContain('partyPeople.reserved'))
    expect(button('partyPeople.select')).toBeUndefined()
    tile('lake').click()
    await wait(() => expect(button('partyPeople.select')?.disabled).toBe(false))
    expect(saves()).toEqual([])
  })
)

it.live('reports a stale draft without saving, then shows what is saved now', () =>
  training({ itemId: 'lake' }, async ({ open, saves, store }) => {
    await open()
    await wait(() => expect(button('partyPeople.select')?.disabled).toBe(false))
    // The full review selects another photo meanwhile.
    store.draft = {
      ...store.draft,
      draftVersion: 2,
      rows: store.draft.rows.map((old) =>
        old.source.itemId === 'ridge'
          ? { ...old, assessment: { edit: { ...edit, decision: 'train' }, rendered } }
          : old
      )
    }
    button('partyPeople.select').click()
    await wait(() => expect(document.body.textContent).toContain('partyPeople.saveFailed'))
    await wait(() => expect(heading()).toBe('saved 1'))
    expect(saves()).toHaveLength(1)
    await wait(() => expect(button('partyPeople.select')?.disabled).toBe(false))
    button('partyPeople.select').click()
    await wait(() => expect(heading()).toBe('saved 2'))
  })
)

it.live('refuses a photo that is not eligible, and a preview that cannot be read', () =>
  training({ itemId: 'gone' }, async ({ open, saves }) => {
    await open()
    await wait(() => expect(document.body.textContent).toContain('partyPeople.notEligible'))
    calls.preview.mockRejectedValue(
      Object.assign(new Error('unavailable'), { code: 'unavailable' })
    )
    tile('lake').click()
    await wait(() => expect(document.querySelector('[role="alert"]')).toBeTruthy())
    expect(button('partyPeople.select').disabled).toBe(true)
    expect(saves()).toEqual([])
  })
)

it.live('stays with one photo until its choice is saved', () =>
  training({ itemId: 'ridge' }, async ({ close, open, saves, store }) => {
    const save = calls.curate.getMockImplementation()
    let finish
    calls.curate.mockImplementation((request) =>
      request.action === 'save'
        ? new Promise((resolve) => {
            finish = () => resolve(save(request))
          })
        : save(request)
    )
    await open()
    await wait(() => expect(button('partyPeople.select')?.disabled).toBe(false))
    button('partyPeople.select').click()
    await wait(() => expect(finish).toBeDefined())
    // Leaving now would hide a failed save, or show its outcome beside another photo.
    document.querySelector('[aria-label="parties.close"]').click()
    tile('lake').click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(document.querySelector('.party-training-choice strong')?.textContent).toBe('ridge.jpg')
    finish()
    await wait(() => expect(heading()).toBe('saved 1'))
    expect(document.querySelector('.party-training [role="status"]').textContent).toBe(
      'partyPeople.selected'
    )
    expect(saves()).toHaveLength(1)
    expect(store.draft.rows[1].assessment).toBeNull()
    await close()
  })
)

it.live('loads the changed library instead of the same outdated preview', () =>
  training({ itemId: 'ridge' }, async ({ open, saves, store }) => {
    calls.preview.mockImplementation(async ({ revision }) => {
      if (revision !== store.draft.revision) {
        throw Object.assign(new Error('changed'), { code: 'changed' })
      }
      return { image: 'data:image/png;base64,AA==', rendered }
    })
    await open()
    await wait(() => expect(button('partyPeople.select')?.disabled).toBe(false))
    // A scan or an answer about another photo raises the version of the library.
    store.draft = { ...store.draft, revision: 2 }
    tile('lake').click()
    const alert = () => document.querySelector('.party-training-choice [role="alert"]')
    await wait(() => expect(alert()?.textContent).toContain('curation.libraryChanged'))
    alert().querySelector('button').click()
    await wait(() => expect(button('partyPeople.select')?.disabled).toBe(false))
    expect(alert()).toBeNull()
    button('partyPeople.select').click()
    await wait(() => expect(heading()).toBe('saved 1'))
    expect(saves()).toEqual([
      expect.objectContaining({
        revision: 2,
        edit: expect.objectContaining({ itemId: 'lake', decision: 'train' })
      })
    ])
    // The draft of the other photo is still only a draft.
    expect(store.draft.rows[0].assessment.edit).toEqual(edit)
  })
)

it.live('blames the library, not a photo, when it changes again after a saved choice', () =>
  training({ itemId: 'ridge' }, async ({ open }) => {
    await open()
    await wait(() => expect(button('partyPeople.select')?.disabled).toBe(false))
    button('partyPeople.select').click()
    await wait(() => expect(button('partyPeople.unselect')?.disabled).toBe(false))
    calls.curate.mockRejectedValue(Object.assign(new Error('changed'), { code: 'changed' }))
    button('partyPeople.unselect').click()
    await wait(() => expect(document.body.textContent).toContain('partyPeople.saveFailed'))
    await wait(() => expect(document.querySelectorAll('[role="alert"]')).toHaveLength(2))
    for (const alert of document.querySelectorAll('[role="alert"]')) {
      expect(alert.textContent).toContain('curation.libraryChanged')
    }
    expect(heading()).toBe('saved 1')
  })
)
