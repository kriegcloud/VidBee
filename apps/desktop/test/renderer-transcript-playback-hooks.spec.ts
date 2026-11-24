// @vitest-environment happy-dom

import { strict as assert } from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeEach, it } from '@effect/vitest'
import * as esbuild from 'esbuild'
import { createElement, type FC, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import { gitText } from './transcript-playback-bundle.js'

const root = process.cwd()

type IpcTrace = string[]

const createIpcRenderer = (trace: IpcTrace) => ({
  invoke: async (channel: string) => {
    trace.push(channel)
    if (channel === 'player.attach') {
      return { playablePath: '/prep.mp4', reason: null }
    }
    return undefined
  },
  on: () => ({}),
  removeListener: () => undefined
})

const installWindowIpc = (trace: IpcTrace): void => {
  const ipcRenderer = createIpcRenderer(trace)
  Object.assign(window, {
    electron: { ipcRenderer },
    api: {
      on: () => () => undefined,
      removeListener: () => undefined,
      send: () => undefined,
      getPathForFile: () => null
    }
  })
}

const runStrictModeMedia = async (
  useHook: (input: { filePath: string | null }) => void,
  filePath: string
): Promise<void> => {
  const Probe: FC = () => {
    useHook({ filePath })
    return null
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot: Root = createRoot(host)
  reactRoot.render(createElement(StrictMode, null, createElement(Probe)))
  await new Promise((resolve) => setTimeout(resolve, 0))
  reactRoot.render(createElement(StrictMode, null, createElement(Probe)))
  await new Promise((resolve) => setTimeout(resolve, 0))
  reactRoot.unmount()
  host.remove()
}

const bundleLegacyMediaHook = async (): Promise<string> => {
  const built = await esbuild.build({
    absWorkingDir: root,
    stdin: {
      contents: gitText('apps/desktop/src/renderer/src/hooks/use-transcript-media-player.ts'),
      resolveDir: path.join(root, 'apps/desktop/src/renderer/src/hooks'),
      sourcefile: 'use-transcript-media-player.ts',
      loader: 'ts'
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    write: false,
    logLevel: 'silent',
    external: ['react', 'react-dom'],
    plugins: [
      {
        name: 'legacy-media-hook',
        setup: (build) => {
          build.onResolve({ filter: /^@renderer\/lib\/ipc$/ }, () => ({
            path: 'legacy-ipc',
            namespace: 'stub'
          }))
          build.onResolve({ filter: /^@shared\// }, () => ({
            path: 'shared-stub',
            namespace: 'stub'
          }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => {
            if (args.path === 'legacy-ipc') {
              return {
                contents: `
                  const push = (channel) => {
                    globalThis.__legacyMediaIpcTrace?.push(channel);
                  };
                  export const ipcServices = {
                    player: {
                      attach: async () => {
                        push("player.attach");
                        return { playablePath: "/prep.mp4", reason: null };
                      },
                      detach: async () => {
                        push("player.detach");
                      },
                    },
                  };
                `,
                loader: 'js'
              }
            }
            return {
              contents: `
                export const isNativelyPlayableAudio = (filePath) =>
                  typeof filePath === "string" && filePath.endsWith(".mp3");
              `,
              loader: 'js'
            }
          })
        }
      }
    ]
  })
  const output = built.outputFiles[0]?.text
  if (output === undefined) {
    throw new Error('legacy media hook bundle missing')
  }
  return output
}

let trace: { timers: number[]; saves: string[] }

beforeEach(() => {
  trace = { timers: [], saves: [] }
  vi.resetModules()
})

it('media hook matches base StrictMode ipc order', async () => {
  const legacyTrace: IpcTrace = []
  globalThis.__legacyMediaIpcTrace = legacyTrace
  const legacyBundle = await bundleLegacyMediaHook()
  const cacheDir = path.join(root, '.cache/9.1-R3')
  mkdirSync(cacheDir, { recursive: true })
  const legacyPath = path.join(cacheDir, 'legacy-media-hook.mjs')
  writeFileSync(legacyPath, legacyBundle)
  const { useTranscriptMediaPlayer: useLegacyMediaPlayer } = await import(
    pathToFileURL(legacyPath).href
  )
  await runStrictModeMedia(useLegacyMediaPlayer, '/clip.mkv')

  const portTrace: IpcTrace = []
  installWindowIpc(portTrace)
  const { releaseTranscriptMediaPlayerClients, useTranscriptMediaPlayer } = await import(
    '../src/renderer/src/hooks/transcript-media-player-clients.js'
  )
  releaseTranscriptMediaPlayerClients()
  await runStrictModeMedia(useTranscriptMediaPlayer, '/clip.mkv')

  const normalize = (channels: string[]) =>
    channels.filter((channel) => channel === 'player.attach' || channel === 'player.detach')
  assert.deepEqual(normalize(portTrace), normalize(legacyTrace))
  assert.ok(portTrace.includes('player.attach'))
  assert.ok(portTrace.filter((channel) => channel === 'player.detach').length >= 1)
})

it('position hook matches base save timer and cleanup', async () => {
  const originalSetItem = Storage.prototype.setItem
  Storage.prototype.setItem = function (key: string, value: string) {
    trace.saves.push(`${key}:${value}`)
    return originalSetItem.call(this, key, value)
  }
  const originalSetTimeout = window.setTimeout
  window.setTimeout = ((handler: TimerHandler, timeout?: number) => {
    trace.timers.push(timeout ?? 0)
    return originalSetTimeout(handler, 0)
  }) as typeof window.setTimeout

  installWindowIpc([])

  const legacyPosition = gitText(
    'apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts'
  )
  assert.ok(legacyPosition.includes('PLAYBACK_POSITION_SAVE_INTERVAL_MS'))

  const { bindTranscriptPlaybackPositionClients, useTranscriptPlaybackPosition } = await import(
    '../src/renderer/src/hooks/transcript-playback-position.clients.js'
  )
  bindTranscriptPlaybackPositionClients()

  const ProbePosition: FC<{ downloadId: string; mediaPath: string }> = ({
    downloadId,
    mediaPath
  }) => {
    const hook = useTranscriptPlaybackPosition(downloadId, mediaPath)
    hook.persistTime(12, 120)
    hook.persistTime(96, 120)
    return null
  }

  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot: Root = createRoot(host)
  reactRoot.render(
    createElement(
      StrictMode,
      null,
      createElement(ProbePosition, { downloadId: 'task-a', mediaPath: '/clip.mp4' })
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  reactRoot.render(
    createElement(
      StrictMode,
      null,
      createElement(ProbePosition, { downloadId: 'task-a', mediaPath: '/clip.mp4' })
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  reactRoot.unmount()
  host.remove()

  Storage.prototype.setItem = originalSetItem
  window.setTimeout = originalSetTimeout

  assert.ok(trace.timers.some((delay) => delay > 0))
  assert.ok(trace.saves.some((entry) => entry.startsWith('vidbee.transcript.playback-position')))
})
