// @vitest-environment happy-dom
// The real sidebar and a real router: a page's code loads while the button is down, and not before.

import { it } from '@effect/vitest'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  RouterProvider
} from '@tanstack/react-router'
import * as Effect from 'effect/Effect'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, vi } from 'vitest'
import { Sidebar } from '../src/renderer/src/components/ui/sidebar.tsx'
import { fromPromise } from './LegacyRejectionTest.driver.js'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }))
vi.mock('@vidbee/ui/components/ui/app-sidebar-icons', () => {
  const icon = { active: () => null, inactive: () => null }
  return {
    appSidebarIcons: {
      about: icon,
      chat: icon,
      home: icon,
      settings: icon,
      subscriptions: icon,
      tools: icon
    }
  }
})
vi.mock('../src/renderer/src/hooks/use-video-actions', () => ({ openVideoFolder: vi.fn() }))
vi.mock('../src/renderer/src/store/agent-tasks', async () => {
  const { atom } = await import('jotai')
  return { agentApprovalPendingAtom: atom(false) }
})
vi.mock('../src/renderer/src/store/download-notices', async () => {
  const { atom } = await import('jotai')
  return { homeAttentionAtom: atom(false) }
})
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
}

const pages = ['about', 'chat', 'parties', 'settings', 'subscriptions']
const labels = {
  about: 'menu.about',
  chat: 'transcript.promptHistoryChat',
  parties: 'partyAccounts.nav',
  settings: 'settings.title',
  subscriptions: 'menu.rss'
}
const wait = (assertion) => fromPromise(() => vi.waitFor(assertion, { interval: 5, timeout: 5000 }))
const button = (label) => document.querySelector(`button[aria-label="${label}"]`)
const pointer = (type, target) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: 'mouse' }))

afterEach(() => {
  document.body.replaceChildren()
})

const mount = Effect.fnUntraced(function* () {
  const loads = Object.fromEntries(
    pages.map((page) => [page, vi.fn(async () => ({ Page: () => `page ${page}` }))])
  )
  const opened = []
  let router
  const rootRoute = createRootRoute({
    component: () =>
      createElement(
        'div',
        null,
        createElement(Sidebar, {
          currentPage: 'home',
          onOpenTools: () => undefined,
          onPageChange: (page) => {
            opened.push(page)
            router.navigate({ to: page === 'home' ? '/' : `/${page}` })
          }
        }),
        createElement('main', null, createElement(Outlet))
      )
  })
  const home = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => 'home' })
  router = createRouter({
    defaultPreload: 'intent',
    history: createMemoryHistory({ initialEntries: ['/'] }),
    routeTree: rootRoute.addChildren([
      home,
      ...pages.map((page) =>
        createRoute({
          component: lazyRouteComponent(loads[page], 'Page'),
          getParentRoute: () => rootRoute,
          path: `/${page}`
        })
      )
    ])
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  yield* Effect.addFinalizer(() => Effect.sync(() => root.unmount()))
  root.render(
    createElement(Provider, { store: createStore() }, createElement(RouterProvider, { router }))
  )
  yield* wait(() => expect(button(labels.chat)).not.toBeNull())
  return { loads, opened, router }
})

for (const page of pages.filter((page) => page !== 'subscriptions')) {
  it.live(`${page}: the press loads the code and the click opens the page`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { loads, opened, router } = yield* mount()
        const target = button(labels[page])
        pointer('pointerover', target)
        pointer('pointermove', target)
        yield* Effect.sleep(80)
        // Showing the sidebar and passing over it costs nothing.
        for (const load of Object.values(loads)) {
          expect(load).not.toHaveBeenCalled()
        }

        pointer('pointerdown', target)
        yield* wait(() => expect(loads[page]).toHaveBeenCalledTimes(1))
        expect(router.state.location.pathname).toBe('/')
        expect(opened).toEqual([])

        pointer('pointerup', target)
        target.click()
        yield* wait(() => expect(document.querySelector('main')?.textContent).toBe(`page ${page}`))
        expect(opened).toEqual([page])
        for (const other of pages) {
          expect(loads[other]).toHaveBeenCalledTimes(other === page ? 1 : 0)
        }
      })
    )
  )
}

it.live('subscriptions loads on the click', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { loads } = yield* mount()
      const target = button(labels.subscriptions)
      pointer('pointerdown', target)
      yield* Effect.sleep(30)
      expect(loads.subscriptions).not.toHaveBeenCalled()
      pointer('pointerup', target)
      target.click()
      yield* wait(() =>
        expect(document.querySelector('main')?.textContent).toBe('page subscriptions')
      )
      expect(loads.subscriptions).toHaveBeenCalledTimes(1)
    })
  )
)

it.live('a press that is let go elsewhere leaves the page as it was', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { loads, opened, router } = yield* mount()
      pointer('pointerdown', button(labels.chat))
      yield* wait(() => expect(loads.chat).toHaveBeenCalledTimes(1))
      pointer('pointerup', document.body)
      yield* Effect.sleep(30)
      expect(opened).toEqual([])
      expect(router.state.location.pathname).toBe('/')
      expect(document.querySelector('main')?.textContent).toBe('home')
    })
  )
)

it.live('the keyboard still opens a page without a pointer', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { loads, opened } = yield* mount()
      button(labels.settings).click()
      yield* wait(() => expect(document.querySelector('main')?.textContent).toBe('page settings'))
      expect(opened).toEqual(['settings'])
      expect(loads.settings).toHaveBeenCalledTimes(1)
    })
  )
)
