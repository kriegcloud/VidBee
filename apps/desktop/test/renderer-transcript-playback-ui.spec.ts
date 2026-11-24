// @vitest-environment happy-dom

import { strict as assert } from 'node:assert/strict'
import path from 'node:path'
import { beforeAll, it } from '@effect/vitest'
import * as esbuild from 'esbuild'
import { Window } from 'happy-dom'
import { createStore, Provider } from 'jotai'
import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { gitText, loadCjs, resolveGitPath } from './transcript-playback-bundle.js'

const root = process.cwd()

const installRendererWindow = (): void => {
  Object.assign(window, {
    electron: {
      ipcRenderer: {
        invoke: async () => undefined,
        on: () => ({}),
        removeListener: () => undefined
      }
    },
    api: {
      on: () => () => undefined,
      removeListener: () => undefined,
      send: () => undefined,
      getPathForFile: () => null
    }
  })
}

beforeAll(() => {
  installRendererWindow()
})

const sameTrace = (left: unknown, right: unknown): void => {
  assert.equal(JSON.stringify(left), JSON.stringify(right))
}

const reactStubs = `
  exports.createElement = (type, props, ...children) => ({
    type,
    props: { ...props, children: children.length <= 1 ? children[0] : children },
  });
  exports.Fragment = Symbol.for("react.fragment");
  exports.useState = (...args) => globalThis.__react.useState(...args);
  exports.useEffect = (...args) => globalThis.__react.useEffect(...args);
  exports.useCallback = (...args) => globalThis.__react.useCallback(...args);
  exports.useRef = (...args) => globalThis.__react.useRef(...args);
  exports.useMemo = (...args) => globalThis.__react.useMemo(...args);
  exports.useLayoutEffect = exports.useEffect;
`

const bundleHook = async (entry: string, era: 'legacy' | 'port'): Promise<string> => {
  const buildInput =
    era === 'legacy'
      ? {
          stdin: {
            contents: gitText(entry),
            resolveDir: path.join(root, path.dirname(entry)),
            sourcefile: entry,
            loader: 'ts' as const
          }
        }
      : { entryPoints: [path.join(root, entry)] }
  const built = await esbuild.build({
    absWorkingDir: root,
    ...buildInput,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hook-era',
        setup: (build) => {
          build.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'stub' }))
          build.onResolve({ filter: /^react-dom/ }, () => ({
            path: 'react-dom',
            namespace: 'stub'
          }))
          build.onResolve({ filter: /@renderer\// }, (args) => {
            if (era !== 'legacy') {
              return null
            }
            const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, '/')
            const rel = resolveGitPath(fromRel, args.path)
            return { path: rel, namespace: 'git' }
          })
          build.onResolve({ filter: /^\./ }, (args) => {
            if (era !== 'legacy') {
              return null
            }
            const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, '/')
            const rel = resolveGitPath(fromRel, args.path)
            return { path: rel, namespace: 'git' }
          })
          build.onLoad({ filter: /.*/, namespace: 'stub' }, (loadArgs) => ({
            contents:
              loadArgs.path === 'react-dom'
                ? 'exports.createRoot = () => ({ render() {}, unmount() {} })'
                : reactStubs,
            loader: 'js'
          }))
          build.onLoad({ filter: /.*/, namespace: 'git' }, (args) => ({
            contents: gitText(args.path),
            loader: 'ts',
            resolveDir: path.join(root, path.dirname(args.path))
          }))
        }
      }
    ]
  })
  const output = built.outputFiles[0]?.text
  if (output === undefined) {
    throw new Error(`no bundle for ${entry}`)
  }
  return output
}

let baseFly: Record<string, unknown>
let portFly: typeof import('../src/renderer/src/lib/transcript-playlist-fly.js')

beforeAll(async () => {
  baseFly = loadCjs(
    await bundleHook('apps/desktop/src/renderer/src/lib/transcript-playlist-fly.ts', 'legacy')
  )
  portFly = await import('../src/renderer/src/lib/transcript-playlist-fly.js')
})

it('playback lane components export stable entrypoints', async () => {
  const modules = [
    {
      mod: () => import('../src/renderer/src/components/transcript/TranscriptPlaybackStandby.js'),
      name: 'TranscriptPlaybackStandby'
    },
    {
      mod: () => import('../src/renderer/src/components/transcript/TranscriptPlaybackSlot.js'),
      name: 'TranscriptPlaybackSlot'
    },
    {
      mod: () => import('../src/renderer/src/components/transcript/TranscriptPlayerNotice.js'),
      name: 'TranscriptPlayerNotice'
    },
    {
      mod: () => import('../src/renderer/src/components/transcript/TranscriptPlaybackBarView.js'),
      name: 'TranscriptPlaybackBarView'
    },
    {
      mod: () => import('../src/renderer/src/components/transcript/TranscriptAudioEqualizer.js'),
      name: 'TranscriptAudioEqualizer'
    },
    {
      mod: () => import('../src/renderer/src/components/transcript/TranscriptPlaylistPopover.js'),
      name: 'TranscriptPlaylistPopover'
    }
  ] as const
  for (const entry of modules) {
    const loaded = (await entry.mod()) as Record<string, unknown>
    const component = loaded[entry.name]
    assert.equal(typeof component, 'function')
    createElement(component as () => null)
  }
})

it('TranscriptPlayerNotice keeps base markup behaviour', async () => {
  const { TranscriptPlayerNotice } = await import(
    '../src/renderer/src/components/transcript/TranscriptPlayerNotice.js'
  )
  const entry = 'apps/desktop/src/renderer/src/components/transcript/TranscriptPlayerNotice.tsx'
  const base = gitText(entry)
  const portSource = await bundleHook(entry, 'port')
  const element = createElement(TranscriptPlayerNotice, {
    title: 'Unable to play',
    variant: 'video'
  })
  assert.ok(base.includes('text-muted-foreground'))
  assert.ok(base.includes('font-medium'))
  assert.ok(portSource.includes('text-muted-foreground'))
  assert.equal(element.props?.title, 'Unable to play')
})

it('composition shells wire playback clients under StrictMode', async () => {
  const cueChannels: string[] = []
  const playbackMod = await import('../src/renderer/src/store/transcript-playback.js')
  const transcriptsMod = await import('../src/renderer/src/store/transcripts.js')
  const { useTranscriptPlaybackCues } = await import(
    '../src/renderer/src/hooks/use-transcript-playback-cues.js'
  )
  const { bindPlaybackCueSyncClients } = await import(
    '../src/renderer/src/store/transcript-playback-cues.clients.js'
  )
  bindPlaybackCueSyncClients({
    getPlaybackCues: async (downloadTaskId) => {
      cueChannels.push(downloadTaskId)
      return null
    }
  })
  const store = createStore()
  store.set(playbackMod.playbackSessionAtom, {
    downloadId: 'task-a',
    started: true,
    playWhenReady: false,
    seekTo: null,
    filePath: '/clip.mkv',
    isAudio: false,
    subtitle: null,
    thumbnail: null,
    title: 'Clip'
  })
  store.set(playbackMod.playbackClockAtom, { currentTime: 0, duration: 120, playing: false })
  store.set(transcriptsMod.transcriptMapAtom, {
    'task-a': {
      downloadTaskId: 'task-a',
      sourceKind: 'asr',
      record: {
        id: 't1',
        sourceKind: 'asr',
        language: null,
        updatedAt: 1,
        segmentsLoaded: false
      }
    }
  })
  const Probe = () => {
    useTranscriptPlaybackCues()
    return null
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = createRoot(host)
  reactRoot.render(
    createElement(Provider, { store }, createElement(StrictMode, null, createElement(Probe)))
  )
  await new Promise((resolve) => setTimeout(resolve, 20))
  reactRoot.unmount()
  host.remove()
  assert.ok(cueChannels.includes('task-a'))
})

it('share capture main entry does not bind transcript clients at import', async () => {
  const { releaseTranscriptMediaPlayerClients, transcriptMediaPlayerClients } = await import(
    '../src/renderer/src/hooks/use-transcript-media-player.js'
  )
  releaseTranscriptMediaPlayerClients()
  await import('../src/renderer/src/pages/ShareCapture.js')
  assert.equal(transcriptMediaPlayerClients(), undefined)
})

it('playlist fly DOM animation matches base under StrictMode', () => {
  const window = new Window()
  const document = window.document
  const globals = {
    document,
    window,
    HTMLElement: window.HTMLElement,
    requestAnimationFrame: (fn: () => void) => {
      fn()
      return 1
    },
    cancelAnimationFrame: () => undefined,
    getComputedStyle: () => ({ opacity: '1', transform: 'none' })
  }
  for (const [key, value] of Object.entries(globals)) {
    ;(globalThis as Record<string, unknown>)[key] = value
  }

  const runEra = (era: 'legacy' | 'port') => {
    const target = document.createElement('button')
    target.className = 'playlist-target'
    document.body.appendChild(target)
    const mod =
      era === 'legacy'
        ? baseFly
        : {
            resetPlaylistFlyForTests: portFly.resetPlaylistFlyForTests,
            setPlaylistFlyTarget: portFly.setPlaylistFlyTarget,
            flyCoverToPlaylistButton: portFly.flyCoverToPlaylistButton
          }
    ;(mod.resetPlaylistFlyForTests as () => void)()
    const clips = document.querySelectorAll('.transcript-playlist-fly').length
    ;(mod.setPlaylistFlyTarget as (el: HTMLElement) => void)(target)
    ;(mod.flyCoverToPlaylistButton as (req: unknown) => void)({
      from: { left: 0, top: 0, width: 80, height: 80 },
      src: 'vidbee://thumb'
    })
    const afterFirst = document.querySelectorAll('.transcript-playlist-fly').length
    ;(mod.setPlaylistFlyTarget as (el: HTMLElement) => void)(null)
    ;(mod.flyCoverToPlaylistButton as (req: unknown) => void)({
      from: { left: 0, top: 0, width: 80, height: 80 },
      src: 'vidbee://thumb'
    })
    const pending = document.querySelectorAll('.transcript-playlist-fly').length
    ;(mod.resetPlaylistFlyForTests as () => void)()
    document.body.innerHTML = ''
    return { clips, afterFirst, pending }
  }

  sameTrace(runEra('legacy'), runEra('port'))
})

it('media client shell wires production IPC at the hook boundary', async () => {
  const ipcTrace: string[] = []
  vi.resetModules()
  Object.assign(window, {
    electron: {
      ipcRenderer: {
        invoke: async (channel: string) => {
          ipcTrace.push(channel)
          if (channel === 'player.attach') {
            return { playablePath: '/ipc-prepared.mp4', reason: null }
          }
          return undefined
        },
        on: () => ({}),
        removeListener: () => undefined
      }
    },
    api: {
      on: () => () => undefined,
      removeListener: () => undefined,
      send: () => undefined,
      getPathForFile: () => null
    }
  })

  const {
    bindTranscriptMediaPlayerClientsFromIpc,
    releaseTranscriptMediaPlayerClients,
    useTranscriptMediaPlayer
  } = await import('../src/renderer/src/hooks/transcript-media-player-clients.js')
  releaseTranscriptMediaPlayerClients()
  bindTranscriptMediaPlayerClientsFromIpc()
  const { transcriptMediaPlayerClients } = await import(
    '../src/renderer/src/hooks/use-transcript-media-player.js'
  )
  await transcriptMediaPlayerClients()?.prepare('/clip.mkv')

  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = createRoot(host)
  reactRoot.render(
    createElement(
      StrictMode,
      null,
      createElement(() => {
        useTranscriptMediaPlayer({ filePath: '/clip.mkv' })
        return null
      })
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 30))
  reactRoot.unmount()
  host.remove()

  assert.ok(ipcTrace.includes('player.attach'))
  assert.ok(ipcTrace.filter((channel) => channel === 'player.detach').length >= 1)
})

it('media and position composition hooks bind on call site', async () => {
  const { bindTranscriptPlaybackPositionClients } = await import(
    '../src/renderer/src/hooks/transcript-playback-position.clients.js'
  )
  const {
    bindTranscriptMediaPlayerClients,
    releaseTranscriptMediaPlayerClients,
    transcriptMediaPlayerClients
  } = await import('../src/renderer/src/hooks/use-transcript-media-player.js')
  const { transcriptPlaybackPositionRuntime } = await import(
    '../src/renderer/src/hooks/transcript-playback-position.runtime.js'
  )
  releaseTranscriptMediaPlayerClients()
  assert.equal(transcriptMediaPlayerClients(), undefined)
  bindTranscriptMediaPlayerClients({
    prepare: async () => ({ error: null, playablePath: '/x' }),
    detach: async () => undefined
  })
  bindTranscriptPlaybackPositionClients()
  assert.notEqual(transcriptMediaPlayerClients(), undefined)
  assert.notEqual(transcriptPlaybackPositionRuntime(), undefined)
})
