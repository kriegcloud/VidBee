// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import { createStore, Provider } from 'jotai'
import { act, createElement, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

/** Ten seconds per line, one word per second. */
const segments = A.makeBy(12, (line) => ({
  id: `s${line}`,
  startMs: line * 10_000,
  endMs: (line + 1) * 10_000,
  text: A.makeBy(10, (word) => `w${line}-${word}`).join(' '),
  speakerId: 'a',
  confidence: null,
  sortIndex: line,
  words: A.makeBy(10, (word) => ({
    startMs: line * 10_000 + word * 1000,
    endMs: line * 10_000 + (word + 1) * 1000,
    text: `${word ? ' ' : ''}w${line}-${word}`
  }))
}))

const snapshot = {
  listState: 'completed',
  sourceKind: 'asr',
  sources: [
    { key: 'asr', kind: 'asr', selected: true },
    {
      key: 'en',
      kind: 'captions',
      language: 'en',
      languageCode: 'en',
      auto: false,
      selected: false
    }
  ],
  record: {
    id: 'record',
    speakers: [{ id: 'a', speakerKey: 'a', displayName: 'A', sortIndex: 0 }],
    segments
  }
}

it.live(
  'a clock tick inside one caption line moves only the word, the playhead and the scroll',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const renders = { page: 0, captions: 0, rows: 0 }
        const reset = () => Object.assign(renders, { page: 0, captions: 0, rows: 0 })
        const follow = vi.fn()
        const setTitleBar = vi.fn()
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
        vi.stubGlobal('electron', {
          ipcRenderer: {
            invoke: () => Promise.resolve(null),
            on: () => {},
            removeListener: () => {}
          }
        })
        vi.doMock('@renderer/hooks/use-transcript-viewport', () => {
          const viewport = {
            snapshot,
            partials: [],
            holdingAsrIdle: false,
            setHoldingAsrIdle: () => {},
            applyLoaded: () => {},
            invalidateDetail: () => {}
          }
          return { useTranscriptViewport: () => viewport }
        })
        vi.doMock('@renderer/composition/TranscriptConversation', () => ({
          useTranscriptConversation: () => {
            renders.page++
            return { activePrompt: null, tabs: null, history: null, onTranslate: () => {} }
          }
        }))
        vi.doMock('@renderer/components/settings/asr-family-icon', () => ({
          AsrFamilyIcon: () => null
        }))
        vi.doMock('@renderer/composition/TranscriptCaptions', async (importOriginal) => {
          const { TranscriptCaptionsPane } = await importOriginal()
          return {
            TranscriptCaptionsPane: (props) => {
              renders.captions++
              const { resolveSpeaker } = props
              // Each row resolves its speaker once per render.
              const counted = useCallback(
                (id) => {
                  renders.rows++
                  return resolveSpeaker(id)
                },
                [resolveSpeaker]
              )
              return createElement(TranscriptCaptionsPane, { ...props, resolveSpeaker: counted })
            }
          }
        })
        vi.doMock('@renderer/lib/TranscriptFollow.model', async (importOriginal) => {
          const original = await importOriginal()
          return {
            ...original,
            needsFollowScroll: (...input) => {
              follow('check')
              return original.needsFollowScroll(...input)
            },
            isSeekJump: (...input) => {
              follow('time')
              return original.isSeekJump(...input)
            }
          }
        })
        const store = createStore()
        const host = window.document.createElement('div')
        window.document.body.append(host)
        const root = createRoot(host)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            act(() => root.unmount())
            host.remove()
            vi.doUnmock('@renderer/hooks/use-transcript-viewport')
            vi.doUnmock('@renderer/composition/TranscriptConversation')
            vi.doUnmock('@renderer/components/settings/asr-family-icon')
            vi.doUnmock('@renderer/composition/TranscriptCaptions')
            vi.doUnmock('@renderer/lib/TranscriptFollow.model')
            vi.unstubAllGlobals()
          })
        )
        const [router, page, playback, chrome] = yield* fromPromise(() =>
          Promise.all([
            import('@tanstack/react-router'),
            import('../../src/renderer/src/composition/TranscriptRoute.js'),
            import('../../src/renderer/src/store/transcript-playback.js'),
            import('../../src/renderer/src/desktop-chrome.js'),
            import('../../src/renderer/src/i18n.js')
          ])
        )
        const top = router.createRootRoute({ component: router.Outlet })
        const route = router.createRoute({
          getParentRoute: () => top,
          path: '/downloads/$downloadId/transcript',
          validateSearch: () => ({}),
          component: page.TranscriptRoute
        })
        const app = router.createRouter({
          routeTree: top.addChildren([route]),
          history: router.createMemoryHistory({ initialEntries: ['/downloads/a/transcript'] })
        })
        const at = (currentTime) =>
          act(() =>
            store.set(playback.playbackClockAtom, { currentTime, duration: 120, playing: true })
          )
        const word = () =>
          host.querySelector('[data-testid="transcript-follow-token"]')?.textContent
        const line = () =>
          host
            .querySelector('[data-segment-id][aria-current="true"]')
            ?.getAttribute('data-segment-id')
        const track = () =>
          host.querySelector('[data-testid="transcript-speakers"] li button + button')
        yield* fromPromise(() =>
          act(async () => {
            root.render(
              createElement(
                Provider,
                { store },
                createElement(
                  chrome.DesktopChromeContext.Provider,
                  { value: { setTitleBar } },
                  createElement(router.RouterProvider, { router: app })
                )
              )
            )
            await app.load()
          })
        )
        act(() =>
          store.set(playback.playbackSessionAtom, {
            downloadId: 'a',
            filePath: '/media/a.mp4',
            isAudio: false,
            started: true,
            subtitle: null,
            thumbnail: null,
            title: 'A'
          })
        )
        at(0)
        expect([line(), word()]).toEqual(['s0', 'w0-0'])

        reset()
        follow.mockClear()
        at(0.25)
        at(0.5)
        expect(renders).toEqual({ page: 0, captions: 2, rows: 0 })
        expect(follow.mock.calls.filter(([kind]) => kind === 'time')).toHaveLength(2)

        reset()
        at(3.1)
        expect(word()).toBe('w0-3')
        expect(renders).toMatchObject({ page: 0, rows: 1 })
        expect(track()?.getAttribute('aria-label')).toContain('0:03')
        expect(track()?.lastElementChild?.getAttribute('style')).toContain('2.58')

        reset()
        expect(setTitleBar).toHaveBeenCalled()
        setTitleBar.mockClear()
        at(10)
        expect([line(), word()]).toEqual(['s1', 'w1-0'])
        expect(renders).toMatchObject({ page: 1, rows: 2 })
        expect(setTitleBar).not.toHaveBeenCalled()

        act(() =>
          store.set(playback.playbackSessionAtom, (session) => ({ ...session, downloadId: 'b' }))
        )
        expect([line(), word()]).toEqual(['s0', 'w0-0'])
      })
    )
)
