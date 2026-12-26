// @vitest-environment happy-dom

/** The dialog that adds and edits AI providers. */
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }

const ai = vi.hoisted(() => ({}))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({ ipcServices: { ai } }))
vi.mock('../../src/renderer/src/components/settings/ai-provider-icon.js', () => ({
  AiProviderIcon: () => null
}))
const { AiProviderDialog } = await import(
  '../../src/renderer/src/components/settings/AiProviderDialog.js'
)

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  interpolation: { escapeValue: false },
  resources: { en: { translation: en } }
})
vi.setConfig({ testTimeout: 40_000 })
const until = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 10_000 })
const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`)
const labelled = (text) => {
  const label = [...document.querySelectorAll('label')].find((node) => node.textContent === text)
  return document.getElementById(label.htmlFor)
}
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent === text)
const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
const type = (input, text) => {
  setValue.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const leave = (input) => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
const problemOf = (input) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent
const show = async (model) => {
  const select = byTestId('ai-provider-edited-model')
  select.value = model
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await until(() => expect(select.value).toBe(model))
}

const capabilities = (name, contextWindow, vision) => ({
  allowDisableThinking: true,
  contextWindow,
  maxTokens: 4000,
  name,
  reasoning: false,
  thinkingLevels: [],
  thinkingOnly: false,
  vision
})
const saved = (id, modelId, contextWindow, vision) => ({
  id,
  groupId: 'group',
  presetId: 'custom',
  name: 'Fixture',
  baseUrl: 'https://ai.example/v1',
  modelId,
  hasApiKey: true,
  contextWindow,
  reasoning: false,
  tools: true,
  vision
})
const pair = [saved('a', 'model-a', 32_000, true), saved('b', 'model-b', 64_000, false)]

let close
const open = async (props) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onSave = vi.fn(async () => {})
  const onTest = vi.fn(async () => ({ ok: true, text: 'Hello' }))
  const providers = props.providers
  root.render(
    createElement(
      I18nextProvider,
      { i18n },
      createElement(AiProviderDialog, {
        onOpenChange: vi.fn(),
        onSave,
        onTest,
        open: true,
        presetId: 'custom',
        provider: providers?.at(-1),
        ...props
      })
    )
  )
  close = () => {
    root.unmount()
    host.remove()
    document.body.replaceChildren()
  }
  await until(() => expect(button(en.settings.ai.save)).toBeDefined())
  await settle()
  return { onSave, onTest }
}

beforeEach(() => {
  Object.assign(ai, {
    listCatalogModels: vi.fn(async () => []),
    listRemoteModels: vi.fn(async () => []),
    lookupCatalogModel: vi.fn(async () => null)
  })
})
afterEach(() => close?.())

it('names the edited model and saves the capabilities of each model separately', async () => {
  const { onSave } = await open({ providers: pair })
  expect(byTestId('ai-provider-edited-model').value).toBe('model-b')
  expect(byTestId('ai-provider-context-window').value).toBe('64000')
  await show('model-a')
  await until(() => expect(byTestId('ai-provider-context-window').value).toBe('32000'))
  type(byTestId('ai-provider-context-window'), '100000')
  byTestId('ai-provider-vision').click()
  await show('model-b')
  await until(() => expect(byTestId('ai-provider-context-window').value).toBe('64000'))
  button(en.settings.ai.save).click()
  await until(() => expect(onSave).toHaveBeenCalledTimes(1))
  expect(onSave.mock.calls[0][0]).toMatchObject([
    { id: 'a', modelId: 'model-a', contextWindow: 100_000, vision: false },
    { id: 'b', modelId: 'model-b', contextWindow: 64_000, vision: false }
  ])
})

it('looks up every model, and a late answer keeps what the user typed', async () => {
  const answers = {}
  ai.lookupCatalogModel = vi.fn(({ modelId }) => {
    answers[modelId] = Promise.withResolvers()
    return answers[modelId].promise
  })
  const blank = pair.map(({ contextWindow, reasoning, tools, vision, ...entry }) => entry)
  await open({ providers: blank })
  expect(ai.lookupCatalogModel.mock.calls.map(([input]) => input.modelId)).toEqual([
    'model-a',
    'model-b'
  ])
  type(byTestId('ai-provider-context-window'), '50000')
  await settle()
  answers['model-b'].resolve(capabilities('Model B', 200_000, true))
  await until(() => expect(document.body.textContent).toContain('Model B'))
  expect(byTestId('ai-provider-context-window').value).toBe('50000')
  expect(byTestId('ai-provider-max-tokens').value).toBe('4000')
  answers['model-a'].resolve(capabilities('Model A', 128_000, true))
  await settle()
  await show('model-a')
  await until(() => expect(byTestId('ai-provider-context-window').value).toBe('128000'))
})

it('saves a provider again whose output limit was left empty', async () => {
  // The catalog names a limit that is not below the saved context window.
  const large = { ...capabilities('Model A', 200_000, true), maxTokens: 131_072 }
  ai.lookupCatalogModel = vi.fn(async () => large)
  const { onSave } = await open({ providers: [saved('a', 'model-a', 128_000, true)] })
  await until(() => expect(document.body.textContent).toContain('Model A'))
  expect(byTestId('ai-provider-max-tokens').value).toBe('')
  type(labelled(en.settings.ai.apiKey), 'fixture-key')
  await until(() => expect(button(en.settings.ai.save).disabled).toBe(false))
  button(en.settings.ai.save).click()
  await until(() => expect(onSave).toHaveBeenCalledTimes(1))
  const [entry] = onSave.mock.calls[0][0]
  expect([entry.contextWindow, entry.maxTokens]).toEqual([128_000, undefined])
})

it('explains each broken rule at its field once the field was left', async () => {
  await open({ providers: pair })
  const context = byTestId('ai-provider-context-window')
  // An empty context window blocks saving, so the field must not promise a default.
  expect(context.placeholder).toBe(en.settings.ai.required)
  const tokens = byTestId('ai-provider-max-tokens')
  type(context, '100')
  await settle()
  expect(problemOf(context)).toBeUndefined()
  expect(byTestId('ai-provider-save-problem').textContent).toContain('4,096')
  expect(button(en.settings.ai.save).disabled).toBe(true)
  leave(context)
  await until(() => expect(problemOf(context)).toContain('2,000,000'))
  expect(context.getAttribute('aria-invalid')).toBe('true')
  expect(byTestId('ai-provider-save-problem')).toBeNull()
  type(context, '8000')
  type(tokens, '8000')
  leave(tokens)
  await until(() => expect(problemOf(tokens)).toContain('256'))
  const url = labelled(en.settings.ai.baseUrl)
  type(url, '')
  leave(url)
  await until(() => expect(problemOf(url)).toBe(en.settings.ai.rules.baseUrl))
  type(url, 'https://ai.example/v1')
  type(tokens, '7999')
  await until(() => expect(button(en.settings.ai.save).disabled).toBe(false))
})

it('names the model when a model that is not shown keeps the provider from being saved', async () => {
  await open({ providers: pair })
  type(byTestId('ai-provider-context-window'), '1')
  leave(byTestId('ai-provider-context-window'))
  await show('model-a')
  await until(() => expect(byTestId('ai-provider-save-problem').textContent).toContain('model-b'))
  const save = button(en.settings.ai.save)
  expect(save.disabled).toBe(true)
  expect(problemOf(save)).toContain('model-b')
})

it('asks for a model and a key when both are missing', async () => {
  await open({ presetId: 'openai' })
  const key = labelled(en.settings.ai.apiKey)
  expect(byTestId('ai-provider-save-problem').textContent).toBe(en.settings.ai.rules.apiKey)
  leave(key)
  await until(() => expect(problemOf(key)).toBe(en.settings.ai.rules.apiKey))
  close()
  await open({ providers: [{ ...pair[0], modelId: '' }] })
  expect(byTestId('ai-provider-save-problem').textContent).toBe(en.settings.ai.rules.models)
})

it('shows the answer of a test only for the model that was asked', async () => {
  const answer = Promise.withResolvers()
  await open({ onTest: () => answer.promise, providers: pair })
  button(en.settings.ai.testConnection).click()
  await until(() => expect(byTestId('ai-provider-test-result')).not.toBeNull())
  await show('model-a')
  await until(() => expect(byTestId('ai-provider-test-result')).toBeNull())
  answer.resolve({ ok: true, text: 'Hello from b' })
  await settle()
  expect(document.body.textContent).not.toContain('Hello from b')
  await show('model-b')
  await settle()
})
