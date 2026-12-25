import { it } from '@effect/vitest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { createMcpSettingsTools } from '../src/main/mcp/settings-tools'
import { aiHost, savedModel } from './mcp-ai-fixtures'

const host = vi.hoisted(() => ({ broadcast: vi.fn(), cloud: vi.fn() }))
vi.mock('electron', async () => (await import('./mcp-ai-fixtures')).electronMock)
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: {} }))
vi.mock('../src/main/lib/settings-host', () => ({ broadcastSettingsChanged: host.broadcast }))
vi.mock('../src/main/lib/cloud-models', () => ({ loadCloudModels: host.cloud }))
vi.mock('../src/main/lib/database', () => ({}))
vi.mock('../src/main/lib/extension-cookies', () => ({}))
vi.mock('../src/main/lib/ffmpeg-manager', () => ({}))
vi.mock('../src/main/lib/media-probe', () => ({}))
vi.mock('../src/main/lib/task-queue-host', () => ({}))
vi.mock('../src/main/lib/yt-dlp-info', () => ({}))
vi.mock('../src/main/lib/ytdlp-kernel-command', () => ({}))
vi.mock('../src/main/lib/ytdlp-kernel-host', () => ({}))
vi.mock('../src/main/utils/logger', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { scopedLoggers: new Proxy({}, { get: () => logger }) }
})

const request = vi.fn<typeof fetch>()
const tools = createMcpSettingsTools()
const call = async (input: Record<string, unknown>) => {
  const tool = tools.find((candidate) => candidate.definition.name === 'manage_ai_settings')
  if (!tool) {
    throw new Error('Missing tool')
  }
  return (await tool.execute(input, new AbortController().signal)) as Record<string, unknown>
}
/** The stored models with their sealed keys, as they lie on the disk. */
const stored = () => aiHost.values.get('providers') as ReturnType<typeof savedModel>[]
const model = (id: string) => stored().find((provider) => provider.id === id)
/** Every address that got a request, with the key it carried. */
const sentKeys = () =>
  request.mock.calls.map(([url, init]) => {
    const headers = new Headers(url instanceof Request ? url.headers : init?.headers)
    return [
      url instanceof Request ? url.url : String(url),
      headers.get('authorization') ?? headers.get('x-api-key')
    ]
  })

const custom = savedModel({
  id: 'custom',
  presetId: 'custom',
  modelId: 'model-a',
  baseUrl: 'https://ai.example.test/v1'
})
const keyless = savedModel({
  id: 'keyless',
  presetId: 'ollama',
  modelId: 'local-a',
  baseUrl: 'http://localhost:11434/v1',
  key: ''
})
const openai = savedModel({
  id: 'openai',
  presetId: 'openai',
  modelId: 'gpt-example',
  baseUrl: 'https://api.openai.com/v1'
})

// The store writes its defaults when it is loaded.
beforeAll(async () => {
  await import('../src/main/lib/ai-store')
})
beforeEach(() => {
  aiHost.reset()
  aiHost.values.set('providers', [custom, keyless, openai])
  aiHost.values.set('activeProviderId', 'openai')
  request.mockReset()
  request.mockImplementation(async () => Response.json({ data: [{ id: 'model-a' }] }))
  host.broadcast.mockReset()
  host.cloud.mockReset()
  vi.stubGlobal('fetch', request)
})
afterEach(() => vi.unstubAllGlobals())
afterAll(() => aiHost.remove())

describe('a saved key stays with its server', () => {
  const other = 'https://other.example.test/v1'
  it.each([
    [
      'update_provider with another address',
      { action: 'update_provider', id: 'custom', baseUrl: other }
    ],
    ['save_provider with an id', { action: 'save_provider', id: 'custom', baseUrl: other }],
    [
      'another scheme',
      { action: 'update_provider', id: 'custom', baseUrl: 'http://ai.example.test/v1' }
    ],
    [
      'another port',
      { action: 'update_provider', id: 'custom', baseUrl: 'https://ai.example.test:444/v1' }
    ],
    [
      'a preset changed to custom',
      { action: 'update_provider', id: 'openai', presetId: 'custom', baseUrl: other }
    ],
    [
      'a custom entry changed to a preset',
      { action: 'update_provider', id: 'custom', presetId: 'openai' }
    ],
    [
      'a copied key',
      {
        action: 'save_provider',
        presetId: 'custom',
        modelId: 'x',
        baseUrl: other,
        copyApiKeyFromId: 'openai'
      }
    ],
    [
      'a copied key for another preset',
      { action: 'save_provider', presetId: 'groq', modelId: 'x', copyApiKeyFromId: 'openai' }
    ],
    ['a test of a saved model', { action: 'test_provider', id: 'custom', baseUrl: other }],
    [
      'a test with another preset',
      { action: 'test_provider', id: 'openai', presetId: 'custom', baseUrl: other }
    ],
    [
      'a test with a copied key',
      {
        action: 'test_provider',
        presetId: 'custom',
        modelId: 'x',
        baseUrl: other,
        copyApiKeyFromId: 'openai'
      }
    ],
    [
      'a model list of a saved model',
      { action: 'list_remote_models', id: 'custom', baseUrl: other }
    ],
    [
      'a model list with a copied key',
      {
        action: 'list_remote_models',
        presetId: 'custom',
        baseUrl: other,
        copyApiKeyFromId: 'custom'
      }
    ]
  ])('refuses %s', async (_name, input) => {
    const before = structuredClone(stored())
    await expect(call(input)).rejects.toThrow('Desktop Settings')
    expect(stored()).toEqual(before)
    expect(request).not.toHaveBeenCalled()
    expect(host.broadcast).not.toHaveBeenCalled()
  })

  it('does not send the local proxy token elsewhere', async () => {
    aiHost.values.set('providers', [
      savedModel({ id: 'proxy', presetId: 'cliproxy', modelId: 'gpt-6-luna', key: '' })
    ])
    for (const action of ['test_provider', 'list_remote_models', 'save_provider']) {
      await expect(
        call({
          action,
          presetId: 'custom',
          modelId: 'x',
          baseUrl: other,
          copyApiKeyFromId: 'proxy'
        })
      ).rejects.toThrow('Desktop Settings')
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('refuses when only a sibling of the entry holds the key', async () => {
    aiHost.values.set('providers', [
      { ...custom, id: 'keyless', hasApiKey: false, apiKeySealed: '', groupId: 'entry' },
      { ...custom, groupId: 'entry' }
    ])
    await expect(
      call({ action: 'update_provider', id: 'keyless', baseUrl: other })
    ).rejects.toThrow('Desktop Settings')
    expect(stored().map((provider) => provider.baseUrl)).toEqual([custom.baseUrl, custom.baseUrl])
  })

  it('refuses a key together with a saved model instead of ignoring it', async () => {
    await expect(
      call({ action: 'update_provider', id: 'keyless', copyApiKeyFromId: 'custom' })
    ).rejects.toThrow('keeps its own key')
  })

  it('uses the key for another path on the same server', async () => {
    await call({ action: 'update_provider', id: 'custom', baseUrl: 'https://ai.example.test/v2' })
    expect(model('custom')).toMatchObject({
      baseUrl: 'https://ai.example.test/v2',
      apiKeySealed: custom.apiKeySealed
    })
    expect(
      await call({
        action: 'list_remote_models',
        presetId: 'custom',
        baseUrl: 'https://ai.example.test/v3',
        copyApiKeyFromId: 'custom'
      })
    ).toMatchObject({ models: [{ value: 'model-a' }] })
    expect(sentKeys()).toEqual([['https://ai.example.test/v3/models', 'Bearer invented-key']])
  })

  it('keeps local models without a key usable', async () => {
    const created = await call({
      action: 'save_provider',
      presetId: 'lmstudio',
      modelId: 'local-b'
    })
    expect(model(String(created.savedProviderId))).toMatchObject({ hasApiKey: false })
    await call({ action: 'update_provider', id: 'keyless', presetId: 'lmstudio' })
    expect(model('keyless')?.presetId).toBe('lmstudio')
    await call({ action: 'list_remote_models', id: 'keyless' })
    expect(sentKeys()[0]?.[0]).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):/)
    expect(JSON.stringify(sentKeys())).not.toContain('invented')
  })
})

describe('AI providers through MCP', () => {
  it('keeps several models in one entry and spreads what they share', async () => {
    const { savedProviderId } = await call({
      action: 'add_model',
      id: 'custom',
      modelId: 'model-b',
      maxTokens: 256
    })
    const added = model(String(savedProviderId))
    expect(added).toMatchObject({
      modelId: 'model-b',
      maxTokens: 256,
      baseUrl: custom.baseUrl,
      apiKeySealed: custom.apiKeySealed
    })
    expect(added?.groupId).toBeTruthy()
    expect(model('custom')?.groupId).toBe(added?.groupId)
    await call({ action: 'update_provider', id: 'custom', name: 'Renamed' })
    expect(model(String(savedProviderId))?.name).toBe('Renamed')
    expect(model('openai')?.name).toBe('Example')
    await expect(call({ action: 'add_model', id: 'custom', modelId: 'model-b' })).rejects.toThrow(
      'already has'
    )
    expect(host.broadcast).toHaveBeenCalledTimes(2)
  })

  it('makes a separate entry for each new provider', async () => {
    const first = await call({
      action: 'save_provider',
      presetId: 'openai',
      modelId: 'one',
      copyApiKeyFromId: 'openai'
    })
    const id = String(first.savedProviderId)
    expect(model(id)?.groupId).toBeTruthy()
    expect(model(id)?.groupId).not.toBe(model('openai')?.groupId)
    expect(JSON.stringify(first)).not.toContain('invented-key')
  })

  it('clears optional values and keeps the others', async () => {
    await call({ action: 'update_provider', id: 'custom', maxTokens: 300, vision: true })
    await call({ action: 'update_provider', id: 'custom', clear: ['maxTokens'] })
    expect(model('custom')?.maxTokens).toBeUndefined()
    expect(model('custom')?.vision).toBe(true)
    await expect(
      call({ action: 'update_provider', id: 'custom', vision: false, clear: ['vision'] })
    ).rejects.toThrow('not both')
    await expect(
      call({ action: 'update_provider', id: 'custom', maxTokens: 255 })
    ).rejects.toThrow()
  })

  it('deletes one model or the whole entry only with confirmation', async () => {
    aiHost.values.set('providers', [
      openai,
      { ...custom, groupId: 'entry' },
      { ...custom, id: 'second', modelId: 'model-b', groupId: 'entry' },
      { ...custom, id: 'third', modelId: 'model-c', groupId: 'entry' }
    ])
    aiHost.values.set('activeProviderId', 'custom')
    await expect(call({ action: 'delete_provider', id: 'custom' })).rejects.toThrow('confirm=true')
    expect(stored()).toHaveLength(4)
    expect(await call({ action: 'delete_provider', id: 'custom', confirm: true })).toMatchObject({
      deletedProviderIds: ['custom'],
      activeProviderId: 'second'
    })
    await call({ action: 'delete_provider', id: 'third', allModels: true, confirm: true })
    expect(stored().map(({ id }) => id)).toEqual(['openai'])
  })

  it('reads the built-in catalog without the network', async () => {
    const { models } = (await call({ action: 'list_catalog_models', presetId: 'openai' })) as {
      models: Array<{ value: string }>
    }
    expect(models.length).toBeGreaterThan(0)
    expect(
      await call({
        action: 'get_model_capabilities',
        presetId: 'openai',
        modelId: models[0]?.value
      })
    ).toMatchObject({ capabilities: { contextWindow: expect.any(Number) } })
    expect(
      await call({ action: 'get_model_capabilities', presetId: 'openai', modelId: 'no-such-model' })
    ).toMatchObject({ capabilities: null })
    await expect(call({ action: 'list_catalog_models' })).rejects.toThrow('presetId')
    expect(request).not.toHaveBeenCalled()
    expect(host.broadcast).not.toHaveBeenCalled()
  })

  it('shows the presets when Cloud cannot be reached', async () => {
    host.cloud.mockRejectedValue(new Error('Cloud is offline'))
    expect(await call({ action: 'catalog' })).toMatchObject({
      presets: expect.any(Array),
      cloud: null,
      cloudError: 'Cloud is offline'
    })
  })

  it('says why a model list could not be read', async () => {
    request.mockResolvedValueOnce(new Response('', { status: 401 }))
    await expect(call({ action: 'list_remote_models', id: 'custom' })).rejects.toThrow('401')
    await expect(call({ action: 'list_remote_models', presetId: 'openai' })).rejects.toThrow(
      'Desktop Settings'
    )
  })

  it('tests changed values without saving them', async () => {
    request.mockImplementation(async () =>
      Response.json({ error: { message: 'no' } }, { status: 400 })
    )
    const before = structuredClone(stored())
    expect(await call({ action: 'test_provider', id: 'custom', modelId: 'model-z' })).toMatchObject(
      { providerId: 'custom', modelId: 'model-z', test: { ok: false } }
    )
    const [url, key] = sentKeys()[0] ?? []
    expect(url).toMatch(/^https:\/\/ai\.example\.test\/v1\//)
    expect(key).toBe('Bearer invented-key')
    expect(stored()).toEqual(before)
  })
})

describe('TubeAlfred and saved prompts through MCP', () => {
  it('reads the balance and removes the key only with confirmation', async () => {
    aiHost.values.set('apiKeySealed', 'plain:invented-tube-key')
    await expect(call({ action: 'remove_tubealfred_key' })).rejects.toThrow('confirm=true')
    expect(aiHost.values.get('apiKeySealed')).not.toBe('')
    aiHost.sent.length = 0
    expect(await call({ action: 'remove_tubealfred_key', confirm: true })).toEqual({
      tubeAlfred: { status: 'missing' }
    })
    expect(aiHost.values.get('apiKeySealed')).toBe('')
    expect(aiHost.sent).toContain('ai:settings-changed')
    expect(await call({ action: 'tubealfred_status' })).toEqual({
      tubeAlfred: { status: 'missing' }
    })
    expect(request).not.toHaveBeenCalled()
  })

  it('keeps the old prompt actions and asks before a skill is deleted', async () => {
    const saved = await call({
      action: 'save_prompt',
      name: 'example-notes',
      description: 'Take notes.',
      content: 'Write short notes.'
    })
    expect(saved.savedPromptName).toBe('example-notes')
    await expect(call({ action: 'delete_prompt', name: 'example-notes' })).rejects.toThrow(
      'confirm=true'
    )
    const left = await call({ action: 'delete_prompt', name: 'example-notes', confirm: true })
    expect(JSON.stringify(left.prompts)).not.toContain('example-notes')
    expect(await call({ action: 'restore_prompts' })).toHaveProperty('prompts')
  })
})
