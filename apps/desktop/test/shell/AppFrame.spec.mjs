// @vitest-environment happy-dom
// The real app, layout and router around small stand-in pages.
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, vi } from 'vitest'
import ar from '../../../../packages/i18n/src/locales/ar.json' with { type: 'json' }
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { fromPromise } from '../LegacyRejectionTest.driver.ts'
import { makeMergedTransport } from '../RendererI4MergedTransportTest.entry.ts'

const state = vi.hoisted(() => ({
  broken: new Set(),
  document: undefined,
  maximized: async () => false,
  sent: [],
  /** Listeners as the preload bridge keeps them: by the wrapper it returned. */
  listeners: new Map()
}))

const page = vi.hoisted(() => (name) => () => {
  if (state.broken.has(name)) {
    throw new Error(`${name} is broken`)
  }
  return name
})

vi.mock('../../src/renderer/src/pages/Home', () => ({ Home: page('Home page') }))
vi.mock('../../src/renderer/src/pages/About', () => ({ About: page('About page') }))
vi.mock('../../src/renderer/src/pages/Chat', () => ({ Chat: page('Chat page') }))
vi.mock('../../src/renderer/src/pages/ImageDetail', () => ({ ImageDetail: page('Image page') }))
vi.mock('../../src/renderer/src/pages/Parties', () => ({ Parties: page('Parties page') }))
vi.mock('../../src/renderer/src/pages/Subscriptions', () => ({
  Subscriptions: page('Subscriptions page')
}))
vi.mock('../../src/renderer/src/composition/TranscriptRoute', () => ({
  TranscriptRoute: page('Transcript page')
}))
vi.mock('../../src/renderer/src/pages/Settings', async () => {
  const { SETTINGS_SCROLL_AREA } = await import('../../src/renderer/src/lib/scroll-areas.ts')
  const Content = page('Settings page')
  return {
    Settings: () =>
      createElement(
        'div',
        { 'data-scroll-restoration-id': SETTINGS_SCROLL_AREA },
        createElement(Content)
      )
  }
})
for (const name of [
  'components/whats-new/WhatsNewDialog',
  'components/download/CookiesSetupDialog',
  'pages/parties/PartyLinkHost',
  'composition/TranscriptModelsBanner',
  'components/transcript/TranscriptPlaybackBar',
  'components/transcript/TranscriptPlaybackHost'
]) {
  vi.doMock(`../../src/renderer/src/${name}`, () => ({
    [{ WhatsNewDialog: 'WhatsNewHost' }[name.split('/').at(-1)] ?? name.split('/').at(-1)]: () =>
      null
  }))
}
vi.mock('../../src/renderer/src/store/ytdlp-kernel.ts', () => ({
  useYtDlpKernelStatus: () => ({ retry: () => {}, status: { ready: true } })
}))
vi.mock('../../src/renderer/src/legacy/RendererBinding.entry.ts', async (load) => ({
  ...(await load()),
  getVisibleRendererDocument: () => state.document
}))
vi.mock('../../src/renderer/src/lib/foundation.ts', async (load) => {
  const actual = await load()
  return {
    ...actual,
    foundationClients: {
      ...actual.foundationClients,
      app: { ...actual.foundationClients.app, getVersion: async () => '1.2.3' },
      window: { ...actual.foundationClients.window, isMaximized: () => state.maximized() }
    }
  }
})

// Unlike browsers, happy-dom rejects a cancelled animation as an unhandled error.
Reflect.deleteProperty(Element.prototype, 'animate')

const wait = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 15_000 })
const button = (name) =>
  [...document.querySelectorAll('button')].find(
    (item) => (item.getAttribute('aria-label') ?? item.textContent.trim()) === name
  )
const area = (id) => document.querySelector(`[data-scroll-restoration-id="${id}"]`)
const emit = (channel) => {
  for (const callback of state.listeners.get(channel) ?? []) {
    callback()
  }
}

beforeEach(() => {
  state.broken.clear()
  state.sent.length = 0
  state.listeners.clear()
  state.maximized = async () => false
})

const app = (check) =>
  Effect.scoped(
    Effect.gen(function* () {
      // The desktop document lives in module state and closes with each test.
      vi.resetModules()
      const unused = () => Effect.die('unexpected subscription operation')
      const transport = yield* makeMergedTransport('visible', {
        listen: () => () => {},
        service: {
          list: Effect.succeed([]),
          changes: Stream.never,
          create: unused,
          createCompatibility: unused,
          queueItem: unused,
          refresh: unused,
          remove: unused,
          resolve: unused,
          update: unused,
          updateCompatibility: unused
        }
      })
      state.document = transport.document
      const ipcRenderer = {
        invoke: async (channel) => (channel.includes('istory') ? [] : null),
        on: () => () => {},
        removeListener: () => {},
        send: () => {}
      }
      vi.stubGlobal('electron', { ipcRenderer, process: { platform: 'linux' } })
      vi.stubGlobal('api', {
        on: (channel, callback) => {
          const wrapper = (...args) => callback(...args)
          const group = state.listeners.get(channel) ?? new Set()
          state.listeners.set(channel, group.add(wrapper))
          return wrapper
        },
        removeListener: (channel, wrapper) => state.listeners.get(channel)?.delete(wrapper),
        send: (...args) => state.sent.push(args)
      })
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host, { onCaughtError: () => {} })
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          vi.unstubAllGlobals()
        })
      )
      yield* fromPromise(async () => {
        const { default: i18n } = await import('../../src/renderer/src/i18n.ts')
        const { default: App } = await import('../../src/renderer/src/App.tsx')
        const { desktopRouter: router } = await import('../../src/renderer/src/router.tsx')
        await i18n.changeLanguage('en')
        await router.navigate({ to: '/' })
        root.render(createElement(Provider, { store: createStore() }, createElement(App)))
        await wait(() => expect(host.textContent).toContain('Home page'))
        await check({ host, i18n, router })
      })
    })
  )

it.live(
  'keeps the window frame around a failed page and clears the error',
  () =>
    app(async ({ host, i18n, router }) => {
      const { rememberAppVersion } = await import(
        '../../src/renderer/src/components/error/report-renderer-error.ts'
      )
      rememberAppVersion('1.2.3')
      state.broken.add('About page')
      await router.navigate({ to: '/about' })
      await wait(() => expect(host.textContent).toContain(en.error.title))
      expect(host.textContent).toContain('About page is broken')
      // TanStack's own error screen offers this button.
      expect(button('Hide Error') ?? button('Show Error')).toBeUndefined()
      expect(button(en.menu.home)).toBeTruthy()
      expect(button(en.transcript.export.close)).toBeTruthy()
      expect(area('main').textContent).toContain(en.error.title)
      expect(
        state.sent.filter(([channel]) => channel === 'error:renderer').map(([, data]) => data)
      ).toEqual([
        expect.objectContaining({
          context: expect.objectContaining({ version: '1.2.3' }),
          error: expect.objectContaining({ message: 'About page is broken' })
        })
      ])

      await i18n.changeLanguage('ar')
      await wait(() => expect(host.textContent).toContain(ar.error.title))
      await i18n.changeLanguage('en')

      // Another page clears it through the sidebar that survived.
      button(en.menu.home).click()
      await wait(() => expect(host.textContent).toContain('Home page'))
      expect(host.textContent).not.toContain(en.error.title)

      // Trying again clears it once the page works.
      await router.navigate({ to: '/about' })
      await wait(() => expect(host.textContent).toContain(en.error.title))
      state.broken.clear()
      button(en.kernelPreparation.retry).click()
      await wait(() => expect(host.textContent).not.toContain(en.error.title))
      expect(area('main').textContent).toContain('About page')
    }),
  60_000
)

it.live(
  'draws a title bar for a failed Settings page, which owns its title bar',
  () =>
    app(async ({ host, router }) => {
      state.broken.add('Settings page')
      await router.navigate({ to: '/settings' })
      await wait(() => expect(host.textContent).toContain(en.error.title))
      expect(button(en.transcript.export.close)).toBeTruthy()
      expect(button(en.menu.home)).toBeTruthy()
    }),
  60_000
)

it.live(
  'opens pages and sections at the top, and restores the position on Back',
  () =>
    app(async ({ router }) => {
      const scroll = (id, top) => {
        const element = area(id)
        element.scrollTop = top
        element.dispatchEvent(new Event('scroll'))
      }
      const settled = () => new Promise((resolve) => setTimeout(resolve, 60))

      scroll('main', 400)
      await router.navigate({ to: '/parties' })
      await wait(() => expect(area('main').scrollTop).toBe(0))

      // A search-only change keeps the place when it asks to, as filters and dialogs do.
      scroll('main', 250)
      await router.navigate({ to: '/parties', search: { link: 'x' }, resetScroll: false })
      await settled()
      expect(area('main').scrollTop).toBe(250)

      router.history.back()
      router.history.back()
      await wait(() => expect(router.state.location.pathname).toBe('/'))
      await wait(() => expect(area('main').scrollTop).toBe(400))

      await router.navigate({ to: '/settings', search: { tab: 'general' } })
      await wait(() => expect(area('settings')).toBeTruthy())
      scroll('settings', 300)
      await router.navigate({ to: '/settings', search: { tab: 'cookies' } })
      await wait(() => expect(area('settings').scrollTop).toBe(0))
      router.history.back()
      await wait(() => expect(area('settings').scrollTop).toBe(300))
    }),
  60_000
)

it.live(
  'reads the window state on mount, follows its events and removes its listeners',
  () => {
    state.maximized = async () => true
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    return app(async ({ router }) => {
      await wait(() => expect(button(en.controls.restore)).toBeTruthy())
      expect(button(en.controls.minimize)).toBeTruthy()
      emit('window-unmaximized')
      await wait(() => expect(button(en.controls.maximize)).toBeTruthy())
      emit('window-maximized')
      await wait(() => expect(button(en.controls.restore)).toBeTruthy())

      // Settings removes the layout's title bar; the stand-in draws none.
      await router.navigate({ to: '/settings' })
      await wait(() => expect(button(en.controls.restore)).toBeUndefined())
      expect(state.listeners.get('window-maximized').size).toBe(0)
      expect(state.listeners.get('window-unmaximized').size).toBe(0)
    })
  },
  60_000
)

it.live(
  'mirrors the sidebar tooltip and the document when the language changes',
  () =>
    app(async ({ i18n }) => {
      const side = async (name) => {
        const target = button(name)
        target.focus()
        await wait(() =>
          expect(document.querySelector('[data-slot="tooltip-content"]')).toBeTruthy()
        )
        const result = document
          .querySelector('[data-slot="tooltip-content"]')
          .getAttribute('data-side')
        target.blur()
        await wait(() => expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull())
        return result
      }
      expect(await side(en.menu.about)).toBe('right')
      await i18n.changeLanguage('ar')
      await wait(() => expect(button(ar.menu.about)).toBeTruthy())
      expect(document.documentElement.dir).toBe('rtl')
      expect(await side(ar.menu.about)).toBe('left')
      await i18n.changeLanguage('en')
    }),
  60_000
)
