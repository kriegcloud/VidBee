// @vitest-environment happy-dom

/** The AI, MCP and account panels while the main process answers late, wrongly or not at all. */
import { afterEach, beforeEach, describe, expect, it } from '@effect/vitest'
import { MotionGlobalConfig } from 'framer-motion'
import { createInstance } from 'i18next'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }

const main = vi.hoisted(() => ({
  ipc: {},
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('sonner', () => ({ toast: main.toast }))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original()),
  useNavigate: () => vi.fn()
}))
vi.mock('../../src/renderer/src/lib/logger.js', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: new Proxy({}, { get: (_target, group) => main.ipc[group] ?? {} }),
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../src/renderer/src/components/settings/ai-provider-icon.js', () => ({
  AiProviderIcon: () => null
}))
const settings = '../../src/renderer/src/components/settings'
const { AiPromptsPanel } = await import(`${settings}/AiPromptsPanel.js`)
const { AiProvidersPanel } = await import(`${settings}/AiProvidersPanel.js`)
const { McpPanel } = await import(`${settings}/McpPanel.js`)
const { AccountPanel } = await import(`${settings}/AccountPanel.js`)
const { TubeAlfredSettings } = await import(`${settings}/TubeAlfredSettings.js`)
const { CloudTranscriptionSettings } = await import(`${settings}/CloudTranscriptionSettings.js`)

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  interpolation: { escapeValue: false },
  resources: { en: { translation: en } }
})
vi.setConfig({ testTimeout: 40_000 })
// The simulated page cancels a running animation with an error when the panel closes.
MotionGlobalConfig.skipAnimations = true
const until = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 10_000 })
const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
const text = () => document.body.textContent
const button = (label) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent === label)
const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`)
const field = (label) =>
  document.getElementById(
    [...document.querySelectorAll('label')].find((node) => node.textContent === label).htmlFor
  )
const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
const type = (input, value) => {
  setValue.call(input, value)
  // The model list opens for typed text, not for a value without a kind of input.
  input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
}
const alert = () => document.querySelector('[role="alert"]')?.textContent

const listeners = new Map()
const listen = (name) => (callback) => {
  listeners.set(name, callback)
  return () => listeners.delete(name)
}
const send = (name, value) => listeners.get(name)(value)

let close
const show = (component, props) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  root.render(
    createElement(
      Provider,
      { store: createStore() },
      createElement(I18nextProvider, { i18n }, createElement(component, props))
    )
  )
  close = () => {
    root.unmount()
    host.remove()
    document.body.replaceChildren()
  }
}

const user = { id: 'user', name: 'Fixture User', email: 'user@example.test', image: null }
const snapshot = { activeProviderId: null, cloudModelId: null, prompts: [], providers: [] }
const status = {
  enabled: true,
  running: true,
  url: 'http://127.0.0.1:1',
  configPath: '/fixture/mcp.json',
  toolCount: 0,
  httpConfig: '{}'
}

beforeEach(() => {
  listeners.clear()
  window.api = {
    on: (name, callback) => {
      listeners.set(name, callback)
      return callback
    },
    removeListener: (name, callback) => {
      if (listeners.get(name) === callback) {
        listeners.delete(name)
      }
    }
  }
  window.getUser = vi.fn(async () => null)
  window.requestAuth = vi.fn(async () => {})
  window.onAuthenticated = listen('authenticated')
  window.onUserUpdated = listen('userUpdated')
  // Several components listen for the same failure.
  const failed = new Set()
  listeners.set('authError', (error) => {
    for (const callback of failed) {
      callback(error)
    }
  })
  window.onAuthError = (callback) => {
    failed.add(callback)
    return () => failed.delete(callback)
  }
  main.ipc = {
    account: { getAiCredits: async () => null },
    ai: { getSnapshot: async () => snapshot, getCloudModels: async () => ({ models: [] }) },
    mcp: { getCapabilities: async () => [], getStatus: async () => status }
  }
})
afterEach(() => {
  close?.()
  vi.clearAllMocks()
})

describe('settings that could not be loaded', () => {
  const panels = [
    [
      'AI providers',
      AiProvidersPanel,
      'ai',
      'getSnapshot',
      'settings:changed',
      en.settings.ai.loadError
    ],
    [
      'AI prompts',
      AiPromptsPanel,
      'ai',
      'getSnapshot',
      'ai:settings-changed',
      en.settings.ai.loadError
    ],
    ['MCP', McpPanel, 'mcp', 'getStatus', 'settings:changed', en.settings.mcp.loadError]
  ]
  for (const [name, panel, group, method, event, message] of panels) {
    it(`${name}: shows loading, then the failure, and loads again on request`, async () => {
      const works = main.ipc[group][method]
      const first = Promise.withResolvers()
      const read = vi.fn(() => first.promise)
      main.ipc[group][method] = read
      show(panel)
      await until(() => expect(read).toHaveBeenCalled())
      expect(alert()).toBeUndefined()
      first.reject(new Error('main process is busy'))
      await until(() => expect(alert()).toBe(message))
      read.mockImplementation(works)
      button(en.transcript.retry).click()
      await until(() => expect(alert()).toBeUndefined())
      expect(button(en.transcript.retry)).toBeUndefined()
    })

    it(`${name}: a settings change that loads clears the failure`, async () => {
      const works = main.ipc[group][method]
      main.ipc[group][method] = () => Promise.reject(new Error('main process is busy'))
      show(panel)
      await until(() => expect(alert()).toBe(message))
      main.ipc[group][method] = works
      send(event)
      await until(() => expect(alert()).toBeUndefined())
    })
  }

  it('calls no provider "in use" before the settings are known', async () => {
    window.getUser = async () => user
    const read = Promise.withResolvers()
    main.ipc.ai.getSnapshot = () => read.promise
    show(AiProvidersPanel)
    await until(() => expect(button(en.settings.account.signIn)).toBeUndefined())
    await settle()
    expect(text()).not.toContain(en.settings.ai.inUse)
    read.resolve(snapshot)
    await until(() => expect(text()).toContain(en.settings.ai.inUse))
  })
})

describe('sign in', () => {
  for (const [name, panel] of [
    ['account', AccountPanel],
    ['AI providers', AiProvidersPanel]
  ]) {
    it(`${name}: the page can be opened again when the browser was closed`, async () => {
      const opening = Promise.withResolvers()
      window.requestAuth = vi.fn(() => opening.promise)
      show(panel)
      await until(() => expect(button(en.settings.account.signIn)).toBeDefined())
      button(en.settings.account.signIn).click()
      await until(() => expect(button(en.settings.account.signingIn).disabled).toBe(true))
      opening.resolve()
      await until(() => expect(button(en.settings.account.openAgain)?.disabled).toBe(false))
      expect(text()).toContain(en.settings.account.continueInBrowser)
      button(en.settings.account.openAgain).click()
      await until(() => expect(window.requestAuth).toHaveBeenCalledTimes(2))
      send('authError', 'refused')
      await until(() => expect(button(en.settings.account.signIn)?.disabled).toBe(false))
    })
  }

  it('returns to the start when the browser did not open', async () => {
    window.requestAuth = () => Promise.reject(new Error('no browser'))
    show(AccountPanel)
    await until(() => expect(button(en.settings.account.signIn)).toBeDefined())
    button(en.settings.account.signIn).click()
    await until(() => expect(alert()).toBe(en.settings.account.error))
    expect(button(en.settings.account.signIn).disabled).toBe(false)
  })
})

describe('account lists', () => {
  const invited = (id) => ({
    id,
    name: `Friend ${id}`,
    image: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    rewardCredits: 1
  })
  const overview = (items, nextCursor) => ({
    credits: null,
    reservations: [],
    invitationOverview: {
      code: 'FIXTURE',
      inviteUrl: 'https://example.test/invite',
      invitedUsers: 3,
      earnedCredits: 3
    },
    invitedUsers: { items, nextCursor },
    giftedCreditRecords: { items: [], nextCursor: null }
  })
  const friends = () => (text().match(/Friend \d/g) ?? []).map((match) => match.slice(7))

  beforeEach(() => {
    window.getUser = async () => user
    main.ipc.account.getOverview = async () => overview([invited('1'), invited('2')], 'next')
  })

  it('reports a failed page, tries it again, and shows no row twice', async () => {
    const page = Promise.withResolvers()
    const load = vi.fn(() => page.promise)
    main.ipc.account.getInvitedUsers = load
    show(AccountPanel)
    await until(() => expect(button(en.settings.account.loadMore)).toBeDefined())
    button(en.settings.account.loadMore).click()
    await until(() => expect(button(en.settings.account.loadMore).disabled).toBe(true))
    button(en.settings.account.loadMore).click()
    expect(load).toHaveBeenCalledTimes(1)
    page.reject(new Error('offline'))
    await until(() => expect(alert()).toBe(en.settings.account.loadMoreError))
    load.mockResolvedValue({ items: [invited('2'), invited('3')], nextCursor: null })
    button(en.transcript.retry).click()
    await until(() => expect(friends()).toEqual(['1', '2', '3']))
    expect(load).toHaveBeenLastCalledWith('next')
    expect(button(en.settings.account.loadMore)).toBeUndefined()
  })

  it('ignores a page that belongs to the previous account', async () => {
    const page = Promise.withResolvers()
    main.ipc.account.getInvitedUsers = () => page.promise
    show(AccountPanel)
    await until(() => expect(button(en.settings.account.loadMore)).toBeDefined())
    button(en.settings.account.loadMore).click()
    main.ipc.account.getOverview = async () => overview([invited('9')], null)
    send('userUpdated', { ...user, id: 'other' })
    await until(() => expect(friends()).toEqual(['9']))
    page.resolve({ items: [invited('3')], nextCursor: null })
    await settle()
    expect(friends()).toEqual(['9'])
  })

  it('says so when the invitation link was not copied', async () => {
    show(AccountPanel)
    await until(() => expect(button(en.settings.account.copyInviteLink)).toBeDefined())
    const write = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValue(new Error('not focused'))
    button(en.settings.account.copyInviteLink).click()
    await until(() =>
      expect(main.toast.error).toHaveBeenCalledWith(en.settings.account.copyInviteError)
    )
    expect(button(en.settings.account.inviteCopied)).toBeUndefined()
    write.mockRestore()
  })
})

describe('cloud transcription', () => {
  const box =
    (tag) =>
    ({ children, className, id, role }) =>
      createElement(tag, { className, id, role }, children)
  const ports = {
    ...Object.fromEntries(
      ['Item', 'ItemActions', 'ItemContent', 'ItemDescription', 'ItemGroup', 'ItemTitle']
        .concat(['Select', 'SelectContent', 'SelectItem', 'SelectTrigger', 'SelectValue'])
        .map((name) => [name, box(name === 'ItemDescription' ? 'p' : 'div')])
    ),
    Button: ({ children, disabled, onClick }) =>
      createElement('button', { disabled, onClick, type: 'button' }, children),
    showError: vi.fn(),
    signIn: vi.fn()
  }
  const model = { id: 'cloud', name: 'Fixture Cloud', creditsPerSecond: 1 }
  const open = (account, readCatalog) =>
    show(CloudTranscriptionSettings, {
      onChange: vi.fn(),
      onOpenAccount: vi.fn(),
      ports: { ...ports, readCatalog, useAccount: () => account },
      settings: { transcriptionProvider: 'cloud', cloudTranscriptionModelId: 'cloud' }
    })
  const signedIn = { user, loading: false, credits: { remainingCredits: 5 } }

  it('is not loading while nobody is signed in', async () => {
    const read = vi.fn()
    open({ user: null, loading: false, credits: null }, read)
    await until(() => expect(text()).toContain(en.settings.cloudTranscription.signInDescription))
    expect(text()).not.toContain(en.download.loading)
    expect(read).not.toHaveBeenCalled()
  })

  it('stops loading on a failure, reports it, and tries again', async () => {
    const catalog = Promise.withResolvers()
    const read = vi.fn(() => catalog.promise)
    open(signedIn, read)
    await until(() => expect(read).toHaveBeenCalled())
    expect(text()).toContain(en.download.loading)
    catalog.reject(new Error('offline'))
    await until(() => expect(alert()).toBe(en.settings.cloudTranscription.unavailable))
    expect(text()).not.toContain(en.download.loading)
    read.mockResolvedValue({ defaultModelId: 'cloud', models: [model] })
    button(en.transcript.retry).click()
    await until(() => expect(text()).toContain('Fixture Cloud'))
    expect(alert()).toBeUndefined()
  })

  it('treats a model that is gone as a notice, not as a failure', async () => {
    open(signedIn, async () => ({ defaultModelId: 'new', models: [{ ...model, id: 'new' }] }))
    await until(() => expect(text()).toContain(en.settings.cloudTranscription.modelUnavailable))
    expect(alert()).toBeUndefined()
  })
})

it('shows a translated sentence and the clean technical detail when a provider is refused', async () => {
  const provider = {
    id: 'one',
    groupId: 'group',
    presetId: 'custom',
    name: 'Fixture',
    baseUrl: 'https://ai.example/v1',
    modelId: 'model',
    hasApiKey: true,
    contextWindow: 32_000,
    reasoning: false,
    tools: true,
    vision: true
  }
  Object.assign(main.ipc.ai, {
    getSnapshot: async () => ({ ...snapshot, providers: [provider] }),
    listCatalogModels: async () => [],
    listRemoteModels: async () => [],
    lookupCatalogModel: async () => null,
    upsertProvider: () =>
      Promise.reject(
        new Error("Error invoking remote method 'ai.upsertProvider': Error: Address was refused")
      )
  })
  show(AiProvidersPanel)
  await until(() => expect(button(en.settings.ai.edit)).toBeDefined())
  button(en.settings.ai.edit).click()
  await until(() => expect(button(en.settings.ai.save)?.disabled).toBe(false))
  button(en.settings.ai.save).click()
  await until(() =>
    expect(main.toast.error).toHaveBeenCalledWith(en.settings.ai.saveError, {
      description: 'Address was refused'
    })
  )
})

describe('actions that ask first', () => {
  const provider = (id) => ({
    id,
    groupId: 'group',
    presetId: 'custom',
    name: 'Ollama',
    baseUrl: 'https://ai.example/v1',
    modelId: `model-${id}`,
    hasApiKey: true
  })
  const skill = {
    name: 'fixture-skill',
    description: 'A personal skill',
    content: '',
    isPreset: false,
    category: 'personal'
  }
  const dialogs = () => [...document.querySelectorAll('[role="dialog"]')]
  const question = () => dialogs().at(-1)
  const inQuestion = (label) =>
    [...question().querySelectorAll('button')].find((node) => node.textContent === label)
  const labelled = (label) => document.querySelector(`button[aria-label="${label}"]`)
  const pressEscape = () =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )

  const cases = [
    {
      name: 'AI provider',
      panel: AiProvidersPanel,
      open: async () => {
        await until(() => expect(labelled(en.settings.ai.deleteProvider)).not.toBeNull())
        labelled(en.settings.ai.deleteProvider).click()
      },
      action: en.settings.ai.deleteProvider,
      method: ['ai', 'deleteProvider'],
      result: snapshot,
      calls: [['one'], ['two']],
      lost: 'This removes Ollama, its saved key and 2 models.',
      below: 0
    },
    {
      name: 'personal skill',
      panel: AiPromptsPanel,
      open: async () => {
        await until(() => expect(document.querySelector('[title="fixture-skill"]')).not.toBeNull())
        document.querySelector('[title="fixture-skill"]').click()
        await until(() => expect(labelled(en.settings.ai.deletePrompt)).not.toBeNull())
        labelled(en.settings.ai.deletePrompt).click()
      },
      action: en.settings.ai.deletePrompt,
      method: ['ai', 'deletePrompt'],
      result: snapshot,
      calls: [['fixture-skill']],
      lost: en.settings.ai.deletePromptDescription,
      below: 1
    },
    {
      name: 'TubeAlfred key',
      panel: TubeAlfredSettings,
      open: async () => {
        await until(() => expect(button(en.settings.tubeAlfred.remove)).toBeDefined())
        button(en.settings.tubeAlfred.remove).click()
      },
      action: en.settings.tubeAlfred.removeAction,
      method: ['ai', 'setTubeAlfredKey'],
      result: { status: 'missing' },
      calls: [['']],
      lost: en.settings.tubeAlfred.removeDescription,
      below: 0
    },
    {
      name: 'MCP token',
      panel: McpPanel,
      open: async () => {
        await until(() => expect(button(en.settings.mcp.rotate)?.disabled).toBe(false))
        button(en.settings.mcp.rotate).click()
      },
      action: en.settings.mcp.rotate,
      method: ['mcp', 'rotateToken'],
      result: status,
      calls: [[]],
      lost: en.settings.mcp.rotateWarning,
      below: 0
    }
  ]

  for (const { name, panel, open, action, method, result, calls, lost, below } of cases) {
    describe(name, () => {
      let run
      const ask = async () => {
        await open()
        await until(() => expect(question()?.textContent).toContain(lost))
        await until(() => expect(document.activeElement).toBe(inQuestion(en.settings.ai.cancel)))
        // The dialog under the question is dimmed too.
        expect(document.querySelectorAll('[data-slot="dialog-overlay"]')).toHaveLength(below + 1)
      }
      beforeEach(() => {
        Object.assign(main.ipc.ai, {
          checkTubeAlfredKey: async () => ({ status: 'valid', balance: 1 }),
          getSnapshot: async () => ({
            ...snapshot,
            prompts: [skill],
            providers: [provider('one'), provider('two')]
          })
        })
        main.ipc.mcp.getStatus = async () => ({ ...status, httpConfig: 'secret-token' })
        run = vi.fn(async () => result)
        main.ipc[method[0]][method[1]] = run
      })

      it('does nothing before the answer, on Cancel, or on Escape', async () => {
        show(panel)
        await ask()
        expect(question().textContent).not.toContain('secret-token')
        inQuestion(en.settings.ai.cancel).click()
        await until(() => expect(dialogs()).toHaveLength(below))
        await open()
        await until(() => expect(dialogs()).toHaveLength(below + 1))
        await until(() => expect(document.activeElement).toBe(inQuestion(en.settings.ai.cancel)))
        pressEscape()
        await until(() => expect(dialogs()).toHaveLength(below))
        await settle()
        expect(dialogs()).toHaveLength(below)
        expect(run).not.toHaveBeenCalled()
      })

      it('acts once, and blocks both buttons while it works', async () => {
        const answer = Promise.withResolvers()
        run.mockImplementation(() => answer.promise)
        show(panel)
        await ask()
        inQuestion(action).click()
        await until(() => expect(inQuestion(action).disabled).toBe(true))
        expect(inQuestion(en.settings.ai.cancel).matches(':disabled, [aria-disabled="true"]')).toBe(
          true
        )
        inQuestion(action).click()
        pressEscape()
        await settle()
        expect(dialogs()).toHaveLength(below + 1)
        answer.resolve(result)
        await until(() => expect(dialogs()).toHaveLength(0))
        expect(run.mock.calls).toEqual(calls)
      })

      it('stays open with an error when it fails, and can try again', async () => {
        run.mockRejectedValueOnce(new Error('main process is busy'))
        show(panel)
        await ask()
        inQuestion(action).click()
        await until(() => expect(alert()).toBe(en.settings.confirmFailed))
        expect(inQuestion(action).disabled).toBe(false)
        inQuestion(action).click()
        await until(() => expect(dialogs()).toHaveLength(0))
      })
    })
  }

  it('names a provider without a name of its own in the question about it', async () => {
    const nameless = { ...provider('one'), groupId: undefined, name: 'model-one' }
    main.ipc.ai.getSnapshot = async () => ({ ...snapshot, providers: [nameless] })
    show(AiProvidersPanel)
    await until(() => expect(labelled(en.settings.ai.deleteProvider)).not.toBeNull())
    labelled(en.settings.ai.deleteProvider).click()
    await until(() => expect(dialogs()).toHaveLength(1))
    expect(question().textContent).toContain(en.settings.ai.presets.custom)
  })

  it('does not ask about the next skill when the skill of the question is gone', async () => {
    const other = { ...skill, name: 'other-skill' }
    main.ipc.ai.getSnapshot = async () => ({ ...snapshot, prompts: [skill, other] })
    show(AiPromptsPanel)
    const openSkill = async (name) => {
      await until(() => expect(document.querySelector(`[title="${name}"]`)).not.toBeNull())
      document.querySelector(`[title="${name}"]`).click()
      await until(() => expect(labelled(en.settings.ai.deletePrompt)).not.toBeNull())
    }
    await openSkill('fixture-skill')
    labelled(en.settings.ai.deletePrompt).click()
    await until(() => expect(dialogs()).toHaveLength(2))
    main.ipc.ai.getSnapshot = async () => ({ ...snapshot, prompts: [other] })
    send('ai:settings-changed')
    await until(() => expect(dialogs()).toHaveLength(0))
    await openSkill('other-skill')
    await settle()
    expect(dialogs()).toHaveLength(1)
  })

  it('creates no model twice when a partly failed save is tried again', async () => {
    const saved = []
    const upsert = vi.fn(async (input) => {
      if (input.modelId === 'model-two' && upsert.mock.calls.length === 2) {
        throw new Error('Disk full')
      }
      const id = input.id ?? `id-${saved.length}`
      saved.splice(0, saved.length, ...saved.filter((entry) => entry.id !== id), { ...input, id })
      return { ...snapshot, providers: [...saved] }
    })
    main.ipc.ai = {
      ...main.ipc.ai,
      listCatalogModels: async () => [],
      listRemoteModels: async () => [],
      lookupCatalogModel: async ({ modelId }) => ({
        name: modelId,
        contextWindow: 32_000,
        maxTokens: 8000,
        reasoning: false,
        tools: true,
        vision: false
      }),
      upsertProvider: upsert
    }
    main.ipc.ai.getSnapshot = async () => ({ ...snapshot, providers: [...saved] })
    show(AiProvidersPanel)
    await until(() => expect(byTestId('ai-provider-preset-cliproxy')).not.toBeNull())
    byTestId('ai-provider-preset-cliproxy').click()
    await until(() => expect(button(en.settings.ai.save)).toBeDefined())
    const models = field(en.settings.ai.modelId)
    const offered = () => document.querySelector('[role="option"]')
    models.focus()
    type(models, 'model-two')
    await until(() => expect(offered()?.textContent ?? '').toContain('model-two'))
    offered().click()
    await until(() => expect(document.querySelector('[aria-label="model-two"]')).not.toBeNull())
    await until(() => expect(button(en.settings.ai.save).disabled).toBe(false))
    button(en.settings.ai.save).click()
    await until(() => expect(main.toast.error).toHaveBeenCalledTimes(1))
    await until(() => expect(button(en.settings.ai.save).disabled).toBe(false))
    button(en.settings.ai.save).click()
    await until(() => expect(dialogs()).toHaveLength(0))
    expect(saved.map((entry) => entry.modelId)).toEqual(['gpt-6.2-sol', 'model-two'])
    expect(new Set(saved.map((entry) => entry.groupId)).size).toBe(1)
  })

  it('says after a rotation that connected clients need the new configuration', async () => {
    main.ipc.mcp.rotateToken = async () => status
    show(McpPanel)
    await until(() => expect(button(en.settings.mcp.rotate)?.disabled).toBe(false))
    expect(text()).not.toContain(en.settings.mcp.rotated)
    button(en.settings.mcp.rotate).click()
    await until(() => expect(question()).toBeDefined())
    inQuestion(en.settings.mcp.rotate).click()
    await until(() => expect(text()).toContain(en.settings.mcp.rotated))
  })
})
