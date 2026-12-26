// @vitest-environment happy-dom

/** Rules and small controls of the settings screen, and the translation keys that the interface uses. */
import { globSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { describe, expect, it } from '@effect/vitest'
import { ItemDescription } from '@vidbee/ui/components/ui/item'
import { Switch } from '@vidbee/ui/components/ui/switch'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseSync } from 'vite'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import {
  applyCatalog,
  editModelDraft,
  modelProblem,
  modelSettings,
  startModelDraft
} from '../../src/renderer/src/components/settings/ai-model-draft.js'
import { errorDetail } from '../../src/renderer/src/lib/error-detail.js'
import { completeProxyAddress, isProxyAddress } from '../../src/shared/proxy-address.js'

const closing = vi.hoisted(() => [])
vi.mock('../../src/renderer/src/runtime/DesktopAtomRuntime.entry.js', () => ({
  makeDesktopDocument: () => ({ close: () => closing.push('connection') })
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  bindPartyDocument: () => () => closing.push('party')
}))

const catalog = {
  allowDisableThinking: false,
  contextWindow: 200_000,
  maxTokens: 64_000,
  name: 'Fixture Large',
  reasoning: true,
  thinkingLevels: ['low', 'high'],
  thinkingOnly: false,
  vision: false
}

it('accepts no proxy or a complete address, and nothing else', () => {
  for (const value of [
    '',
    'http://127.0.0.1:8080',
    'https://user:secret@proxy.example:8443',
    'http://me:12%23cret@host:1080/',
    'socks4://host:1080',
    'socks5://host:1080',
    'SOCKS5H://host:1080',
    'socks5://[::1]:1080'
  ]) {
    expect(isProxyAddress(value), value).toBe(true)
  }
  for (const value of [
    '127.0.0.1:1080',
    'host',
    'http://',
    'socks5://',
    'socks6://host:1',
    'ftp://host',
    'http://host name',
    'http://host:99999',
    'http://me:12#cret@host:1080',
    'http://me:12/cret@host:1080',
    'socks5://me:12?cret@host:1080',
    'socks5://me@corp.example:12\\cret@host:1080',
    'socks5://a\\b@corp.example:12cret@host:1080'
  ]) {
    expect(isProxyAddress(value), value).toBe(false)
  }
})

it('reads a bare host and port as an HTTP proxy, and changes no other text', () => {
  for (const value of ['127.0.0.1:1080', 'localhost:8080', 'user:secret@host:1', '[::1]:8080']) {
    expect(completeProxyAddress(value)).toBe(`http://${value}`)
    expect(isProxyAddress(completeProxyAddress(value)), value).toBe(true)
  }
  for (const value of ['', 'host', 'socks5://host:1080', 'ftp://host:21', 'host name:80']) {
    expect(completeProxyAddress(value)).toBe(value)
  }
  expect(isProxyAddress(completeProxyAddress('host:99999'))).toBe(false)
})

it('lets the page finish its work before the connection to the main process ends', async () => {
  window.electron = { ipcRenderer: { send: () => undefined } }
  const { beforeDocumentCloses, getDesktopDocument } = await import(
    '../../src/renderer/src/legacy/document.js'
  )
  getDesktopDocument()
  const withdraw = beforeDocumentCloses(() => closing.push('gone'))
  beforeDocumentCloses(() => closing.push('draft'))
  withdraw()
  window.dispatchEvent(new Event('beforeunload'))
  window.dispatchEvent(new Event('beforeunload'))
  expect(closing).toEqual(['draft', 'party', 'connection'])
})

it('removes the transport prefix from technical error text', () => {
  const wrapped = "Error invoking remote method 'ai.upsertProvider': Error: Key was refused"
  expect(errorDetail(new Error(wrapped))).toBe('Key was refused')
  expect(errorDetail(new Error('Key was refused'))).toBe('Key was refused')
  expect(errorDetail('not an error')).toBe('')
})

describe('model settings', () => {
  it('accepts the documented limits and refuses the values next to them', () => {
    const problem = (contextWindow, maxTokens = '') =>
      modelProblem({ ...startModelDraft().fields, contextWindow, maxTokens })
    expect(problem('4096')).toBeNull()
    expect(problem('2000000')).toBeNull()
    for (const value of ['', '4095', '2000001', '5000.5', 'text']) {
      expect(problem(value), value).toBe('contextWindow')
    }
    expect(problem('8000', '256')).toBeNull()
    expect(problem('8000', '7999')).toBeNull()
    for (const value of ['255', '8000', '9000', '300.5']) {
      expect(problem('8000', value), value).toBe('maxTokens')
    }
  })

  it('takes the catalog values, but keeps what the user changed since the lookup began', () => {
    const typed = editModelDraft(startModelDraft(), { maxTokens: '1000', vision: true })
    const { fields, catalogName, catalogStatus } = applyCatalog(typed, catalog)
    expect(fields).toMatchObject({
      contextWindow: '200000',
      maxTokens: '1000',
      reasoning: true,
      vision: true
    })
    expect([catalogName, catalogStatus]).toEqual(['Fixture Large', 'matched'])
    expect(applyCatalog(typed, null)).toMatchObject({
      catalogStatus: 'missing',
      fields: { maxTokens: '1000', reasoning: false }
    })
  })

  it('writes an untouched saved model back unchanged', () => {
    const saved = {
      id: 'one',
      modelId: 'm',
      contextWindow: 32_000,
      maxTokens: 9000,
      reasoning: true,
      defaultThinkingLevel: 'high',
      thinkingLevels: ['high'],
      vision: false
    }
    const draft = applyCatalog(startModelDraft(saved), catalog)
    expect(modelSettings(draft, saved)).toMatchObject({
      contextWindow: 32_000,
      maxTokens: 9000,
      defaultThinkingLevel: 'high',
      thinkingLevels: ['high'],
      vision: false
    })
  })

  it('takes from the catalog what an older version did not save', () => {
    const saved = { id: 'one', modelId: 'm', contextWindow: 100_000, vision: true }
    const draft = applyCatalog(startModelDraft(saved), catalog)
    expect(draft.fields).toMatchObject({
      contextWindow: '100000',
      maxTokens: '64000',
      thinkingLevels: ['low', 'high'],
      vision: true
    })
    // An untouched model is still written back as it was.
    expect(modelSettings(draft, saved).maxTokens).toBeUndefined()
  })

  it('never fills in an output limit that the context window does not allow', () => {
    const saved = { id: 'one', modelId: 'm', contextWindow: 32_000, vision: true }
    for (const draft of [
      startModelDraft(saved),
      editModelDraft(startModelDraft(), { contextWindow: '64000' })
    ]) {
      const { fields } = applyCatalog(draft, catalog)
      expect(fields.maxTokens).toBe('')
      expect(modelProblem(fields)).toBeNull()
    }
    // A limit that the user typed stays, together with its message.
    const typed = editModelDraft(startModelDraft(saved), { maxTokens: '40000' })
    expect(modelProblem(applyCatalog(typed, catalog).fields)).toBe('maxTokens')
  })

  it('keeps settings that were left empty on purpose', () => {
    const saved = {
      id: 'one',
      modelId: 'm',
      contextWindow: 128_000,
      reasoning: true,
      tools: true,
      vision: true
    }
    const larger = { ...catalog, maxTokens: 131_072 }
    for (const found of [catalog, larger, null]) {
      const { fields } = applyCatalog(startModelDraft(saved), found)
      expect(fields).toMatchObject({ contextWindow: '128000', maxTokens: '', thinkingLevels: [] })
      expect(modelProblem(fields)).toBeNull()
    }
    const unknownWindow = applyCatalog(
      startModelDraft({ ...saved, contextWindow: undefined }),
      larger
    )
    expect(unknownWindow.fields).toMatchObject({ contextWindow: '200000', maxTokens: '' })
  })
})

it('gives the switch itself the name, description and id of the setting', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onToggle = vi.fn()
  root.render(
    createElement(
      'div',
      null,
      createElement('label', { htmlFor: 'switch-id' }, 'Label'),
      createElement(Switch, {
        'aria-describedby': 'about',
        'aria-labelledby': 'title',
        checked: false,
        id: 'switch-id',
        onToggle
      })
    )
  )
  await vi.waitFor(() => expect(host.querySelector('[role="switch"]')).not.toBeNull())
  const control = host.querySelector('[role="switch"]')
  expect(control.getAttribute('aria-labelledby')).toContain('title')
  expect(control.getAttribute('aria-describedby')).toContain('about')
  host.querySelector('label').click()
  await vi.waitFor(() => expect(onToggle).toHaveBeenCalledTimes(1))
  root.unmount()
  host.remove()
})

it('colors the switch with the app tokens and keeps its size', () => {
  const track = (checked) =>
    renderToStaticMarkup(
      createElement(Switch, { checked, label: 'Label', onToggle: () => {} })
    ).match(/style="(width[^"]*)"/)[1]
  expect(track(true)).toContain('background-color:var(--primary)')
  expect(track(false)).toContain('var(--muted-foreground) 75%')
  const size = (style) => style.split(';').slice(0, 2)
  expect(size(track(true))).toEqual(size(track(false)))
})

it('has every plural form that a language needs for the number of removed models', () => {
  const files = globSync('packages/i18n/src/locales/*.json')
  expect(files).toHaveLength(14)
  for (const file of files) {
    const { ai } = JSON.parse(readFileSync(file, 'utf8')).settings
    const { pluralCategories } = new Intl.PluralRules(basename(file, '.json')).resolvedOptions()
    for (const form of pluralCategories) {
      expect(ai[`removeProvider_${form}`], `${file} ${form}`).toContain('{{name}}')
      expect(ai[`removeProviderWithKey_${form}`], `${file} ${form}`).toContain('{{name}}')
    }
  }
})

it('cuts a description only where the caller asks for it', () => {
  const classes = (props) =>
    renderToStaticMarkup(createElement(ItemDescription, props, 'Long text')).match(
      /class="([^"]*)"/
    )[1]
  expect(classes({})).not.toMatch(/line-clamp|truncate/)
  expect(classes({ className: 'line-clamp-2' })).toContain('line-clamp-2')
})

/** Read `t('a.b')` calls and leave out keys that are put together at run time. */
const literalKeys = (file) => {
  const found = []
  const source = readFileSync(file, 'utf8')
  if (!/\bt\(/.test(source)) {
    return found
  }
  const add = (key, node) =>
    found.push({ key, at: `${file}:${source.slice(0, node.start).split('\n').length}` })
  const collect = (node) => {
    if (node.type === 'Literal' && typeof node.value === 'string') {
      add(node.value, node)
    } else if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
      add(node.quasis[0].value.cooked, node)
    } else if (node.type === 'ConditionalExpression') {
      collect(node.consequent)
      collect(node.alternate)
    }
  }
  const hasFallback = (options) =>
    options?.type === 'ObjectExpression' &&
    options.properties.some((property) => property.key?.name === 'defaultValue')
  const visit = (node) => {
    if (node === null || typeof node !== 'object') {
      return
    }
    if (node.type === 'CallExpression' && node.arguments.length > 0) {
      const name = node.callee.property?.name ?? node.callee.name
      if (name === 't' && !hasFallback(node.arguments[1])) {
        collect(node.arguments[0])
      }
    }
    Object.values(node).forEach(visit)
  }
  const { errors, program } = parseSync(file, source)
  expect(errors, file).toEqual([])
  visit(program)
  return found
}
const PLURALS = ['zero', 'one', 'two', 'few', 'many', 'other']
const exists = (key) => {
  const path = key.split('.')
  const last = path.pop()
  const parent = path.reduce((node, part) => node?.[part], en)
  return [last, ...PLURALS.map((form) => `${last}_${form}`)].some(
    (name) => parent?.[name] !== undefined
  )
}

it('has an English text for every literal translation key', () => {
  const files = globSync(['apps/desktop/src/**/*.{ts,tsx}', 'packages/ui/src/**/*.{ts,tsx}'])
  const keys = files.flatMap(literalKeys)
  expect(keys.length).toBeGreaterThan(1000)
  expect(keys.filter(({ key }) => !exists(key)).map(({ at, key }) => `${key} (${at})`)).toEqual([])
})
