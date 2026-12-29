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
    getSkillDirectories: (names: string[]) => names.map(() => '/tmp'),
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
  disposeAgentSession: async () => undefined,
  runUntilAborted: (_signal: AbortSignal, work: Promise<unknown>) => work,
  streamAgentCompletion: vi.fn()
}))

import {
  openAgentThread,
  readAgentEvents,
  renameAgentThread,
  sendAgentMessage
} from '../src/main/lib/agent-chat-runner'
import { getAgentChatStore, publicAgentThread } from '../src/main/lib/agent-chat-store'
import { restoreVideoAgentEntries } from '../src/main/lib/agent-durable-session'
import { AgentRunTimers } from '../src/main/lib/agent-run-timers'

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

  it('views show the same activity as a complete load, without the inherited entries', () => {
    const { id, downloadId, promptId } = threeTurns()
    const store = getAgentChatStore()
    // A run stopped before its first message has only inherited entries.
    const stopped = store.get(id)
    const last = stopped?.runs.at(-1)
    if (!(stopped && last)) {
      throw new Error('Missing test conversation')
    }
    stopped.runs.push({ ...last, id: `${id}-r4`, createdAt: 9000 })
    store.save(stopped, 'run.started')
    const complete = publicAgentThread(store.get(id) as AgentThread)
    expect(complete.runs.map((run) => run.activity?.length)).toEqual([1, 1, 1, 0])

    expect(openAgentThread(downloadId, promptId, id)).toEqual(complete)
    expect(readAgentEvents(id, 0).snapshot).toEqual(complete)
    const own = store.get(id, { sessionEntries: 'own' })
    expect(own?.runs.map((run) => run.sessionEntries?.length)).toEqual([3, 3, 3, undefined])

    const stored = db.prepare('SELECT * FROM agent_run_entries ORDER BY run_id, seq').all()
    renameAgentThread(id, 'A new title')
    expect(db.prepare('SELECT * FROM agent_run_entries ORDER BY run_id, seq').all()).toEqual(stored)
    expect(publicAgentThread(store.get(id) as AgentThread).runs).toEqual(complete.runs)
  })

  it('repairs interrupted tool batches on the selected branch without replaying orphan results', () => {
    const thread = threeTurns()
    const entry = (id: string, message: unknown) => ({
      id,
      timestamp: new Date(1000).toISOString(),
      type: 'message',
      message
    })
    const result = { role: 'toolResult', toolCallId: 'done' }
    const calls = entry('calls', {
      role: 'assistant',
      content: [
        { type: 'toolCall', id: 'pending', name: 'download' },
        { type: 'toolCall', id: 'done', name: 'lookup' }
      ]
    })
    const interrupted = entry('partial', {
      role: 'assistant',
      stopReason: 'aborted',
      errorMessage: 'cancelled',
      content: [
        { type: 'toolCall', id: 'discard', name: 'retry' },
        { type: 'text', text: 'partial answer' }
      ]
    })
    thread.runs[2].sessionEntries = [
      entry('orphan', result),
      calls,
      entry('saved', result),
      entry('duplicate', result),
      interrupted
    ]

    const restored = restoreVideoAgentEntries({ thread, history: [] })
    expect(restored).toHaveLength(4)
    expect(restored[0]).toMatchObject({ ...calls, parentId: null })
    expect(restored[1]).toMatchObject({ ...entry('saved', result), parentId: 'calls' })
    expect(restored[2]).toMatchObject({
      parentId: 'saved',
      message: { role: 'toolResult', toolCallId: 'pending', toolName: 'download', isError: true }
    })
    expect(restored[3]).toMatchObject({
      id: 'partial',
      parentId: restored[2].id,
      timestamp: interrupted.timestamp,
      message: {
        stopReason: 'stop',
        content: [
          { type: 'text', text: 'partial answer' },
          { type: 'text', text: expect.stringContaining('Previous response aborted') }
        ]
      }
    })
  })

  it('a new turn continues from every entry of the selected reply', async () => {
    const thread = threeTurns()
    const run = getAgentChatStore().get(thread.id)?.runs.at(-1)
    const stored = db.prepare('SELECT * FROM agent_run_entries ORDER BY run_id, seq').all()

    const next = await sent({ threadId: thread.id, text: 'next question' })
    expect(restoreVideoAgentEntries(next)).toHaveLength(9)
    expect(next.thread.runs[2].sessionEntries).toEqual(run?.sessionEntries)

    const retry = await sent({ threadId: thread.id, retryMessageId: `${thread.id}-a2` })
    expect(restoreVideoAgentEntries(retry)).toHaveLength(3)
    // Each run gets its own journal folder, also a retry: no run opens an older one.
    const nextRun = next.thread.runs.at(-1).id
    const retryRun = retry.thread.runs.at(-1).id
    expect(next.storageDirectory.endsWith(nextRun)).toBe(true)
    expect(retry.storageDirectory.endsWith(retryRun)).toBe(true)
    expect(retryRun).not.toBe(nextRun)
    expect(db.prepare('SELECT * FROM agent_run_entries ORDER BY run_id, seq').all()).toEqual(stored)
  })

  it('tool progress keeps the run alive and saves it at most every five seconds', async () => {
    const thread = getAgentChatStore().create('agent-workspace', 'chat')
    const types = (): string[] =>
      readAgentEvents(thread.id, 0).events.map((event: { type: string }) => event.type)
    const activity = vi.spyOn(AgentRunTimers.prototype, 'activity')
    let emit: (event: Record<string, unknown>) => void = () => undefined
    const seen = { saved: -1, alive: -1, thinkingMs: -1, updatedMs: -1 }
    const now = vi.spyOn(Date, 'now')
    createSession.mockReset()
    createSession.mockResolvedValue({
      agent: {
        state: { messages: [], tools: [] },
        subscribe: () => () => undefined,
        abort: () => undefined
      },
      sessionManager: { getBranch: () => [] },
      sendCustomMessage: async () => undefined,
      setThinkingLevel: () => undefined,
      abortCompaction: () => undefined,
      subscribe: (listener: typeof emit) => {
        emit = listener
        return () => undefined
      },
      prompt: async () => {
        const tool = { toolCallId: 'call', toolName: 'run_task' }
        emit({ type: 'tool_execution_start', ...tool })
        const before = { saved: types().length, alive: activity.mock.calls.length }
        const stored = () => {
          const saved = getAgentChatStore().get(thread.id)
          return {
            thinkingMs: saved?.messages.at(-1)?.thinkingMs ?? 0,
            updatedAt: saved?.runs.at(-1)?.updatedAt ?? 0
          }
        }
        const first = stored()
        // One minute with ten updates a second.
        for (let step = 1; step <= 600; step += 1) {
          now.mockReturnValue(first.updatedAt + step * 100)
          emit({ type: 'tool_execution_update', ...tool })
        }
        const last = stored()
        now.mockRestore()
        seen.saved = types().length - before.saved
        seen.alive = activity.mock.calls.length - before.alive
        seen.thinkingMs = last.thinkingMs - first.thinkingMs
        seen.updatedMs = last.updatedAt - first.updatedAt
        emit({ type: 'tool_execution_end', ...tool, isError: false })
        throw new Error('No model in this test')
      }
    })
    sendAgentMessage({
      downloadId: 'agent-workspace',
      promptId: 'chat',
      threadId: thread.id,
      text: 'start a task'
    })
    await vi.waitFor(() => {
      expect(getAgentChatStore().get(thread.id)?.runs.at(-1)?.status).toBe('error')
    })
    activity.mockRestore()
    // A client that polls, and a restart after a crash, are at most five seconds behind.
    expect(seen).toEqual({ saved: 12, alive: 612, thinkingMs: 60_000, updatedMs: 60_000 })
    expect(types()).toEqual(expect.arrayContaining(['tool.started', 'tool.completed']))
  })
})
