// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import { RemoteImage as SharedImage } from '@vidbee/ui/components/ui/remote-image'
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import {
  HiddenThumbnailProvider,
  RemoteImageProvider,
  VisibleRemoteImageProvider
} from '../src/renderer/src/components/ui/remote-image.tsx'
import {
  expectBaseBytes,
  loadBase,
  nextTask,
  renderer
} from './renderer-i4c-capture-prep.driver.mjs'

const host = vi.hoisted(() => ({
  candidate: false,
  calls: [],
  original: undefined,
  result: 'path'
}))
// Every route a desktop image lookup can take is a distinct recorder. In a visible
// document `ipcServices` is the selected RPC view; `visibleLegacyPorts` is the raw proxy.
vi.mock('../src/renderer/src/lib/ipc', () => ({
  ipcServices: { thumbnail: { getThumbnailPath: (url) => host.lookup('ipcServices', url) } },
  visibleLegacyPorts: () => ({ hiddenThumbnail: (url) => host.lookup('rawFallback', url) })
}))
vi.mock('../src/renderer/src/components/ui/remote-image.tsx', async (load) => {
  const actual = await load()
  return {
    ...actual,
    RemoteImage: (props) =>
      createElement(host.candidate ? actual.RemoteImage : host.original, props)
  }
})

const source = 'https://fixture.test'
const local = 'data:image/png;base64,AA=='
const providerUrl = `${source}/provider`
const directUrl = `${source}/direct`

host.lookup = (owner, url) => {
  host.calls.push([owner, url])
  if (host.result === 'rejection') {
    return Promise.reject(new Error('cache unavailable'))
  }
  if (host.result === null) {
    return Promise.resolve(null)
  }
  return Promise.resolve(`file:///fixture/${url.slice(source.length + 1)}.png`)
}

/** The capture shell's port: one positional method, recorded separately from every other route. */
const hiddenPort = { getThumbnailPath: (url) => host.lookup('hiddenPort', url) }

async function run(mode, result) {
  const original = await loadBase(`${renderer}/components/ui/remote-image.tsx`)
  const { TranscriptShareCardChrome } = await loadBase(
    `${renderer}/components/transcript/TranscriptShareCardChrome.tsx`
  )
  host.original = original.RemoteImage
  host.calls = []
  host.result = result
  const base = mode === 'base'
  host.candidate = !base
  const container = document.createElement('main')
  document.body.append(container)
  const root = createRoot(container)
  const errors = []
  const provider = createElement(
    base ? original.RemoteImageProvider : RemoteImageProvider,
    null,
    createElement(SharedImage, {
      alt: 'provider image',
      src: providerUrl,
      onError: () => errors.push('provider')
    }),
    createElement(SharedImage, { alt: 'local image', src: local })
  )
  const direct = createElement(
    TranscriptShareCardChrome,
    { coverSrc: directUrl, tagline: 'example', variant: 'poster' },
    'captured text'
  )
  const images = createElement(Fragment, null, provider, direct)
  const tree =
    mode === 'hidden'
      ? createElement(HiddenThumbnailProvider, { port: hiddenPort }, images)
      : mode === 'visible'
        ? createElement(VisibleRemoteImageProvider, null, images)
        : images
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  try {
    await act(async () => root.render(tree))
    await act(nextTask)
    const srcs = Array.from(container.querySelectorAll('img'), (img) => img.getAttribute('src'))
    return {
      calls: host.calls,
      srcs,
      errors,
      directRendered: container.textContent.includes('captured text')
    }
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
    container.remove()
    host.candidate = false
  }
}

const routed = (owner) => [
  [owner, providerUrl],
  [owner, directUrl],
  [owner, directUrl]
]

it.each(['path', null, 'rejection'])(
  'the hidden port resolves both image entry paths exactly like git base (%s)',
  async (result) => {
    expectBaseBytes([`${renderer}/components/ui/RemoteImage.model.ts`])
    const base = await run('base', result)
    expect(base.calls).toEqual(routed('ipcServices'))
    expect(base.directRendered).toBe(true)
    expect(base.srcs).toContain(local)
    if (result === 'path') {
      expect(base.srcs).toEqual(
        expect.arrayContaining(['file:///fixture/provider.png', 'file:///fixture/direct.png'])
      )
      expect(base.errors).toEqual([])
    } else {
      expect(base.srcs).not.toContain(providerUrl)
      expect(base.srcs).not.toContain(directUrl)
      expect(base.errors).toEqual(['provider'])
    }
    // Same call shape, sources and fallbacks; only the route is the capture shell's port.
    expect(await run('hidden', result)).toEqual({ ...base, calls: routed('hiddenPort') })
  }
)

it.each(['path', null, 'rejection'])(
  'a visible tree uses only its selected resolver, never a legacy fallback (%s)',
  async (result) => {
    const hidden = await run('hidden', result)
    const visible = await run('visible', result)
    expect(visible).toEqual({ ...hidden, calls: routed('ipcServices') })
    if (result !== 'path') {
      expect(visible.srcs).not.toContain(providerUrl)
      expect(visible.srcs).not.toContain(directUrl)
    }
  }
)

it('without a capture port or visible provider the I4b raw route is unchanged', async () => {
  const hidden = await run('hidden', 'path')
  const unprovided = await run('unprovided', 'path')
  expect(unprovided).toEqual({ ...hidden, calls: routed('rawFallback') })
})
