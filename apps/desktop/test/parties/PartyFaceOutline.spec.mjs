// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { ZoomPanImage } from '../../src/renderer/src/components/media/ZoomPanImage.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })

it.live('outlines the marked part of the shown picture', () =>
  Effect.gen(function* () {
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 800
        naturalHeight = 600
        decode = async () => undefined
      }
    )
    const host = document.createElement('div')
    const root = createRoot(host)
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        root.unmount()
        vi.unstubAllGlobals()
      })
    )
    root.render(
      createElement(ZoomPanImage, { alt: 'a', label: 'b', mark: [0.1, 0.2, 0.3, 0.4], src: 'c' })
    )
    const mark = () => host.querySelector('[data-testid="image-viewer-mark"]')
    yield* fromPromise(() => wait(() => expect(mark()).toBeTruthy()))
    const { height, left, top, width } = mark().style
    expect([left, top, width, height]).toEqual(['10%', '20%', '30%', '40%'])
    expect(mark().parentElement.style.transform).toBe(host.querySelector('img').style.transform)
  }).pipe(Effect.scoped)
)
