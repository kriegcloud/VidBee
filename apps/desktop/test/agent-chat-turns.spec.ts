import { it } from '@effect/vitest'
import Database from 'better-sqlite3'
import { describe, expect, vi } from 'vitest'
import type { AgentChatRun, AgentThread } from '../src/shared/agent-chat'

const createSession = vi.hoisted(() => vi.fn())
const connection = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/vidbee-agent-chat-turns', getAppPath: () => '/tmp' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('electron-log/main', () => ({ default: {} }))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: { get: () => 'en', getAll: () => ({ downloadPath: '/tmp' }) }
}))
vi.mock('../src/main/utils/logger', () => ({
  scopedLoggers: { ai: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }
}))
vi.mock('../src/main/lib/database', () => ({ getDatabaseConnection: connection }))
vi.mock('../src/main/lib/ai-prompt-store', () => ({ loadPersistedPromptRun: () => null }))
vi.mock('../src/main/lib/ai-store', () => ({
  aiStore: {
    getPrompt: () => undefined,
    getSkillDirectory: () => '/tmp',
    getSnapshot: () => ({ prompts: [] }),
    getActiveProviderSecret: () => ({
      apiKey: 'test',
      provider: {
        id: 'p',
        presetId: 'custom',
        name: 'P',
        protocol: 'openai',
        baseUrl: 'http://localhost:1/v1',
        modelId: 'm',
        tools: false
      }
    })
  }
}))
vi.mock('../src/main/lib/agent-notifications', () => ({
  clearAgentNotifications: vi.fn(),
  syncAgentNotifications: vi.fn()
}))
vi.mock('../src/main/lib/cloud-capabilities', () => ({ loadCloudCapabilities: vi.fn() }))
vi.mock('../src/main/lib/cliproxy', () => ({ hideApiKey: (value: unknown) => value }))
vi.mock('../src/main/lib/queue-ref', () => ({
  getDesktopTaskQueueRef: () => ({ get: () => undefined }),
  peekDesktopTaskQueueRef: () => null
}))
vi.mock('../src/main/lib/video-library-host', () => ({ saveVideoAgentResults: vi.fn() }))
vi.mock('../src/main/lib/agent-session', () => ({
  createVideoAgentSession: createSession,
  disposeAgentSession: vi.fn(),
  runUntilAborted: vi.fn(),
  streamAgentCompletion: vi.fn()
}))

import { sendAgentMessage } from '../src/main/lib/agent-chat-runner'
import { getAgentChatStore } from '../src/main/lib/agent-chat-store'

const db = new Database(':memory:')
connection.mockReturnValue({ sqlite: db })

/** Three finished turns; every run also stores the turns before it, as the session does. */
function threeTurns(): AgentThread {
  const store = getAgentChatStore()
  const thread = store.create('agent-workspace', 'chat')
  let inherited: unknown[] = []
  let parentId: string | null = null
  for (const turn of [1, 2, 3]) {
    const at = turn * 1000
    const entry = (id: string, message: Record<string, unknown>) => ({
      id: `${thread.id}-${turn}-${id}`,
      parentId: null,
      timestamp: new Date(at).toISOString(),
      type: 'message',
      message: { ...message, timestamp: at + 1 }
    })
    inherited = [
      ...inherited,
      {
        id: `${thread.id}-${turn}-state`,
        parentId: null,
        timestamp: new Date(at).toISOString(),
        type: 'custom_message',
        customType: 'app-state',
        display: false,
        content: `state ${turn}`
      },
      entry('user', { role: 'user', content: `sent question ${turn}` }),
      entry('assistant', {
        role: 'assistant',
        stopReason: 'stop',
        content: [
          { type: 'thinking', thinking: `thought ${turn}` },
          { type: 'text', text: `answer ${turn}` }
        ]
      })
    ]
    const user = `${thread.id}-u${turn}`
    const reply = `${thread.id}-a${turn}`
    const run = `${thread.id}-r${turn}`
    thread.messages.push(
      {
        id: user,
        parentId,
        runId: null,
        role: 'user',
        text: `shown question ${turn}`,
        thinking: '',
        createdAt: at
      },
      {
        id: reply,
        parentId: user,
        runId: run,
        role: 'assistant',
        text: `answer ${turn}`,
        thinking: '',
        createdAt: at
      }
    )
    const stored: AgentChatRun = {
      id: run,
      messageId: reply,
      status: 'completed',
      error: null,
      model: 'm',
      instruction: '',
      createdAt: at,
      updatedAt: at,
      rawMessages: [],
      sessionEntries: inherited,
      tools: []
    }
    thread.runs.push(stored)
    parentId = reply
    thread.leafId = reply
    store.save(thread, 'run.completed', run)
  }
  return thread
}

/** Send one message and return the options the model session was asked to start with. */
async function sent(input: { threadId: string; text?: string; retryMessageId?: string }) {
  createSession.mockReset()
  createSession.mockRejectedValue(new Error('No model in this test'))
  sendAgentMessage({ downloadId: 'agent-workspace', promptId: 'chat', ...input })
  await vi.waitFor(() => {
    expect(getAgentChatStore().get(input.threadId)?.runs.at(-1)?.status).not.toBe('running')
  })
  expect(createSession).toHaveBeenCalledTimes(1)
  return createSession.mock.calls[0]?.[0]
}

describe('Agent chat turns', () => {
  it.each([1, 2, 3])('a retry of reply %i sends the question of that reply', async (turn) => {
    const thread = threeTurns()
    const options = await sent({
      threadId: thread.id,
      retryMessageId: `${thread.id}-a${turn}`
    })
    expect(options.task).toBe(
      `${options.thread.runs.at(-1).instruction}\nLatest user request: sent question ${turn}`
    )
  })
})
