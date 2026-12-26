// @vitest-environment happy-dom

/**
 * The real settings screen, cookie panel and transcription panels on the real settings store.
 * Only the main process and the panels of other test files are stubs.
 */
import { afterEach, beforeEach, describe, expect, it } from '@effect/vitest'
import { unconfiguredCookieHealth } from '@vidbee/downloader-core/cookie-setup'
import * as Effect from 'effect/Effect'
import * as AtomRegistry from 'effect/reactivity/AtomRegistry'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }

const main = vi.hoisted(() => ({
  settings: {},
  saves: [],
  farewells: [],
  answer: null,
  tab: 'advanced',
  navigate: () => undefined,
  ipc: {},
  registry: null,
  atoms: null,
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))

vi.mock('sonner', () => ({ toast: main.toast }))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original()),
  useNavigate: () => (to) => main.navigate(to),
  useRouteContext: () => ({ platform: 'darwin' }),
  useSearch: () => ({ tab: main.tab })
}))
// Their icons need a bundler plugin that Vitest does not load.
vi.mock('../../src/renderer/src/components/settings/asr-family-icon.js', () => ({
  AsrFamilyIcon: () => null
}))
vi.mock('../../src/renderer/src/components/ui/title-bar.js', () => ({ TitleBar: () => null }))
vi.mock('../../src/renderer/src/lib/logger.js', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: new Proxy({}, { get: (_target, group) => main.ipc[group] ?? {} }),
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../src/renderer/src/lib/transcript-routes.js', () => ({
  transcriptActions: () => ({
    getModelStatus: () => Promise.reject(new Error('no models in this test')),
    getCloudModels: () => main.ipc.cloudModels()
  })
}))
vi.mock('../../src/renderer/src/legacy/document.js', () => ({
  beforeDocumentCloses: (farewell) => {
    main.farewells.push(farewell)
    return () => {
      main.farewells = main.farewells.filter((other) => other !== farewell)
    }
  },
  getDesktopDocument: () => ({
    atoms: main.atoms,
    registry: main.registry,
    storage: {
      write: (atom, value) => main.registry.set(atom, value),
      capture: (atom, value) => ({
        release: () => undefined,
        restore: () => main.registry.set(atom, value)
      })
    }
  })
}))
vi.mock('../../src/renderer/src/lib/foundation.js', () => ({
  foundationClients: { app: { getPlatform: async () => 'linux' } },
  foundationEffects: () => ({
    settings: {
      getAll: Effect.sync(() => ({ ...main.settings })),
      set: (key, value) =>
        Effect.tryPromise(async () => {
          main.saves.push([key, value])
          await main.answer?.(key, value)
          main.settings = { ...main.settings, [key]: value }
        })
    }
  }),
  isFoundationDeparture: () => false,
  runFoundationEffect: (effect, recover) => Effect.runPromise(effect).catch(recover)
}))

const { makeFoundationAtoms } = await import('../../src/renderer/src/runtime/Foundation.atoms.js')
main.registry = AtomRegistry.make()
main.atoms = makeFoundationAtoms()
const { defaultSettings } = await import('../../src/shared/types/index.js')
const { default: i18n } = await import('../../src/renderer/src/i18n.js')
const { SettingsScreen } = await import('../../src/renderer/src/pages/SettingsScreen.js')
const { CookiesSetupPanel } = await import(
  '../../src/renderer/src/components/settings/CookiesSetupPanel.js'
)
const { AsrModelPicker, CloudTranscriptionSettings } = await import(
  '../../src/renderer/src/composition/AsrSettings.js'
)
const { loadSettingsAtom, settingsAtom } = await import('../../src/renderer/src/store/settings.js')

const Empty = () => null
const panels = {
  AccountPanel: Empty,
  AiPromptsPanel: Empty,
  AiProvidersPanel: Empty,
  AsrModelPicker,
  CloudTranscriptionSettings,
  CookiesSetupPanel,
  McpPanel: Empty
}
vi.setConfig({ testTimeout: 40_000 })
const until = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 10_000 })
const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
const type = (input, text) => {
  setValue.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const leave = (input) => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
const press = (element, key) =>
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

/** Read the accessible name in the order browsers use. */
const nameOf = (element) => {
  const byId = (ids) =>
    ids
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim()
  const labelledBy = element.getAttribute('aria-labelledby')
  if (labelledBy) {
    return byId(labelledBy)
  }
  const label = element.id && document.querySelector(`label[for="${element.id}"]`)
  return element.getAttribute('aria-label') ?? label?.textContent ?? ''
}
const named = (selector, name) =>
  [...document.querySelectorAll(selector)].find((element) => nameOf(element) === name)
const field = (name) => named('input:not([type="checkbox"])', name)
const errorOf = (input) =>
  (input.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id))
    .find((element) => element?.getAttribute('role') === 'alert')?.textContent

let screen
const show = async (tab, settings = {}) => {
  main.tab = tab
  main.navigate = ({ search }) => {
    main.tab = search.tab
    screen.render()
  }
  main.settings = { ...defaultSettings, language: 'en', ...settings }
  main.registry.set(main.atoms.settings, main.settings)
  const store = createStore()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = () =>
    root.render(createElement(Provider, { store }, createElement(SettingsScreen, { panels })))
  render()
  screen = {
    store,
    render,
    /** What `settings:changed` does: read all settings again. */
    reload: () => store.set(loadSettingsAtom),
    close: () => {
      root.unmount()
      host.remove()
    }
  }
  await until(() => expect(host.textContent).toContain(en.settings.title))
  await settle()
  return screen
}

/** Type quickly while other changes make the settings reload after each keystroke. */
const typeWithReloads = async (input, text) => {
  for (let end = 1; end <= text.length; end++) {
    type(input, text.slice(0, end))
    const reload = screen.reload()
    if (end % 3 === 0) {
      await reload
    }
  }
  await settle()
}

const choose = async (name, option) => {
  const trigger = named('[role="combobox"], [aria-haspopup="listbox"]', name)
  expect(trigger, name).toBeDefined()
  press(trigger, 'ArrowDown')
  const item = () =>
    [...document.querySelectorAll('[role="option"]')].find((node) => node.textContent === option)
  await until(() => expect(item()).toBeDefined())
  press(item(), 'Enter')
}

beforeEach(async () => {
  window.api = { on: () => vi.fn(), removeListener: vi.fn() }
  main.saves = []
  main.answer = null
  main.ipc = {
    ai: { checkTubeAlfredKey: async () => ({ status: 'notSaved' }) },
    browserCookies: {
      getBrowserProfilePath: vi.fn(async () => 'Detected'),
      getExtensionConnection: async () => ({ connected: false, sites: [], sources: [] }),
      inspectCookieHealth: vi.fn(async () => unconfiguredCookieHealth()),
      validateBrowserProfilePath: vi.fn(async () => ({ valid: true }))
    },
    fs: {},
    cloudModels: async () => ({ defaultModelId: '', models: [] })
  }
  await i18n.changeLanguage('en')
})
afterEach(() => {
  screen?.close()
  screen = undefined
  vi.clearAllMocks()
})

describe('proxy field', () => {
  it('keeps every typed character during reloads and saves once when it is left', async () => {
    await show('advanced')
    const input = field(en.settings.proxy)
    await typeWithReloads(input, ' socks5://127.0.0.1:1080 ')
    expect(input.value).toBe(' socks5://127.0.0.1:1080 ')
    expect(main.saves).toEqual([])
    leave(input)
    await until(() => expect(main.saves).toEqual([['proxy', 'socks5://127.0.0.1:1080']]))
    await screen.reload()
    await until(() => expect(input.value).toBe('socks5://127.0.0.1:1080'))
  })

  it('saves on Enter, and Escape restores the saved address', async () => {
    await show('advanced', { proxy: 'http://saved:1' })
    const input = field(en.settings.proxy)
    type(input, 'http://other:2')
    await settle()
    press(input, 'Escape')
    await until(() => expect(input.value).toBe('http://saved:1'))
    leave(input)
    expect(main.saves).toEqual([])
    type(input, 'http://other:2')
    press(input, 'Enter')
    leave(input)
    await settle()
    expect(main.saves).toEqual([['proxy', 'http://other:2']])
  })

  it('explains a wrong address and keeps it unsaved until it is corrected', async () => {
    await show('advanced')
    const input = field(en.settings.proxy)
    type(input, 'ftp://127.0.0.1:1080')
    leave(input)
    await until(() => expect(errorOf(input)).toBe(en.settings.proxyInvalid))
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.value).toBe('ftp://127.0.0.1:1080')
    expect(main.saves).toEqual([])
    expect(main.toast.error).not.toHaveBeenCalled()
    type(input, 'http://127.0.0.1:1080')
    leave(input)
    await until(() => expect(main.saves).toEqual([['proxy', 'http://127.0.0.1:1080']]))
    expect(errorOf(input)).toBeUndefined()
  })

  it('saves an address without a scheme as an HTTP proxy', async () => {
    await show('advanced')
    const input = field(en.settings.proxy)
    type(input, ' 127.0.0.1:1080 ')
    leave(input)
    await until(() => expect(main.saves).toEqual([['proxy', 'http://127.0.0.1:1080']]))
    await until(() => expect(input.value).toBe('http://127.0.0.1:1080'))
    expect(errorOf(input)).toBeUndefined()
  })

  it('reports a refused address that is lost with the section or the page', async () => {
    const reported = [en.settings.proxy, { description: en.settings.proxyInvalid }]
    await show('advanced')
    type(field(en.settings.proxy), 'ftp://host:1')
    ;[...document.querySelectorAll('[role="tab"]')]
      .find((tab) => tab.textContent === en.settings.general)
      .click()
    await until(() => expect(main.toast.error.mock.calls).toEqual([reported]))
    screen.close()
    await show('advanced')
    type(field(en.settings.proxy), 'ftp://host:2')
    screen.close()
    await until(() => expect(main.toast.error.mock.calls).toEqual([reported, reported]))
    expect(main.saves).toEqual([])
  })

  it('saves text that is still being edited when the user opens another section', async () => {
    await show('advanced')
    type(field(en.settings.proxy), 'socks4://host:1')
    ;[...document.querySelectorAll('[role="tab"]')]
      .find((tab) => tab.textContent === en.settings.general)
      .click()
    await until(() => expect(main.saves).toEqual([['proxy', 'socks4://host:1']]))
  })

  it('saves text that is still being edited when the window closes', async () => {
    await show('advanced')
    type(field(en.settings.proxy), 'http://host:1')
    for (const farewell of main.farewells) {
      farewell()
    }
    await until(() => expect(main.saves).toEqual([['proxy', 'http://host:1']]))
    screen.close()
    expect(main.farewells).toEqual([])
    expect(main.saves).toHaveLength(1)
  })

  it('keeps the text and shows an error when the save fails', async () => {
    await show('advanced')
    main.answer = () => Promise.reject(new Error('disk full'))
    const input = field(en.settings.proxy)
    type(input, 'http://host:1')
    leave(input)
    await until(() => expect(main.toast.error).toHaveBeenCalledWith(en.settings.saveError))
    await until(() => expect(input.value).toBe('http://host:1'))
    expect(screen.store.get(settingsAtom).proxy).toBe(defaultSettings.proxy)
    main.answer = null
    press(input, 'Enter')
    await until(() => expect(main.settings.proxy).toBe('http://host:1'))
  })

  it('shows a new saved address instead of text that could not be saved', async () => {
    await show('advanced')
    main.answer = () => Promise.reject(new Error('disk full'))
    const input = field(en.settings.proxy)
    type(input, 'http://host:1')
    leave(input)
    await until(() => expect(main.toast.error).toHaveBeenCalledOnce())
    await until(() => expect(input.value).toBe('http://host:1'))
    main.settings = { ...main.settings, proxy: 'http://other:2' }
    screen.reload()
    await until(() => expect(input.value).toBe('http://other:2'))
  })
})

describe('open section', () => {
  const heading = () => document.querySelector('h2').textContent
  const choose = (name) =>
    [...document.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === name).click()

  // The router stores the scroll position when the address changes. A section that changed before
  // that would lose it, and Back would open the old section at the top.
  it('changes only with the address', async () => {
    await show('advanced')
    const navigate = main.navigate
    const requests = []
    main.navigate = (to) => requests.push(to)
    choose(en.settings.general)
    await settle()
    expect(requests).toEqual([{ search: { tab: 'general' }, to: '/settings' }])
    expect(heading()).toBe(en.settings.advanced)
    navigate(requests[0])
    await until(() => expect(heading()).toBe(en.settings.general))
  })

  it('is General when the address names none', async () => {
    await show(undefined)
    expect(heading()).toBe(en.settings.general)
  })
})

describe('browser profile field', () => {
  const profile = () => field(en.settings.browserForCookiesProfile)

  it('accepts a profile name with a space during reloads and saves it once', async () => {
    await show('cookies', { browserForCookies: 'chromium:Default' })
    await until(() => expect(profile()).toBeDefined())
    await typeWithReloads(profile(), 'Profile 1')
    expect(profile().value).toBe('Profile 1')
    expect(main.saves).toEqual([])
    leave(profile())
    await until(() => expect(main.saves).toEqual([['browserForCookies', 'chromium:Profile 1']]))
  })

  it('leaves an emptied profile empty', async () => {
    await show('cookies', { browserForCookies: 'chromium:Default' })
    await until(() => expect(profile()).toBeDefined())
    type(profile(), '')
    leave(profile())
    await until(() => expect(main.saves).toHaveLength(1))
    await screen.reload()
    await settle()
    expect(profile().value).toBe('')
    expect(main.ipc.browserCookies.getBrowserProfilePath).not.toHaveBeenCalled()
    expect(main.saves).toHaveLength(1)
  })

  it('detects the profile when a browser is chosen, and does not put a typed one on it', async () => {
    await show('cookies', { browserForCookies: 'chromium:Default' })
    await until(() => expect(profile()).toBeDefined())
    await choose(en.settings.cookiesSetup.browserTitle, 'Firefox')
    await until(() => expect(main.settings.browserForCookies).toBe('firefox:Detected'))
    expect(main.toast.success).toHaveBeenCalledTimes(1)
  })

  it('does not report success when the browser was not saved', async () => {
    await show('cookies')
    main.answer = (key) =>
      key === 'browserForCookies' ? Promise.reject(new Error('disk full')) : undefined
    await choose(en.settings.cookiesSetup.browserTitle, 'Firefox')
    await until(() => expect(main.toast.error).toHaveBeenCalledWith(en.settings.saveError))
    expect(main.toast.success).not.toHaveBeenCalled()
  })

  it('shows the profile warning as text that belongs to the field', async () => {
    main.ipc.browserCookies.validateBrowserProfilePath = async () => ({
      valid: false,
      reason: 'profileNotFound'
    })
    await show('cookies', { browserForCookies: 'chromium:Gone' })
    await until(() => {
      const id = profile()?.getAttribute('aria-describedby')
      expect(document.getElementById(id)?.textContent).toContain(
        en.settings.browserForCookiesProfileInvalidProfile
      )
    })
  })

  it('shows only the answer of the latest health check', async () => {
    const answers = []
    main.ipc.browserCookies.inspectCookieHealth = ({ profile: name }) => {
      const answer = Promise.withResolvers()
      answers.push({ name, ...answer })
      return answer.promise
    }
    await show('cookies', { browserForCookies: 'chromium:Default' })
    await until(() => expect(profile()).toBeDefined())
    type(profile(), 'Work')
    leave(profile())
    await until(() => expect(answers.at(-1).name).toBe('Work'))
    const health = (label) => ({
      source: 'browser',
      browser: 'chromium',
      status: 'ok',
      sites: [{ id: label, label, status: 'ok' }]
    })
    answers.at(-1).resolve(health('new-site'))
    await until(() => expect(document.body.textContent).toContain('new-site'))
    for (const answer of answers.slice(0, -1)) {
      answer.resolve(health('old-site'))
    }
    await settle()
    expect(document.body.textContent).toContain('new-site')
    expect(document.body.textContent).not.toContain('old-site')
  })
})

describe('save outcome', () => {
  it('turns a switch back and says so when the save fails', async () => {
    await show('advanced', { shareWatermark: false })
    main.answer = () => Promise.reject(new Error('disk full'))
    const control = () => named('[role="switch"]', en.settings.shareWatermark)
    control().click()
    await until(() => expect(main.toast.error).toHaveBeenCalledWith(en.settings.saveError))
    expect(main.saves).toEqual([['shareWatermark', true]])
    await until(() => expect(control().getAttribute('aria-checked')).toBe('false'))
  })

  it('stays quiet when a reload arrives during a save that works', async () => {
    await show('advanced', { shareWatermark: false })
    main.answer = () => screen.reload()
    named('[role="switch"]', en.settings.shareWatermark).click()
    await until(() => expect(main.settings.shareWatermark).toBe(true))
    await settle()
    expect(main.toast.error).not.toHaveBeenCalled()
  })

  it('changes the language only after it was saved', async () => {
    await show('general')
    main.answer = () => Promise.reject(new Error('disk full'))
    await choose(en.settings.language, 'Deutsch')
    await until(() => expect(main.toast.error).toHaveBeenCalledTimes(1))
    expect(i18n.language).toBe('en')
    main.answer = null
    await choose(en.settings.language, 'Deutsch')
    await until(() => expect(i18n.language).toBe('de'))
    expect(main.settings.language).toBe('de')
  })
})

describe('texts and names', () => {
  it('describes cloud transcription truthfully and hides local models', async () => {
    await show('transcribe', { transcriptionProvider: 'cloud' })
    const text = () => document.body.textContent
    await until(() =>
      expect(text()).toContain(en.settings.autoTranscribeAfterDownloadCloudDescription)
    )
    expect(text()).toContain(en.settings.maxConcurrentTranscriptionsCloudDescription)
    expect(text()).not.toContain(en.settings.autoTranscribeAfterDownloadDescription)
    screen.close()
    await show('transcribe', { transcriptionProvider: 'local' })
    await until(() => expect(text()).toContain(en.settings.autoTranscribeAfterDownloadDescription))
    expect(text()).not.toContain(en.settings.autoTranscribeAfterDownloadCloudDescription)
  })

  for (const tab of ['general', 'cookies', 'providers', 'transcribe', 'advanced']) {
    it(`names every control in the ${tab} section`, async () => {
      await show(tab, { browserForCookies: 'chromium:Default', downloadSubtitles: true })
      const controls = [
        ...document.querySelectorAll(
          '[role="switch"], [role="combobox"], [aria-haspopup="listbox"], input:not([type="checkbox"]):not([aria-hidden="true"])'
        )
      ]
      expect(controls.length).toBeGreaterThan(0)
      const unnamed = controls.filter((control) => nameOf(control).trim() === '')
      expect(unnamed.map((control) => control.outerHTML)).toEqual([])
    })
  }
})
