import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire, Module } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AiProviderConfig } from '../src/shared/ai-types'

/** The parts of the desktop that the AI store reaches, replaced by a temporary folder and memory. */
export const aiHost = {
  root: mkdtempSync(join(tmpdir(), 'vidbee-ai-')),
  sent: [] as string[],
  values: new Map<string, unknown>(),
  reset: () => {
    aiHost.sent.length = 0
    aiHost.values.set('providers', [])
    aiHost.values.set('activeProviderId', null)
    aiHost.values.delete('cloudModelId')
  },
  remove: () => rmSync(aiHost.root, { recursive: true, force: true })
}

/** An electron-store that keeps its values in memory and reports changes at once. */
class MemoryStore {
  private readonly listeners: Array<() => void> = []

  constructor(options: { defaults?: Record<string, unknown> }) {
    for (const [key, value] of Object.entries(options.defaults ?? {})) {
      aiHost.values.set(key, value)
    }
  }

  get(key: string): unknown {
    return aiHost.values.get(key)
  }

  set(key: string | Record<string, unknown>, value?: unknown): void {
    for (const [name, entry] of typeof key === 'string'
      ? [[key, value] as const]
      : Object.entries(key)) {
      aiHost.values.set(name, entry)
    }
    for (const listener of this.listeners) {
      listener()
    }
  }

  onDidAnyChange(listener: () => void): void {
    this.listeners.push(listener)
  }
}

// Never read the skills or the proxy token of this computer.
process.env.VIDBEE_E2E = '1'
process.env.VIDBEE_TEST_SKILLS_ROOT = fileURLToPath(new URL('../../../skills', import.meta.url))
process.env.VIDBEE_PROXY_API_KEY = 'invented-proxy-token'

// The store loads electron-store with require, which module mocks do not reach.
// The real module is never loaded, because it would start Electron.
const load = createRequire(import.meta.url)
const storePath = load.resolve('electron-store')
const memoryModule = new Module(storePath)
memoryModule.exports = MemoryStore
memoryModule.loaded = true
load.cache[storePath] = memoryModule

export const electronMock = {
  app: {
    getAppPath: () => fileURLToPath(new URL('..', import.meta.url)),
    getPath: () => aiHost.root,
    isPackaged: false,
    once: () => undefined
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: { send: (channel: string) => aiHost.sent.push(channel) }
      }
    ]
  },
  safeStorage: { isEncryptionAvailable: () => false }
}

/** A saved model as the store writes it, with an invented key. */
export const savedModel = (
  value: Pick<AiProviderConfig, 'id' | 'modelId' | 'presetId'> &
    Partial<AiProviderConfig> & { key?: string }
) => {
  const { key = 'invented-key', ...provider } = value
  return {
    name: 'Example',
    baseUrl: '',
    createdAt: 1,
    updatedAt: 1,
    ...provider,
    hasApiKey: key !== '',
    apiKeySealed: key && `plain:${key}`
  }
}
