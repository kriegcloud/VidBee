import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { it } from '@effect/vitest'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import arabic from '../../../packages/i18n/src/locales/ar.json'
import german from '../../../packages/i18n/src/locales/de.json'
import { AGENT_WORKSPACE_ID } from '../src/shared/agent-chat'

const store = vi.hoisted(() => ({ get: vi.fn(), listVideoThreads: vi.fn() }))
const capture = vi.hoisted(() => ({
  captureShareCardPages: vi.fn(),
  captureShareCardPng: vi.fn(),
  exportMermaidDiagram: vi.fn()
}))
const task = vi.hoisted(() => vi.fn())
const snapshot = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  app: { getPath: () => '/nowhere', getAppPath: () => '/nowhere', getName: () => 'test' },
  nativeImage: { createFromPath: () => ({ getSize: () => ({ width: 10, height: 20 }) }) },
  nativeTheme: { shouldUseDarkColors: false }
}))
vi.mock('../src/main/lib/agent-chat-store', () => ({ getAgentChatStore: () => store }))
vi.mock('../src/main/lib/ai-prompt-runner', () => ({ getPromptRunSnapshot: snapshot }))
vi.mock('../src/main/lib/ai-store', () => ({
  aiStore: {
    getSnapshot: () => ({
      prompts: [
        { name: 'overview', isPreset: true },
        { name: 'my-skill', isPreset: false }
      ]
    })
  }
}))
vi.mock('../src/main/lib/history-manager', () => ({ historyManager: { getHistory: () => [] } }))
vi.mock('../src/main/lib/markdown-export', () => ({
  markdownWithEmbeddedImages: (text: string) => Promise.resolve(text),
  writeMarkdownPdf: vi.fn()
}))
vi.mock('../src/main/lib/share-capture-window', () => capture)
vi.mock('../src/main/lib/task-queue-host', () => ({ getDesktopTaskQueue: () => ({ get: task }) }))
vi.mock('../src/main/lib/transcript-host', () => ({ readTranscriptDetail: vi.fn() }))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: { get: (key: string) => (key === 'language' ? 'de' : 'light') }
}))

import { dictionaryText } from '../src/main/lib/dictionary-text'
import { createMcpExportTools } from '../src/main/mcp/export-tools'

const tools = createMcpExportTools()
async function invoke(name: string, input: unknown = {}) {
  const tool = tools.find((candidate) => candidate.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return await tool.execute(input, new AbortController().signal)
}
const thread = (status: string, downloadId = AGENT_WORKSPACE_ID) => ({
  id: 'thread-1',
  downloadId,
  promptId: 'chat',
  title: 'Garden',
  leafId: 'reply-1',
  seq: 1,
  artifacts: [],
  runs: [{ id: 'run-1', messageId: 'reply-1', status, updatedAt: 3 }],
  messages: [
    { id: 'ask-1', role: 'user', text: '$my-skill Draw it', thinking: '', parentId: null },
    {
      id: 'reply-1',
      role: 'assistant',
      text: 'A plan\n\n```mermaid\ngraph TD; A-->B\n```\n',
      thinking: 'Hmm',
      thinkingMs: 4000,
      parentId: 'ask-1',
      runId: 'run-1',
      createdAt: 2
    }
  ]
})
let directory: string

describe('Exports of conversations', () => {
  beforeEach(async () => {
    vi.resetAllMocks()
    directory = await mkdtemp(path.join(tmpdir(), 'mcp-chat-exports-'))
    snapshot.mockReturnValue({ status: 'idle' })
    store.listVideoThreads.mockReturnValue([{ id: 'thread-1' }])
    capture.captureShareCardPng.mockResolvedValue(Buffer.from('png'))
  })
  afterEach(() => rm(directory, { recursive: true, force: true }))

  it.each(['completed', 'stopped', 'error'])(
    'exports a %s reply of a standalone conversation as text',
    async (status) => {
      store.get.mockReturnValue(thread(status))
      const result = await invoke('export_skill_result', {
        threadId: 'thread-1',
        format: 'md',
        directory
      })
      const saved = await readFile((result as { path: string }).path, 'utf8')
      expect(saved).toContain('A plan')
      expect(task).not.toHaveBeenCalled()
    }
  )

  it('refuses a reply that is still being written', async () => {
    store.get.mockReturnValue(thread('running'))
    for (const name of ['export_skill_result', 'export_mermaid_diagram']) {
      const input = {
        threadId: 'thread-1',
        directory,
        format: name.includes('skill') ? 'md' : 'mmd'
      }
      await expect(invoke(name, input)).rejects.toThrow('finished')
    }
  })

  it('writes the names, thinking time and tagline of the window on a share image', async () => {
    store.get.mockReturnValue(thread('completed'))
    await invoke('export_skill_result', { threadId: 'thread-1', format: 'png', directory })
    const [payload] = capture.captureShareCardPng.mock.calls[0]
    expect(payload.userSkills).toEqual([
      { name: 'overview', label: 'Überblick' },
      { name: 'my-skill', label: 'my-skill' }
    ])
    expect(payload.sourceTitle).toBeUndefined()
    expect(payload.tagline).toBe(german.transcript.promptShareTagline)
    expect(payload.thinkingLabel).toBe('Hat 4 Sekunden nachgedacht')
  })

  it('reads the plural form of the language for a count', () => {
    const key = 'transcript.thinkingSecond'
    expect(dictionaryText(german, 'de', key, { count: 1 })).toBe('1 Sekunde')
    expect(dictionaryText(german, 'de', key, { count: 7 })).toBe('7 Sekunden')
    expect(dictionaryText(arabic, 'ar', key, { count: 2 })).toBe('ثانيتين')
    expect(dictionaryText(arabic, 'ar', key, { count: 5 })).toBe('5 ثوانٍ')
    expect(dictionaryText(german, 'de', 'transcript.missing', { count: 1 })).toBeUndefined()
  })

  it('saves a diagram into a chosen folder', async () => {
    store.get.mockReturnValue(thread('stopped'))
    const result = await invoke('export_mermaid_diagram', {
      threadId: 'thread-1',
      format: 'mmd',
      directory
    })
    const saved = (result as { path: string }).path
    expect(saved.startsWith(directory)).toBe(true)
    expect(await readFile(saved, 'utf8')).toContain('A-->B')
  })

  it('lists standalone replies, and offers no export that would be refused', async () => {
    store.get.mockReturnValue(thread('completed'))
    expect(await invoke('list_skill_results')).toMatchObject({
      items: [{ kind: 'agent_reply', formats: ['md', 'pdf', 'png'] }]
    })
    expect(store.listVideoThreads).toHaveBeenCalledWith(AGENT_WORKSPACE_ID)
    task.mockReturnValue({ input: { url: 'https://example.com/a', title: 'Garden' } })
    store.get.mockReturnValue(thread('running', 'video-1'))
    snapshot.mockReturnValue({ status: 'completed', text: 'Done', updatedAt: 9 })
    expect(await invoke('list_skill_results', { downloadId: 'video-1' })).toMatchObject({
      items: [
        { kind: 'skill', formats: [] },
        { kind: 'skill', formats: [] },
        { kind: 'agent_reply', formats: [] }
      ]
    })
    task.mockReturnValue(null)
    await expect(invoke('list_skill_results', { downloadId: 'gone' })).rejects.toThrow('not found')
  })
})
