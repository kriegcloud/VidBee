import { it } from '@effect/vitest'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import type { AgentChatRun, AgentThread } from '../src/shared/agent-chat'

vi.mock('../src/main/lib/database', () => ({
  getDatabaseConnection: () => {
    throw new Error('These tests pass their own database')
  }
}))
vi.mock('../src/main/lib/ai-prompt-store', () => ({ loadPersistedPromptRun: () => null }))

import { AgentChatStore } from '../src/main/lib/agent-chat-store'

let db: Database.Database

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
})
afterEach(() => {
  db.close()
})

/** Every durable row except the event log and the thread headers, in a stable order. */
const rows = (table: string): unknown[] => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()

/** One stored conversation with a single run and its own provider messages. */
function chat(store: AgentChatStore, id: string, status: AgentChatRun['status']): AgentThread {
  const thread = store.create(id, 'chat')
  const now = Date.now()
  thread.messages.push(
    {
      id: `${id}-u`,
      parentId: null,
      runId: null,
      role: 'user',
      text: 'q',
      thinking: '',
      createdAt: now
    },
    {
      id: `${id}-a`,
      parentId: `${id}-u`,
      runId: `${id}-r`,
      role: 'assistant',
      text: 'a',
      thinking: '',
      createdAt: now
    }
  )
  thread.leafId = `${id}-a`
  thread.runs.push({
    id: `${id}-r`,
    messageId: `${id}-a`,
    status,
    error: null,
    model: 'm',
    instruction: '',
    createdAt: now,
    updatedAt: now,
    rawMessages: [],
    sessionEntries: [
      { id: `${id}-1`, type: 'message', message: { role: 'user', content: 'q', timestamp: now } },
      {
        id: `${id}-2`,
        type: 'message',
        message: { role: 'assistant', content: [], timestamp: now }
      }
    ],
    tools: [
      { id: `${id}-t1`, name: 'read', status: 'completed' },
      { id: `${id}-t2`, name: 'read', status: 'pending-approval' }
    ]
  })
  store.save(thread, 'run.started', `${id}-r`)
  return thread
}

describe('Agent chat store start', () => {
  it('finds the rows of one conversation through an index', () => {
    const store = new AgentChatStore(db)
    chat(store, 'one', 'completed')
    for (const table of ['agent_messages', 'agent_runs', 'agent_artifacts']) {
      const plan = db
        .prepare(`EXPLAIN QUERY PLAN SELECT data FROM ${table} WHERE thread_id = ? ORDER BY rowid`)
        .all('x') as { detail: string }[]
      expect(plan.map((step) => step.detail).join()).toContain(`${table}_thread (thread_id=?)`)
      expect(plan.map((step) => step.detail).join()).not.toContain('TEMP B-TREE')
    }
  })

  it('marks only interrupted runs and loads no other conversation', () => {
    const first = new AgentChatStore(db)
    chat(first, 'done', 'completed')
    const live = chat(first, 'live', 'running')
    const entries = rows('agent_run_entries')
    const events = rows('agent_events') as { thread_id: string }[]
    const get = vi.spyOn(AgentChatStore.prototype, 'get')

    const second = new AgentChatStore(db)

    expect(get.mock.calls.map(([id]) => id)).toEqual([live.id])
    get.mockRestore()
    expect(rows('agent_run_entries')).toEqual(entries)
    const added = rows('agent_events') as { thread_id: string; data: string }[]
    expect(added).toHaveLength(events.length + 1)
    const last = added.filter((event) => event.thread_id === live.id).at(-1)
    expect(JSON.parse(last?.data ?? '{}')).toMatchObject({ type: 'run.interrupted', runId: null })
    expect(second.get(live.id)?.runs[0]).toMatchObject({
      status: 'interrupted',
      error: 'Execution interrupted by application restart.',
      tools: [{ status: 'completed' }, { status: 'error' }]
    })

    const settled = rows('agent_events')
    const third = new AgentChatStore(db)
    expect(third.get(live.id)?.runs[0]?.status).toBe('interrupted')
    expect(rows('agent_events')).toEqual(settled)
  })
})
