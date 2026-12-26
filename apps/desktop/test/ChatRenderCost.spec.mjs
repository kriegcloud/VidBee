// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { act, createElement, useContext } from 'react'
import { createRoot } from 'react-dom/client'
import { StreamdownContext } from 'streamdown'
import { expect, vi } from 'vitest'
import { AgentChatComposer } from '../../../packages/ui/src/components/agent-chat-composer.js'
import { AgentResponse } from '../../../packages/ui/src/components/agent-response.js'
import { fromPromise } from './LegacyRejectionTest.driver.js'

const mount = Effect.gen(function* () {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = window.document.createElement('div')
  window.document.body.append(host)
  const root = createRoot(host)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      act(() => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    })
  )
  const render = (part, props) =>
    fromPromise(() =>
      act(async () => {
        root.render(createElement(part, props))
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
    )
  return { host, render }
})

const pause = (milliseconds) =>
  fromPromise(() => act(() => new Promise((resolve) => setTimeout(resolve, milliseconds))))

/** React keeps updates back until `act` ends, so each look needs its own. */
const waitFor = (ready) =>
  Effect.gen(function* () {
    for (let look = 0; look < 100 && !ready(); look++) {
      yield* pause(50)
    }
    expect(ready()).toBe(true)
  })

/** Draw Mermaid diagrams at once and keep the theme of each drawing. */
const diagrams = () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback) {
        this.callback = callback
      }
      observe(target) {
        setTimeout(() => this.callback([{ isIntersecting: true, target }], this), 0)
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    }
  )
  vi.stubGlobal('requestIdleCallback', (callback) =>
    setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 50 }), 0)
  )
  vi.stubGlobal('cancelIdleCallback', (id) => clearTimeout(id))
  const themes = []
  const plugins = {
    mermaid: {
      name: 'mermaid',
      type: 'diagram',
      language: 'mermaid',
      getMermaid: (config) => ({
        initialize: () => {},
        render: (id) => {
          themes.push(config?.theme)
          return Promise.resolve({ svg: `<svg id="${id}"></svg>` })
        }
      })
    }
  }
  return { plugins, themes }
}

it.live(
  'a finished diagram is not drawn again while the answer grows',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, render } = yield* mount
        const { plugins, themes } = diagrams()
        let text = '```mermaid\nflowchart TD\n A --> B\n```\n\nText'
        const draw = (theme, extra = {}) =>
          render(AgentResponse, { children: text, isAnimating: true, plugins, theme, ...extra })
        yield* draw('dark')
        yield* waitFor(() => themes.length > 0)
        expect(themes.at(-1)).toBe('dark')

        themes.length = 0
        for (let token = 0; token < 20; token++) {
          text += ` token${token}`
          yield* draw('dark')
        }
        yield* pause(400)
        expect(host.textContent).toContain('token19')
        expect(themes).toEqual([])

        yield* draw('light')
        yield* waitFor(() => themes.at(-1) === 'default')
        yield* draw('light', { mermaid: { config: { theme: 'forest' } } })
        yield* waitFor(() => themes.at(-1) === 'forest')
      })
    ),
  30_000
)

it.live('the desktop answer keeps the settings of a finished block while the text grows', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { host, render } = yield* mount
      vi.stubGlobal('electron', { ipcRenderer: { invoke: () => Promise.resolve(null) } })
      const { Response } = yield* fromPromise(
        () => import('../src/renderer/src/components/ui/response.js')
      )
      const drawn = []
      const components = {
        // Code blocks, tables and diagrams read the settings in the same way.
        p: ({ children }) => {
          useContext(StreamdownContext)
          drawn.push(String(children))
          return createElement('p', null, children)
        }
      }
      const draw = (children) => render(Response, { children, components })
      yield* draw('First.\n\nSecond')
      expect(drawn).toContain('First.')

      drawn.length = 0
      yield* draw('First.\n\nSecond grows')
      expect(host.textContent).toContain('Second grows')
      expect(drawn).toEqual(['Second grows'])
    })
  )
)

it.live('the chat box measures again only when its text or skills change', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { render } = yield* mount
      let observers = 0
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor() {
            observers++
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        }
      )
      const props = {
        disabled: false,
        onChange: () => {},
        onSend: () => {},
        onStop: () => {},
        placeholder: 'Ask',
        running: false,
        sendLabel: 'Send',
        stopLabel: 'Stop',
        value: 'one'
      }
      yield* render(AgentChatComposer, props)
      const first = observers
      expect(first).toBeGreaterThan(0)
      for (let token = 0; token < 5; token++) {
        yield* render(AgentChatComposer, { ...props, onSend: () => {} })
      }
      expect(observers).toBe(first)
      yield* render(AgentChatComposer, { ...props, value: 'one two' })
      expect(observers).toBeGreaterThan(first)
    })
  )
)
