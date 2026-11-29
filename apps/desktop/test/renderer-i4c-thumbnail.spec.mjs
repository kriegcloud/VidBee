// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import {
  RemoteImage as SharedImage,
  RemoteImageProvider as SharedProvider
} from '@vidbee/ui/components/ui/remote-image'
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import {
  HiddenThumbnailProvider,
  useCaptureThumbnailResolver
} from '../src/renderer/src/legacy/HiddenThumbnailPort.entry.mjs'
import {
  expectBaseBytes,
  loadBase,
  nextTask,
  renderer
} from './renderer-i4c-capture-prep.driver.mjs'

const host = vi.hoisted(() => ({ candidate: false, lookup: undefined, original: undefined }))
vi.mock('../src/renderer/src/lib/ipc', () => ({
  ipcServices: {
    thumbnail: { getThumbnailPath: (url) => host.lookup(url) }
  }
}))
vi.mock('../src/renderer/src/components/ui/remote-image.tsx', () => ({
  RemoteImage: (props) => createElement(host.candidate ? DirectCandidate : host.original, props)
}))

const prefixes = ['vidbee://', 'file://', 'data:']
const source = 'https://fixture.test'
const local = 'data:image/png;base64,AA=='
const providerUrl = `${source}/provider`
const directUrl = `${source}/direct`
let visibleResolver
function ProviderCandidate({ children }) {
  const cacheResolver = useCaptureThumbnailResolver(visibleResolver)
  return createElement(SharedProvider, { cacheResolver, localUrlPrefixes: prefixes }, children)
}
function DirectCandidate(props) {
  const cacheResolver = useCaptureThumbnailResolver(visibleResolver)
  return createElement(SharedImage, { cacheResolver, localUrlPrefixes: prefixes, ...props })
}

async function run(mode, result) {
  const original = await loadBase(`${renderer}/components/ui/remote-image.tsx`)
  const { TranscriptShareCardChrome } = await loadBase(
    `${renderer}/components/transcript/TranscriptShareCardChrome.tsx`
  )
  host.original = original.RemoteImage
  const calls = []
  const lookup = (owner) => (url) => {
    calls.push([owner, url])
    if (result === 'rejection') {
      return Promise.reject(new Error('cache unavailable'))
    }
    if (result === null) {
      return Promise.resolve(null)
    }
    return Promise.resolve(`file:///fixture/${url.slice(source.length + 1)}.png`)
  }
  const base = mode === 'base'
  host.lookup = lookup('legacy')
  host.candidate = !base
  visibleResolver = lookup('rpc')
  const port = { getThumbnailPath: lookup('legacy') }
  const container = document.createElement('main')
  document.body.append(container)
  const root = createRoot(container)
  const errors = []
  const provider = createElement(
    base ? original.RemoteImageProvider : ProviderCandidate,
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
  const tree = mode === 'hidden' ? createElement(HiddenThumbnailProvider, { port }, images) : images
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  try {
    await act(async () => root.render(tree))
    await act(nextTask)
    const srcs = Array.from(container.querySelectorAll('img'), (img) => img.getAttribute('src'))
    return { calls, srcs, errors, directRendered: container.textContent.includes('captured text') }
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
    container.remove()
    host.candidate = false
  }
}

it.each(['path', null, 'rejection'])(
  'matches git-base hidden image resolution through the provider and direct chrome (%s)',
  async (result) => {
    expectBaseBytes([`${renderer}/components/ui/RemoteImage.model.ts`])
    const base = await run('base', result)
    expect(base.calls).toEqual([
      ['legacy', providerUrl],
      ['legacy', directUrl],
      ['legacy', directUrl]
    ])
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
    expect(await run('hidden', result)).toEqual(base)
  }
)

it('a visible tree has no legacy image fallback after its selected resolver fails', async () => {
  const hidden = await run('hidden', 'rejection')
  const visible = await run('visible', 'rejection')
  expect(visible).toEqual({
    ...hidden,
    calls: [
      ['rpc', providerUrl],
      ['rpc', directUrl],
      ['rpc', directUrl]
    ]
  })
  expect(visible.srcs).not.toContain(providerUrl)
  expect(visible.srcs).not.toContain(directUrl)
})
