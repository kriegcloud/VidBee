// @vitest-environment happy-dom
// The gallery keeps the place of a person while tiles change size, arrive or leave.
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import { vi } from 'vitest'
import {
  followFocus,
  moveInGallery,
  packGallery,
  rememberGallery,
  restoreGallery
} from '../../src/renderer/src/pages/parties/PartyGalleryLayout.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const paneTop = 40
const paneHeight = 600
const listTop = 200
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })

let resized
let stop
beforeEach(() => {
  stop = undefined
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(notify) {
        resized = notify
      }
      observe() {}
      disconnect() {}
    }
  )
})
afterEach(() => {
  stop?.()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

// happy-dom has no layout. Place one column of tiles from the spans that packGallery writes,
// with the footer below them, inside a pane that scrolls.
const gallery = (sizes) => {
  document.body.innerHTML = `<main><div class="party-page">
    <section class="party-view-content"><ul class="party-gallery"></ul></section>
    <footer class="party-index"><button type="button">Refresh</button></footer>
  </div></main>`
  const pane = document.querySelector('main')
  const list = document.querySelector('ul')
  const heights = { ...sizes }
  const boxAt = (element, top, height) => {
    element.getBoundingClientRect = () => new DOMRect(0, top(), 140, height())
  }
  // When the layout effect cleans up, the natural grid has a 20px row gap.
  const spanOf = (row) =>
    list.dataset.packed
      ? 4 * Number(row.style.gridRowEnd.replace('span ', '') || 1)
      : heights[row.dataset.galleryId] + 20
  const above = (row) => {
    const rows = [...list.children]
    return rows
      .slice(0, row ? rows.indexOf(row) : rows.length)
      .reduce((total, next) => total + spanOf(next), 0)
  }
  const topOf = (row) => paneTop + listTop + above(row) - pane.scrollTop
  const add = (id, before = null) => {
    const row = document.createElement('li')
    const tile = document.createElement('button')
    row.dataset.galleryId = id
    tile.dataset.item = id
    tile.className = 'party-tile'
    tile.type = 'button'
    row.append(tile)
    list.insertBefore(row, before)
    boxAt(
      row,
      () => topOf(row),
      () => heights[id]
    )
    boxAt(
      tile,
      () => topOf(row),
      () => heights[id]
    )
    return row
  }
  for (const id of Object.keys(sizes)) {
    add(id)
  }
  const footer = document.querySelector('footer')
  boxAt(
    pane,
    () => paneTop,
    () => paneHeight
  )
  boxAt(
    list,
    () => paneTop + listTop - pane.scrollTop,
    () => above()
  )
  boxAt(
    footer,
    () => paneTop + listTop + above() - pane.scrollTop,
    () => 40
  )
  // happy-dom never matches :focus-within. Answer it from the element that has the focus.
  const area = document.querySelector('.party-page')
  const query = area.querySelector.bind(area)
  area.querySelector = (selector) =>
    selector.includes(':focus-within')
      ? footer.contains(document.activeElement)
        ? footer
        : null
      : query(selector)
  const tile = (id) => list.querySelector(`[data-item="${id}"]`)
  return {
    add,
    footer,
    heights,
    list,
    pane,
    tile,
    grow: (id, height) => {
      heights[id] = height
      resized([{ target: tile(id).parentElement, contentRect: { height } }])
    }
  }
}
const topIn = (element) => element.getBoundingClientRect().top
const tall = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`t${index}`, 188]))

it.live(
  'packs a resized tile once per paint without inspecting the React tree attached to the element',
  () =>
    fromPromise(async () => {
      const list = document.createElement('ul')
      const tile = document.createElement('li')
      tile.dataset.galleryId = 'trail'
      list.append(tile)
      const measure = vi.spyOn(tile, 'getBoundingClientRect').mockReturnValue({ height: 200 })
      const inspect = vi.fn(() => {
        throw new Error('Do not hash DOM nodes')
      })
      Object.defineProperty(tile, 'reactTree', { enumerable: true, get: inspect })
      stop = packGallery(list)
      expect(tile.style.gridRowEnd).toBe('span 53')
      measure.mockReturnValue({ height: 400 })
      const event = [{ target: tile, contentRect: { height: 400 } }]
      resized(event)
      resized(event)
      await wait(() => expect(tile.style.gridRowEnd).toBe('span 103'))
      expect(measure).toHaveBeenCalledTimes(2)
      expect(inspect).not.toHaveBeenCalled()
      stop()
      expect(tile.style.gridRowEnd).toBe('')
      expect(list.dataset.packed).toBeUndefined()
    })
)

it.live('keeps the focused picture in place while pictures above it get their real size', () =>
  fromPromise(async () => {
    const { grow, list, pane, tile } = gallery(tall)
    stop = packGallery(list)
    pane.scrollTop = 1500
    tile('t7').focus()
    const place = topIn(tile('t7'))
    grow('t1', 388)
    grow('t2', 288)
    await wait(() => expect(list.children[2].style.gridRowEnd).toBe('span 75'))
    expect(topIn(tile('t7'))).toBe(place)
    expect(pane.scrollTop).toBe(1800)
    expect(document.activeElement).toBe(tile('t7'))
  })
)

it.live('keeps a focused control below the gallery in place while pictures get their size', () =>
  fromPromise(async () => {
    const { footer, grow, list, pane } = gallery(tall)
    stop = packGallery(list)
    pane.scrollTop = 2100
    footer.querySelector('button').focus()
    const place = topIn(footer)
    expect(place).toBeGreaterThan(paneTop)
    expect(place).toBeLessThan(paneTop + paneHeight)
    // This one is in view, so the first visible picture alone cannot hold the control.
    grow('t11', 388)
    await wait(() => expect(list.children[11].style.gridRowEnd).toBe('span 100'))
    expect(topIn(footer)).toBe(place)
    expect(pane.scrollTop).toBe(2300)
  })
)

it.live('follows the focused picture to its new row when the gallery gets another width', () =>
  fromPromise(async () => {
    let seen
    const watched = []
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(notify) {
          seen = (isIntersecting) => notify([{ isIntersecting }])
        }
        observe(element) {
          watched.push(element.dataset.item)
        }
        disconnect() {}
      }
    )
    const { list, tile } = gallery(tall)
    let width = 1000
    Object.defineProperty(list, 'clientWidth', { get: () => width })
    const scroll = vi.fn()
    tile('t7').scrollIntoView = scroll
    const paint = () => new Promise((done) => requestAnimationFrame(() => done()))
    const settle = async () => {
      await paint()
      await paint()
      await paint()
    }
    const resize = (next) => {
      width = next
      resized([])
    }
    // The viewer can give the focus back before the gallery starts to watch it.
    tile('t7').focus()
    stop = followFocus(list)
    expect(watched).toEqual(['t7'])

    seen(true)
    resize(1000)
    await settle()
    expect(scroll).not.toHaveBeenCalled()

    // The first width puts it out of view. The second one arrives before the scroll.
    resize(600)
    seen(false)
    await paint()
    resize(400)
    await settle()
    expect(scroll.mock.calls).toEqual([[{ block: 'nearest' }]])

    // Someone scrolled away from it.
    seen(false)
    resize(1000)
    await settle()
    expect(scroll).toHaveBeenCalledOnce()

    tile('t2').focus()
    expect(watched).toEqual(['t7', 't2'])
  })
)

for (const focus of [true, false]) {
  it(`keeps the ${focus ? 'focused' : 'first visible'} picture in place across a full repack`, () => {
    const { add, heights, list, pane, tile } = gallery(tall)
    const position = { current: undefined }
    stop = packGallery(list, position)
    pane.scrollTop = 1500
    pane.dispatchEvent(new Event('scroll'))
    const picture = tile(focus ? 't8' : 't6')
    if (focus) {
      picture.focus()
    }
    const top = topIn(picture)
    const repack = () => {
      // React has inserted or removed rows by the time the previous effect runs.
      stop()
      expect(list.dataset.packed).toBeUndefined()
      expect(topIn(picture)).not.toBe(top)
      stop = packGallery(list, position)
      expect(topIn(picture)).toBe(top)
      expect(document.activeElement === picture).toBe(focus)
    }
    heights.more = 364
    add('more')
    repack()
    for (const id of ['new0', 'new1']) {
      heights[id] = 240
      add(id, list.firstElementChild)
    }
    repack()
    const old = tile('t1').parentElement
    heights.verified = 388
    add('verified', old)
    old.remove()
    repack()
    tile('t3').parentElement.remove()
    repack()
  })
}

it('follows a newer scroll instead of pulling a focused tile back on screen', () => {
  const { add, heights, list, pane, tile } = gallery(tall)
  const position = { current: undefined }
  stop = packGallery(list, position)
  tile('t1').focus()
  pane.scrollTop = 1500
  pane.dispatchEvent(new Event('scroll'))
  const top = topIn(tile('t6'))
  heights.new = 188
  add('new', list.firstElementChild)
  stop()
  stop = packGallery(list, position)
  expect(topIn(tile('t6'))).toBe(top)
  expect(document.activeElement).toBe(tile('t1'))
  expect(tile('t1').getBoundingClientRect().bottom).toBeLessThan(paneTop)
  stop()
  const last = position.current
  pane.scrollTop = 0
  pane.dispatchEvent(new Event('scroll'))
  expect(position.current).toBe(last)
})

it('returns to the same picture after others arrive before it, and to its neighbour once it is gone', () => {
  const { add, heights, list, pane, tile } = gallery(tall)
  stop = packGallery(list)
  pane.scrollTop = 1500
  const point = rememberGallery(tile('t8'), tile('t8'))
  expect(point).toEqual({ id: 't8', index: 8, offset: topIn(tile('t8')) - paneTop })

  for (const id of ['new0', 'new1']) {
    heights[id] = 188
    add(id, list.firstElementChild).style.gridRowEnd = 'span 50'
  }
  expect(topIn(tile('t8')) - paneTop).toBe(point.offset + 400)
  expect(restoreGallery(list, point, true)).toBe(true)
  expect(topIn(tile('t8')) - paneTop).toBe(point.offset)
  expect(document.activeElement).toBe(tile('t8'))

  list.children[1].remove()
  list.children[0].remove()
  tile('t8').parentElement.remove()
  expect(restoreGallery(list, point, true)).toBe(true)
  expect(document.activeElement).toBe(tile('t9'))
  expect(topIn(tile('t9')) - paneTop).toBe(point.offset)

  list.replaceChildren()
  expect(restoreGallery(list, point, true)).toBe(false)
})

it('returns to the saved height when the temporary gallery heading loses focus', () => {
  const { list, pane, tile } = gallery(tall)
  stop = packGallery(list)
  pane.scrollTop = 1500
  const picture = tile('t8')
  const point = rememberGallery(picture, picture)
  const heading = document.createElement('h2')
  heading.tabIndex = -1
  list.before(heading)
  // The compact gallery heading only takes up space while it has focus.
  const box = picture.getBoundingClientRect
  picture.getBoundingClientRect = () => {
    const { x, y, width, height } = box()
    return new DOMRect(x, y + (document.activeElement === heading ? 22 : 0), width, height)
  }
  heading.focus()
  expect(topIn(picture) - paneTop).toBe(point.offset + 22)
  expect(restoreGallery(heading, point, true)).toBe(true)
  expect(document.activeElement).toBe(picture)
  expect(topIn(picture) - paneTop).toBe(point.offset)
})

it('moves between columns of unequal height to the picture beside it', () => {
  document.body.innerHTML = '<ul></ul>'
  const list = document.querySelector('ul')
  const boxes = [
    [0, 0, 400],
    [150, 0, 100],
    [300, 0, 200],
    [150, 112, 100],
    [300, 212, 100],
    [150, 224, 100]
  ]
  const tiles = boxes.map(([left, top, height]) => {
    const tile = document.createElement('button')
    tile.className = 'party-tile'
    tile.getBoundingClientRect = () => new DOMRect(left, top, 140, height)
    list.append(tile)
    return tile
  })
  list.addEventListener('keydown', moveInGallery)
  const press = (key, options) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    document.activeElement.dispatchEvent(event)
    return [tiles.indexOf(document.activeElement), event.defaultPrevented]
  }
  tiles[0].focus()
  expect(press('ArrowRight')).toEqual([3, true])
  expect(press('ArrowDown')).toEqual([5, true])
  expect(press('ArrowRight')).toEqual([4, true])
  expect(press('ArrowUp')).toEqual([2, true])
  expect(press('ArrowLeft')).toEqual([1, true])
  expect(press('End')).toEqual([5, true])
  expect(press('Home')).toEqual([0, true])
  expect(press('ArrowLeft')).toEqual([0, true])
  for (const flag of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
    expect(press('ArrowRight', { [flag]: true })).toEqual([0, false])
  }
  expect(press('a')).toEqual([0, false])
})
