// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createStore, Provider } from 'jotai'
import { act, createElement, Profiler } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { announceVideoPlaying } from '../../src/renderer/src/lib/video-playing.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const record = (id, entryType = 'history', extra = {}) => [
  `${entryType}:${id}`,
  {
    id,
    entryType,
    status: 'completed',
    title: id,
    url: `https://example.test/${id}`,
    type: 'video',
    filePath: `/media/${id}.mp4`,
    ...extra
  }
]

/** Load the real stores and components with a stand-in for the video element. */
const setup = Effect.gen(function* () {
  const player = { props: null, seek: vi.fn() }
  const commands = []
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('electron', {
    ipcRenderer: { invoke: () => Promise.resolve(null), on: () => {}, removeListener: () => {} }
  })
  vi.stubGlobal('api', {
    on: (channel, listener) => {
      if (channel === 'playback:icon-menu') {
        commands.push(listener)
      }
      return () => {}
    },
    removeListener: () => {}
  })
  vi.doMock('@renderer/components/transcript/TranscriptVideoJsPlayer', () => ({
    TranscriptVideoJsPlayer: (props) => {
      player.props = props
      return null
    }
  }))
  vi.doMock('@renderer/hooks/transcript-media-player-clients', () => ({
    useTranscriptMediaPlayer: ({ filePath }) => ({
      error: null,
      playablePath: filePath,
      retry: () => {}
    })
  }))
  vi.doMock('@renderer/hooks/transcript-playback-position.clients', () => {
    const position = { getStartAt: () => 30, persistTime: () => {} }
    return { useTranscriptPlaybackPosition: () => position }
  })
  vi.doMock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }))
  const store = createStore()
  const host = window.document.createElement('div')
  window.document.body.append(host)
  const root = createRoot(host)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      act(() => root.unmount())
      host.remove()
      vi.useRealTimers()
      vi.doUnmock('@renderer/components/transcript/TranscriptVideoJsPlayer')
      vi.doUnmock('@renderer/hooks/transcript-media-player-clients')
      vi.doUnmock('@renderer/hooks/transcript-playback-position.clients')
      vi.doUnmock('@tanstack/react-router')
      vi.unstubAllGlobals()
      vi.resetModules()
    })
  )
  const [hostPart, popover, menu, active, playback, playlist, downloads, transcripts] =
    yield* fromPromise(() =>
      Promise.all([
        import('../../src/renderer/src/components/transcript/TranscriptPlaybackHost.js'),
        import('../../src/renderer/src/components/transcript/TranscriptPlaylistPopover.js'),
        import('../../src/renderer/src/hooks/use-app-icon-playback-menu.js'),
        import('../../src/renderer/src/store/active-transcripts.js'),
        import('../../src/renderer/src/store/transcript-playback.js'),
        import('../../src/renderer/src/store/transcript-playlist.js'),
        import('../../src/renderer/src/store/downloads.js'),
        import('../../src/renderer/src/store/transcript-map.atom.js'),
        import('../../src/renderer/src/i18n.js')
      ])
    )
  const commits = {}
  const show = (parts) =>
    act(() =>
      root.render(
        createElement(
          Provider,
          { store },
          Object.entries(parts).map(([id, part]) =>
            createElement(
              Profiler,
              {
                id,
                key: id,
                onRender: () => {
                  commits[id] = (commits[id] ?? 0) + 1
                }
              },
              createElement(part)
            )
          )
        )
      )
    )
  const setRecords = (...entries) =>
    act(() => store.set(downloads.downloadRecordsAtom, new Map(entries)))
  const session = () => store.get(playback.playbackSessionAtom)
  return {
    active,
    commands,
    commits,
    hostPart,
    menu,
    playback,
    player,
    playlist,
    popover,
    session,
    setRecords,
    show,
    store,
    transcripts
  }
})

it.live('the restore timer runs only until the saved position is reached', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const app = yield* setup
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      app.store.set(app.playlist.playbackPlaylistAtom, ['a', 'b'])
      app.show({ host: app.hostPart.TranscriptPlaybackHost })
      expect(app.session()).toBeNull()
      expect(vi.getTimerCount()).toBe(0)

      // The library arrives after the first render and still restores the first item.
      app.setRecords(record('a'), record('b'))
      expect(app.session()).toMatchObject({ downloadId: 'a', filePath: '/media/a.mp4' })
      expect(vi.getTimerCount()).toBe(1)

      act(() => app.player.props.onSeekReady(app.player.seek))
      act(() => app.player.props.onTime(0, 120))
      app.player.seek.mockClear()
      vi.advanceTimersByTime(250)
      expect(app.player.seek.mock.calls).toEqual([[30]])
      act(() => app.player.props.onTime(30, 120))
      vi.advanceTimersByTime(250)
      expect(vi.getTimerCount()).toBe(0)

      // A second item owes its own restore.
      act(() =>
        app.store.set(app.playback.takePlaybackSessionAtom, {
          downloadId: 'b',
          filePath: '/media/b.mp4',
          isAudio: false,
          subtitle: null,
          thumbnail: null,
          title: 'b'
        })
      )
      expect(vi.getTimerCount()).toBe(1)
      act(() => app.player.props.onSeekReady(app.player.seek))
      app.player.seek.mockClear()
      act(() => app.player.props.onTime(0, 90))
      expect(app.player.seek).toHaveBeenCalledWith(30)
    })
  )
)

it.live('changes of other downloads and transcripts do not render the player parts', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const app = yield* setup
      app.store.set(app.playlist.playbackPlaylistAtom, ['a', 'b'])
      const Layout = () => {
        app.menu.useAppIconPlaybackMenu()
        return null
      }
      app.show({
        host: app.hostPart.TranscriptPlaybackHost,
        popover: app.popover.TranscriptPlaylistPopover,
        layout: Layout
      })
      const a = record('a')
      const b = record('b')
      app.setRecords(a, b)
      const settled = { ...app.commits }

      for (const progress of [1, 2, 3]) {
        app.setRecords(a, b, record('c', 'active', { progress }))
        act(() =>
          app.store.set(app.transcripts.transcriptMapAtom, {
            c: { listState: 'running', progress }
          })
        )
      }
      expect(app.commits).toEqual(settled)

      // The next item is still followed, as a running and as a finished download.
      const next = record('b', 'active', { title: 'renamed' })
      app.setRecords(a, next)
      expect(app.commits.host).toBe(settled.host + 1)
      expect(app.commits.layout).toBe(settled.layout)

      // Both forms of one download: the first in the map wins, as before.
      app.setRecords(a, next, b)
      expect(app.commits.host).toBe(settled.host + 1)

      // The menu reads the library when the command arrives.
      act(() => app.store.set(app.playlist.playbackPlaylistAtom, ['a', 'late']))
      app.setRecords(a, record('late'))
      act(() => {
        for (const run of app.commands) {
          run('next')
        }
      })
      expect(app.session()).toMatchObject({ downloadId: 'late', filePath: '/media/late.mp4' })
    })
  )
)

it.live('a video that starts in its own window pauses all sound of the main window', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const app = yield* setup
      app.show({ host: app.hostPart.TranscriptPlaybackHost })
      act(() =>
        app.store.set(app.playback.takePlaybackSessionAtom, {
          downloadId: 'a',
          filePath: '/media/a.mp4',
          isAudio: false,
          subtitle: null,
          thumbnail: null,
          title: 'a'
        })
      )
      // The recording is still being prepared, and an answer of the agent plays a clip.
      expect(app.session()).toMatchObject({ playWhenReady: true })
      const sounds = ['audio', 'video'].map((kind) => window.document.createElement(kind))
      window.document.body.append(...sounds)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const sound of sounds) {
            sound.remove()
          }
        })
      )
      const play = () => Promise.all(sounds.map((sound) => sound.play()))
      const paused = () => sounds.map((sound) => sound.paused)
      yield* fromPromise(play)
      expect(paused()).toEqual([false, false])

      act(() => announceVideoPlaying())
      yield* fromPromise(() => act(() => vi.waitFor(() => expect(paused()).toEqual([true, true]))))
      expect(app.session()).toMatchObject({ downloadId: 'a', playWhenReady: false })

      // It can be played again next to the video.
      yield* fromPromise(play)
      expect(paused()).toEqual([false, false])
    })
  )
)

it.live('transcript progress does not tell the layout that something changed', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { active, store, transcripts } = yield* setup
      const changed = vi.fn()
      const stop = store.sub(active.hasActiveTranscriptsAtom, changed)
      const set = (listState, progress) =>
        store.set(transcripts.transcriptMapAtom, { a: { listState, progress } })
      expect(store.get(active.hasActiveTranscriptsAtom)).toBe(false)
      set('running', 1)
      expect(store.get(active.hasActiveTranscriptsAtom)).toBe(true)
      expect(changed).toHaveBeenCalledTimes(1)
      set('running', 2)
      set('running', 3)
      expect(changed).toHaveBeenCalledTimes(1)
      set('completed', 100)
      expect(store.get(active.hasActiveTranscriptsAtom)).toBe(false)
      expect(changed).toHaveBeenCalledTimes(2)
      stop()
    })
  )
)
