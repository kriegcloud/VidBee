// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyPicture } from '../../src/renderer/src/pages/parties/PartyPicture.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({ ask: () => undefined }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({ 'Parties.TilePicture': (input) => fixture.ask(input) })
}))
vi.mock('../../src/renderer/src/lib/local-file-src.js', () => ({
  toLocalFileSrc: (path) => `original:${path}`
}))

const copy = (path, width) => ({ missing: false, url: `copy:${path}:${width}` })
const absent = { missing: true, url: null }
const none = { missing: false, url: null }

let asked
let decoded
let resizes
let views
let mounted
beforeEach(() => {
  vi.useFakeTimers()
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  asked = []
  decoded = []
  resizes = []
  views = []
  mounted = []
  window.devicePixelRatio = 1
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(notify) {
        resizes.push((width) => notify([{ contentRect: { width } }]))
      }
      observe() {}
      disconnect() {}
    }
  )
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(notify, { rootMargin }) {
        this.view = { ahead: rootMargin !== '0px', notify, open: true }
        views.push(this.view)
      }
      observe(target) {
        this.view.target = target
      }
      disconnect() {
        this.view.open = false
      }
    }
  )
  vi.stubGlobal(
    'Image',
    class {
      decode() {
        decoded.push(this.src)
        return this.src.includes('broken') ? Promise.reject(new Error('broken')) : Promise.resolve()
      }
    }
  )
})
afterEach(async () => {
  await act(async () => {
    for (const root of mounted) {
      root.unmount()
    }
  })
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const scroll = (image, ahead, inside) =>
  act(async () => {
    for (const view of views) {
      if (view.open && view.target === image && view.ahead === ahead) {
        view.notify([{ isIntersecting: inside }])
      }
    }
  })
const mount = async (path, width = 200, onError = () => undefined) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  mounted.push(root)
  await act(async () => root.render(createElement(PartyPicture, { path, onError })))
  const resize = resizes.at(-1)
  await act(async () => resize(width))
  const image = host.querySelector('img')
  return { image, resize: (size) => act(async () => resize(size)) }
}
/** What happy-dom does not do: the picture in the tile has loaded. */
const loaded = (image) => Object.defineProperty(image, 'naturalWidth', { value: 100 })
const makes = () => asked.filter(({ make }) => make).map(({ path }) => path)
const answer = (respond) => {
  fixture.ask = (input) => {
    asked.push(input)
    return Promise.resolve(respond(input))
  }
}

it.live('picks the copy by the size of the tile and the density of the screen', () =>
  fromPromise(async () => {
    answer(({ path, width }) => copy(path, width))
    for (const [size, ratio, src] of [
      [200, 1, 'copy:a:480'],
      [240, 2, 'copy:a:480'],
      [241, 2, 'copy:a:800'],
      [500, 1, 'copy:a:800'],
      [401, 2, 'original:a']
    ]) {
      window.devicePixelRatio = ratio
      const { image } = await mount('a', size)
      await scroll(image, true, true)
      await settle()
      expect(image.getAttribute('src'), `${size} at ${ratio}`).toBe(src)
      expect(image.getAttribute('loading')).toBe('lazy')
    }
    expect(makes()).toEqual([])
  })
)

it.live('asks nothing for a picture far below the visible part', () =>
  fromPromise(async () => {
    answer(() => absent)
    const { image } = await mount('far')
    await scroll(image, true, false)
    await settle(5000)
    expect(asked).toEqual([])
    expect(image.hasAttribute('src')).toBe(false)
  })
)

it.live('shows the original until the copy is made and decoded, on the same element', () =>
  fromPromise(async () => {
    let finish
    answer(({ make }) =>
      make
        ? new Promise((resolve) => {
            finish = () => resolve(copy('new', 480))
          })
        : absent
    )
    const { image } = await mount('new')
    await scroll(image, true, true)
    await settle()
    expect(image.getAttribute('src')).toBe('original:new')
    expect(makes()).toEqual([])
    loaded(image)
    await scroll(image, false, true)
    await settle()
    expect(makes()).toEqual(['new'])
    expect(image.getAttribute('src')).toBe('original:new')
    finish()
    await settle()
    expect(decoded).toEqual(['copy:new:480'])
    expect(image.getAttribute('src')).toBe('copy:new:480')
    expect(image.getAttribute('decoding')).toBe('sync')
  })
)

it.live('makes no copy for a picture that was scrolled past, and one at a time', () =>
  fromPromise(async () => {
    const finish = []
    answer(({ make, path }) =>
      make ? new Promise((resolve) => finish.push(() => resolve(copy(path, 480)))) : absent
    )
    const tiles = []
    for (const path of ['one', 'past', 'last']) {
      const { image } = await mount(path)
      await scroll(image, true, true)
      await settle()
      await scroll(image, false, true)
      tiles.push(image)
    }
    await settle()
    expect(makes()).toEqual(['one'])
    await scroll(tiles[1], false, false)
    finish[0]()
    await settle()
    expect(makes()).toEqual(['one', 'last'])
    finish[1]()
    await settle()
    expect(makes()).toEqual(['one', 'last'])
    expect(tiles[1].getAttribute('src')).toBe('original:past')
  })
)

it.live('shows the original when the answer is slow, fails or is that there is no copy', () =>
  fromPromise(async () => {
    let late
    fixture.ask = () =>
      new Promise((resolve) => {
        late = () => resolve(copy('slow', 480))
      })
    const slow = (await mount('slow')).image
    await scroll(slow, true, true)
    await settle(499)
    expect(slow.hasAttribute('src')).toBe(false)
    await settle(1)
    expect(slow.getAttribute('src')).toBe('original:slow')
    loaded(slow)
    late()
    await settle()
    expect(decoded).toEqual(['copy:slow:480'])
    expect(slow.getAttribute('src')).toBe('copy:slow:480')

    for (const ask of [() => Promise.reject(new Error('refused')), () => Promise.resolve(none)]) {
      fixture.ask = ask
      const { image } = await mount('kept')
      await scroll(image, true, true)
      await settle()
      expect(image.getAttribute('src')).toBe('original:kept')
    }
  })
)

it.live('returns to the original when a copy is gone, and reports only a broken original', () =>
  fromPromise(async () => {
    const failed = vi.fn()
    answer(({ path, width }) => copy(path, width))
    const { image } = await mount('gone', 200, failed)
    await scroll(image, true, true)
    await settle()
    await act(async () => image.dispatchEvent(new Event('error')))
    expect(image.getAttribute('src')).toBe('original:gone')
    expect(failed).not.toHaveBeenCalled()
    await act(async () => image.dispatchEvent(new Event('error')))
    expect(failed).toHaveBeenCalledOnce()

    answer(({ make }) => (make ? { missing: false, url: 'copy:broken' } : absent))
    const second = (await mount('bad')).image
    await scroll(second, true, true)
    await settle()
    await scroll(second, false, true)
    await settle()
    expect(makes()).toContain('bad')
    expect(second.getAttribute('src')).toBe('original:bad')
  })
)

it.live('loads a larger copy when the tile grows, and nothing when it shrinks', () =>
  fromPromise(async () => {
    answer(({ path, width }) => copy(path, width))
    const { image, resize } = await mount('grow', 400)
    await scroll(image, true, true)
    await settle()
    loaded(image)
    await resize(700)
    await settle()
    expect(image.getAttribute('src')).toBe('copy:grow:800')
    expect(decoded).toEqual(['copy:grow:800'])
    await resize(300)
    await settle()
    expect(asked.map(({ width }) => width)).toEqual([480, 800])
  })
)
