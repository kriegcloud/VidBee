// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { fromPromise } from '../LegacyRejectionTest.driver.js'
import { tick, until } from './TranscriptRenderer.fixture.js'

const LINES = 200

const lines = (count = LINES) =>
  A.makeBy(count, (index) => ({
    id: `s${index}`,
    startMs: index * 1000,
    endMs: (index + 1) * 1000,
    text: `line ${index}`,
    speakerId: null,
    confidence: null,
    words: [],
    sortIndex: index
  }))

/** Mount the captions of one download. Requests wait until the test answers them. */
const mountCaptions = Effect.gen(function* () {
  vi.stubGlobal('electron', { ipcRenderer: { invoke: () => Promise.resolve(undefined) } })
  vi.stubGlobal('api', { on: () => () => {}, removeListener: () => {}, send: () => {} })
  yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()))
  const [{ TranscriptCaptionsPane }, routes, reading] = yield* fromPromise(() =>
    Promise.all([
      import('../../src/renderer/src/composition/TranscriptCaptions.js'),
      import('../../src/renderer/src/lib/transcript-routes.js'),
      import('../../src/renderer/src/store/transcript-reading.js'),
      import('../../src/renderer/src/i18n.js')
    ])
  )
  const calls = []
  const request = (kind) => (input) =>
    new Promise((resolve, reject) => {
      calls.push({ kind, input, reject, resolve })
    })
  const releaseActions = routes.bindTranscriptActions({
    deleteSegments: request('delete'),
    insertSegment: request('insert'),
    updateSegment: request('update')
  })
  const store = createStore()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      root.unmount()
      host.remove()
      releaseActions()
    })
  )
  const show = (segments) =>
    root.render(
      createElement(
        Provider,
        { store },
        createElement(TranscriptCaptionsPane, {
          collapsed: false,
          currentSegmentId: null,
          currentTimeMs: 0,
          downloadId: 'video',
          embedded: true,
          noSpeech: false,
          noSpeechDetail: '',
          onSeek: () => {},
          ready: true,
          resolveColorIndex: () => null,
          resolveSpeaker: () => '',
          running: false,
          runningLabel: '',
          segments
        })
      )
    )
  show(lines())
  const row = (id) => host.querySelector(`[data-segment-id="${id}"]`)
  const editor = () => host.querySelector('[data-testid="transcript-caption-editor"]')
  const draft = () => store.get(reading.transcriptCaptionDraftsAtom).video
  yield* until(() => row('s0') !== null, 'captions shown')
  const list = () => host.querySelector('[data-testid="transcript-captions-virtual"]').parentElement
  const menu = () => document.querySelector('[data-caption-menu]')
  return {
    calls,
    draft,
    editor,
    row,
    show,
    choose: Effect.fnUntraced(function* (id, label) {
      row(id).dispatchEvent(
        new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      )
      yield* until(() => menu() !== null, 'caption menu open')
      A.fromIterable(menu().querySelectorAll('[role="menuitem"]'))
        .find((item) => item.textContent === label)
        .click()
      yield* until(() => menu() === null, 'caption menu closed')
      yield* tick
    }),
    edit: Effect.fnUntraced(function* (id) {
      const text = A.fromIterable(row(id).querySelectorAll('button')).at(-1)
      text.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }))
      yield* until(() => row(id)?.contains(editor()) === true, 'editor open')
    }),
    hide: Effect.fnUntraced(function* () {
      root.render(null)
      yield* until(() => host.childElementCount === 0, 'captions hidden')
    }),
    pressOutside: (key) =>
      document.body.dispatchEvent(
        new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key })
      ),
    scrollTo: Effect.fnUntraced(function* (top) {
      const scroller = list()
      scroller.scrollTop = top
      scroller.dispatchEvent(new window.Event('scroll'))
      yield* until(() => row('s20') === null && row('s100') !== null, 'list scrolled')
    }),
    search: () => host.querySelector('[data-testid="transcript-search"]'),
    write: Effect.fnUntraced(function* (field, text) {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, text)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
      yield* tick
    })
  }
})

it.live('a caption that scrolls away keeps its editor, its text and the focus', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const captions = yield* mountCaptions
      yield* captions.edit('s0')
      yield* captions.write(captions.editor(), 'my long correction')
      const opened = captions.editor()
      yield* captions.scrollTo(6000)
      expect(captions.editor()).toBe(opened)
      expect(document.activeElement).toBe(opened)
      // The next line takes the focus, which saves this one.
      opened.blur()
      expect(captions.calls).toMatchObject([
        { kind: 'update', input: { segmentId: 's0', text: 'my long correction' } }
      ])
      yield* until(() => captions.draft().status === 'saving', 'saving')
      captions.calls[0].resolve({})
      yield* until(() => captions.editor() === null && captions.row('s0') === null, 'line let go')
    })
  )
)

const others = [
  ['Edit on another line', (captions) => captions.choose('s100', en.transcript.captionEdit)],
  [
    'Insert after another line',
    Effect.fnUntraced(function* (captions) {
      yield* captions.choose('s100', en.transcript.captionInsertAfter)
      captions.calls.find((call) => call.kind === 'insert')?.resolve({ segmentId: 's101' })
    })
  ],
  ['Escape', (captions) => Effect.sync(() => captions.pressOutside('Escape'))]
]

for (const [name, act] of others) {
  it.live(`${name} does not drop a text whose line scrolled away`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const captions = yield* mountCaptions
        yield* captions.edit('s0')
        yield* captions.write(captions.editor(), 'my long correction')
        yield* captions.scrollTo(6000)
        yield* act(captions)
        yield* tick
        const saved = A.filter(captions.calls, (call) => call.input.text === 'my long correction')
        expect(saved.length === 1 || captions.draft()?.text === 'my long correction').toBe(true)
      })
    )
  )

  it.live(`${name} returns to a text that waits in an editor without the focus`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const captions = yield* mountCaptions
        yield* captions.edit('s0')
        yield* captions.write(captions.editor(), 'my long correction')
        // The page closes and comes back while something else has the focus.
        yield* captions.hide()
        const elsewhere = document.createElement('button')
        document.body.append(elsewhere)
        elsewhere.focus()
        yield* Effect.addFinalizer(() => Effect.sync(() => elsewhere.remove()))
        captions.show(lines())
        yield* until(() => captions.editor() !== null, 'editor back')
        expect(document.activeElement).toBe(elsewhere)
        yield* captions.scrollTo(6000)
        yield* act(captions)
        yield* until(() => document.activeElement === captions.editor(), 'editor has the focus')
        expect(captions.row('s0').contains(captions.editor())).toBe(true)
        expect(captions.draft()).toMatchObject({ segmentId: 's0', text: 'my long correction' })
        expect(captions.calls).toEqual([])
      })
    )
  )
}

it.live('an editor that nobody typed in does not bring an old text back', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const captions = yield* mountCaptions
      yield* captions.edit('s0')
      captions.show(
        A.map(lines(), (line) => (line.id === 's0' ? { ...line, text: 'better text' } : line))
      )
      yield* tick
      captions.editor().blur()
      yield* until(() => captions.editor() === null, 'editor closed')
      expect(captions.calls).toEqual([])
      expect(captions.row('s0').textContent).toContain('better text')
    })
  )
)

it.live('a new line that a search hides does not take the focus when the search ends', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const captions = yield* mountCaptions
      yield* captions.choose('s0', en.transcript.captionInsertAfter)
      yield* until(() => captions.calls.length === 1, 'insert requested')
      const search = captions.search()
      search.focus()
      yield* captions.write(search, 'line 3')
      yield* until(() => captions.row('s0') === null, 'only the found lines')
      const [first, ...rest] = lines()
      captions.show([first, { ...first, id: 'new', text: '' }, ...rest])
      captions.calls[0].resolve({ segmentId: 'new' })
      yield* until(() => captions.draft()?.segmentId === 'new', 'new line open')
      yield* captions.write(search, '')
      yield* until(() => captions.row('new')?.contains(captions.editor()) === true, 'new line back')
      yield* tick
      expect(document.activeElement).toBe(search)
    })
  )
)

it.live('a failed text that a search hides stays, and does not take the focus later', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const captions = yield* mountCaptions
      yield* captions.edit('s0')
      yield* captions.write(captions.editor(), 'my long correction')
      const search = captions.search()
      search.focus()
      captions.calls[0].reject(new Error('disk full'))
      yield* until(() => captions.draft().status === 'failed', 'save refused')
      yield* captions.write(search, 'line 3')
      yield* until(() => captions.row('s0') === null, 'only the found lines')
      captions.pressOutside('Escape')
      yield* captions.write(search, 'line')
      yield* until(() => captions.row('s0')?.contains(captions.editor()) === true, 'line found')
      yield* tick
      expect(document.activeElement).toBe(search)
      expect(captions.draft()).toMatchObject({ status: 'failed', text: 'my long correction' })
    })
  )
)
