// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, it } from '@effect/vitest'
import de from '@videojs/react/i18n/locales/de'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import { createInstance } from 'i18next'
import { createStore, Provider } from 'jotai'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { TranscriptPlaybackBarView } from '../../src/renderer/src/components/transcript/TranscriptPlaybackBarView.js'
import { TranscriptPlaybackHost } from '../../src/renderer/src/components/transcript/TranscriptPlaybackHost.js'
import { TranscriptPlaybackSlot } from '../../src/renderer/src/components/transcript/TranscriptPlaybackSlot.js'
import { TranscriptVideoJsPlayer } from '../../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.js'
import {
  playbackFailedAtom,
  playbackSessionAtom,
  takePlaybackSessionAtom
} from '../../src/renderer/src/store/transcript-playback.js'
import { playbackPlaylistAtom } from '../../src/renderer/src/store/transcript-playlist.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

vi.hoisted(() => {
  // Every file can be played as it is.
  const invoke = async (channel, input) =>
    channel === 'player.attach' ? { playablePath: input.filePath } : undefined
  Object.assign(window, {
    electron: { ipcRenderer: { invoke, on: () => ({}), removeListener() {} } }
  })
})
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const player = en.transcript.player
const noop = () => undefined
const resolve = createRequire(import.meta.url).resolve
const css = (file) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
// The library puts a help link inside the media element for browsers without media support.
const controls = (host) =>
  [...host.querySelectorAll('button, a, input, [tabindex]')].filter(
    (node) => !node.closest('video, audio')
  )
const names = (text, pattern) => HashSet.fromIterable(text.match(pattern) ?? [])

it('overrides only classes and variables that the installed player package has', () => {
  const installed = ['video', 'audio']
    .map((preset) => css(resolve(`@videojs/react/${preset}/skin.css`)))
    .join('\n')
  for (const pattern of [
    /\.(?:media|video|audio)-[a-z0-9-]+(?![a-z0-9-])/g,
    /--media-[a-z0-9-]+(?![a-z0-9-])/g
  ]) {
    const known = names(installed, pattern)
    const used = names(
      css(resolve('../../src/renderer/src/components/transcript/transcript-player.css')),
      pattern
    )
    expect(HashSet.size(used)).toBeGreaterThan(4)
    expect([...HashSet.difference(used, known)]).toEqual([])
  }
})

const mounted = (check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          act(() => root.unmount())
          host.remove()
        })
      )
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        const render = (component, props) =>
          act(async () =>
            root.render(createElement(I18nextProvider, { i18n }, createElement(component, props)))
          )
        await check({ host, render })
      })
    })
  )

const media = {
  captionsSrc: null,
  isAudio: false,
  onSeekReady: noop,
  onTime: noop,
  src: '/clip.mp4',
  title: 'Talk'
}

for (const isAudio of [false, true]) {
  it.live(
    `keeps the ${isAudio ? 'audio' : 'video'} element and drops the controls in the mini preview`,
    () =>
      mounted(async ({ host, render }) => {
        const tag = isAudio ? 'audio' : 'video'
        await render(TranscriptVideoJsPlayer, { ...media, isAudio })
        const element = host.querySelector(tag)
        expect(controls(host).length).toBeGreaterThan(0)
        await render(TranscriptVideoJsPlayer, { ...media, isAudio, chrome: 'mini' })
        expect(host.querySelector(tag)).toBe(element)
        expect(controls(host)).toEqual([])
        await render(TranscriptVideoJsPlayer, { ...media, isAudio })
        expect(host.querySelector(tag)).toBe(element)
        expect(controls(host).length).toBeGreaterThan(0)
      })
  )
}

it.live('names the player controls in the language of the document', () =>
  mounted(async ({ host, render }) => {
    const { documentElement } = document
    const { lang } = documentElement
    const labels = () => controls(host).map((node) => node.getAttribute('aria-label'))
    try {
      documentElement.lang = 'en'
      await render(TranscriptVideoJsPlayer, media)
      const element = host.querySelector('video')
      expect(labels()).toContain('Play')
      documentElement.lang = 'de'
      await vi.waitFor(async () => {
        await act(async () => undefined)
        expect(labels()).toContain(de.buttons.play)
      })
      expect(labels()).not.toContain('Play')
      // Another language must not restart what is playing.
      expect(host.querySelector('video')).toBe(element)
    } finally {
      documentElement.lang = lang
    }
  })
)

it.live('reports a source that cannot load, and recovers on Try again', () =>
  mounted(async ({ host, render }) => {
    const onPlaybackFailed = vi.fn()
    await render(TranscriptVideoJsPlayer, { ...media, onPlaybackFailed })
    expect(onPlaybackFailed).toHaveBeenLastCalledWith(false)
    await act(async () => host.querySelector('source').dispatchEvent(new Event('error')))
    expect(onPlaybackFailed).toHaveBeenLastCalledWith(true)
    expect(host.textContent).toContain(player.failedTitle)
    // Without captions there is no transcript to read instead.
    expect(host.textContent).not.toContain(player.failedDetail)
    await render(TranscriptVideoJsPlayer, { ...media, captionsSrc: 'blob:a', onPlaybackFailed })
    expect(host.textContent).toContain(player.failedDetail)
    const retry = [...host.querySelectorAll('button')].find(
      (node) => node.textContent.trim() === player.retry
    )
    await act(async () => retry.click())
    expect(onPlaybackFailed).toHaveBeenLastCalledWith(false)
    expect(host.textContent).not.toContain(player.failedTitle)
  })
)

const bar = {
  closeLabel: player.close,
  currentLine: 'A spoken line',
  currentTime: 58,
  duration: 125,
  isAudio: true,
  onClose: noop,
  onOpen: noop,
  onSeek: noop,
  onToggle: noop,
  playing: false,
  thumbnail: null,
  title: 'Talk'
}

it.live('says that a file cannot be played, with a way to the item and a way to close', () =>
  mounted(async ({ host, render }) => {
    const onClose = vi.fn()
    const onOpen = vi.fn()
    const at = (id) => host.querySelector(`[data-testid="transcript-playback-bar-${id}"]`)
    await render(TranscriptPlaybackBarView, bar)
    expect(at('close')).toBeNull()
    await render(TranscriptPlaybackBarView, {
      ...bar,
      currentLine: null,
      failed: true,
      onClose,
      onOpen
    })
    expect(host.querySelector('[role="alert"]').textContent).toBe(player.failedAudioTitle)
    expect(host.textContent).toContain('Talk')
    expect(host.textContent).not.toContain(player.nowPlaying)
    expect(host.textContent).not.toMatch(/0:00 \/ 0:00$/)
    expect(at('toggle').disabled).toBe(true)
    expect(at('seek').disabled).toBe(true)
    host.querySelector('[role="alert"]').closest('button').click()
    expect(onOpen).toHaveBeenCalledOnce()
    at('close').click()
    expect(onClose).toHaveBeenCalledOnce()
  })
)

it.live('seeks five seconds with an arrow key and reads the formatted time', () =>
  mounted(async ({ host, render }) => {
    const onSeek = vi.fn()
    const seek = () => host.querySelector('[data-testid="transcript-playback-bar-seek"]')
    const press = (key) =>
      seek().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }))
    await render(TranscriptPlaybackBarView, { ...bar, onSeek })
    expect(seek().getAttribute('aria-valuetext')).toBe('0:58 / 2:05')
    expect(press('ArrowRight')).toBe(false)
    expect(press('ArrowDown')).toBe(false)
    expect(press('Tab')).toBe(true)
    await render(TranscriptPlaybackBarView, { ...bar, currentTime: 123, onSeek })
    press('ArrowUp')
    await render(TranscriptPlaybackBarView, { ...bar, currentTime: 2, onSeek })
    press('ArrowLeft')
    expect(onSeek.mock.calls).toEqual([[63], [53], [125], [0]])
  })
)

for (const onPage of [true, false]) {
  it.live(
    onPage
      ? 'keeps a clip that has ended on its own page, ready to play again'
      : 'closes the player when a clip ends away from its page',
    () =>
      mounted(async ({ host, render }) => {
        localStorage.clear()
        const store = createStore()
        store.set(playbackPlaylistAtom, [])
        store.set(takePlaybackSessionAtom, {
          downloadId: 'a',
          filePath: '/saved/a.mp4',
          isAudio: false,
          subtitle: null,
          thumbnail: null,
          title: 'a'
        })
        const Screen = () =>
          createElement(
            Provider,
            { store },
            createElement(TranscriptPlaybackHost),
            createElement(TranscriptPlaybackSlot, { slot: onPage ? 'page' : 'bar' })
          )
        await render(Screen)
        const video = () => host.querySelector('video')
        const element = video()
        expect(element).not.toBeNull()
        const send = (type) => act(async () => element.dispatchEvent(new Event(type)))
        // The second round shows that a repeat also ends well.
        for (const _round of onPage ? [1, 2] : [1]) {
          await send('play')
          expect(store.get(playbackSessionAtom)).toMatchObject({ downloadId: 'a', started: true })
          expect(store.get(playbackPlaylistAtom)).toEqual(['a'])
          await send('ended')
          expect(store.get(playbackPlaylistAtom)).toEqual([])
          if (onPage) {
            expect(video()).toBe(element)
            // Not started: leaving the page drops the session, and no bar follows the user.
            expect(store.get(playbackSessionAtom)).toMatchObject({
              downloadId: 'a',
              started: false
            })
          } else {
            expect(video()).toBeNull()
            expect(store.get(playbackSessionAtom)).toBeNull()
          }
        }
      })
  )
}

it.live('says for every clip whose file is gone that it cannot be played', () =>
  mounted(async ({ render }) => {
    localStorage.clear()
    const store = createStore()
    const open = (downloadId, filePath) =>
      act(async () =>
        store.set(takePlaybackSessionAtom, {
          downloadId,
          filePath,
          isAudio: false,
          subtitle: null,
          thumbnail: null,
          title: downloadId
        })
      )
    const Screen = () => createElement(Provider, { store }, createElement(TranscriptPlaybackHost))
    await render(Screen)
    expect(store.get(playbackFailedAtom)).toBe(false)
    await open('a', null)
    expect(store.get(playbackFailedAtom)).toBe(true)
    await open('b', null)
    expect(store.get(playbackFailedAtom)).toBe(true)
    await open('c', '/saved/c.mp4')
    expect(store.get(playbackFailedAtom)).toBe(false)
  })
)
