import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TaskQueueEvent } from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentRunEvent } from '../src/shared/agent-chat'

const host = vi.hoisted(() => ({
  send: vi.fn(),
  warn: vi.fn(),
  order: [] as string[],
  handlers: {} as Record<string, (...input: unknown[]) => unknown>
}))
vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0' },
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: host.send } }] },
  nativeImage: {}
}))
vi.mock('../src/main/logging/ElectronLog.driver', () => ({
  electronLog: { info: vi.fn(), warn: vi.fn() }
}))
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: {} }))
vi.mock('../src/main/legacy/registrar', () => ({
  registerLegacy: (name: string, handler: (...input: unknown[]) => unknown) => {
    host.handlers[name] = handler
  }
}))
vi.mock('../src/main/legacy/settings', () => ({
  settingsManager: {},
  runSettings: (use: (settings: unknown, call: unknown) => Effect.Effect<void, unknown>): unknown =>
    Effect.runSync(
      use(
        {
          reset: Effect.sync(() => host.order.push('reset')),
          get: () => Effect.succeed(false)
        },
        { use: (body: () => unknown) => body() }
      )
    )
}))
vi.mock('../src/main/legacy/foundation-events', () => ({ publishFoundationSettings: vi.fn() }))
vi.mock('../src/main/legacy/foundation-runtime', () => ({ installSettingsEffects: vi.fn() }))
vi.mock('../src/main/utils/auto-launch', () => ({ applyAutoLaunchSetting: vi.fn() }))
vi.mock('../src/main/utils/dock', () => ({ applyDockVisibility: vi.fn() }))
vi.mock('../src/main/lib/app-icon-menu', () => ({ refreshAppIconMenus: vi.fn() }))
vi.mock('../src/main/lib/agent-artifacts', () => ({}))
vi.mock('../src/main/lib/agent-capability-host', () => ({ getAgentSettings: vi.fn() }))
vi.mock('../src/main/lib/agent-chat-runner', () => ({}))
vi.mock('../src/main/lib/agent-chat-store', () => ({}))
vi.mock('../src/main/lib/agent-composer', () => ({}))
vi.mock('../src/main/lib/agent-image-attachments', () => ({}))
vi.mock('../src/main/lib/agent-management-host', () => ({}))
vi.mock('../src/main/lib/ai-prompt-runner', () => ({}))
vi.mock('../src/main/lib/ai-store', () => ({}))
vi.mock('../src/main/lib/app-report', () => ({}))
vi.mock('../src/main/lib/auth-client', () => ({}))
vi.mock('../src/main/lib/cloud-device', () => ({}))
vi.mock('../src/main/lib/download-facade', () => ({}))
vi.mock('../src/main/lib/download-metadata', () => ({}))
vi.mock('../src/main/lib/download-picture', () => ({}))
vi.mock('../src/main/lib/export-video-subtitles', () => ({}))
vi.mock('../src/main/lib/extension-cookies', () => ({}))
vi.mock('../src/main/lib/history-manager', () => ({}))
vi.mock('../src/main/lib/markdown-pdf', () => ({}))
vi.mock('../src/main/lib/mermaid-diagrams', () => ({}))
vi.mock('../src/main/lib/parties/PartyOperations', () => ({}))
vi.mock('../src/main/lib/share-capture-window', () => ({}))
vi.mock('../src/main/lib/share-image-split', () => ({}))
vi.mock('../src/main/lib/subscriptions-host', () => ({}))
vi.mock('../src/main/lib/task-queue-host', () => ({
  applyDesktopQueueConcurrency: () => host.order.push('queue')
}))
vi.mock('../src/main/lib/transcript-host', () => ({}))
vi.mock('../src/main/lib/ytdlp-kernel-host', () => ({}))
vi.mock('../src/main/lib/legacy/LocalVideos.driver', () => ({}))
vi.mock('../src/main/lib/legacy/McpBrowserCookies.entry', () => ({}))
vi.mock('../src/main/lib/legacy/McpFiles.entry', () => ({}))
vi.mock('../src/main/utils/logger', () => ({ scopedLoggers: { system: { warn: host.warn } } }))

import { SettingsService } from '../src/main/legacy/settings-service'
import { makeDesktopEventLog } from '../src/main/lib/events/DesktopEventLog.layer'
import {
  recordDesktopEvent,
  startDesktopEventLog
} from '../src/main/lib/legacy/DesktopEventLog.entry'
import { getMcpStatus, publishMcpEndpoint } from '../src/main/mcp/config'
import { handleMcpRequest } from '../src/main/mcp/http'
import { desktopMcpTools } from '../src/main/mcp/server'
import {
  type DesktopChange,
  DesktopEventKind,
  DesktopEventPage,
  type DesktopEventsRequest
} from '../src/shared/DesktopEvents.model'

const task = (taskId: string): DesktopChange => ({
  kind: 'taskChanged',
  taskId,
  from: 'queued',
  to: 'running'
})
const link = (url: string): DesktopChange => ({
  kind: 'deepLink',
  url,
  type: 'single',
  oneClick: false
})
const settings = { kind: 'settingsChanged' } as const

/** A log of its own, as one run of the application has it. */
const open = (run = 'run-one', rareLimit = 200, otherLimit = 2000) => {
  const log = makeDesktopEventLog({ run, rareLimit, otherLimit })
  return {
    add: (...changes: DesktopChange[]) => {
      for (const change of changes) {
        Effect.runSync(log.publish(change))
      }
    },
    read: (request: DesktopEventsRequest = {}) => Effect.runSync(log.read(request))
  }
}
const taskIds = (page: DesktopEventPage) =>
  page.events.map(({ change }) => ('taskId' in change ? change.taskId : change.kind))

describe('the event log', () => {
  it('returns an event between two polls once', () => {
    const { add, read } = open()
    const { next, events, gap } = read()
    expect({ events, gap }).toEqual({ events: [], gap: null })
    add(task('one'))
    const second = read({ after: next })
    expect(second).toMatchObject({ more: false, gap: null })
    expect(taskIds(second)).toEqual(['one'])
    const third = read({ after: second.next })
    expect(third).toEqual({ events: [], next: second.next, more: false, gap: null })
    // The same cursor gives the same answer, so a lost answer can be read again.
    expect(read({ after: next })).toEqual(second)
  })

  it('does not take events away from another reader', () => {
    const { add, read } = open()
    const start = read().next
    add(task('one'), task('two'))
    const first = read({ after: start, limit: 1 })
    add(task('three'))
    expect(taskIds(read({ after: start }))).toEqual(['one', 'two', 'three'])
    expect(taskIds(read({ after: first.next }))).toEqual(['two', 'three'])
  })

  it('pages through waiting events exactly once and skips other kinds', () => {
    const { add, read } = open()
    let after = read().next
    add(task('one'), settings, task('two'), { kind: 'creditsChanged' }, task('three'))
    const seen: string[] = []
    const more: boolean[] = []
    for (let call = 0; call < 3; call += 1) {
      const page = read({ after, limit: 1, kinds: ['taskChanged'] })
      seen.push(...taskIds(page))
      more.push(page.more)
      after = page.next
    }
    expect(seen).toEqual(['one', 'two', 'three'])
    expect(more).toEqual([true, true, false])
    // Events of other kinds do not hold the cursor back.
    const { next } = read({ after, kinds: ['taskChanged'] })
    add(settings)
    expect(read({ after: next, kinds: ['taskChanged'] }).next).not.toBe(next)
  })

  it('returns the newest events in the first call and nothing older later', () => {
    const { add, read } = open()
    add(task('one'), task('two'), task('three'))
    const page = read({ limit: 2 })
    expect(taskIds(page)).toEqual(['two', 'three'])
    expect(page).toMatchObject({ more: false, gap: null })
    expect(read({ after: page.next }).events).toEqual([])
  })

  it('names only the asked kinds that lost something', () => {
    const { add, read } = open('run-one', 200, 2)
    const { next } = read()
    add(task('one'), settings, task('two'), { kind: 'taskRemoved', taskId: 'two' })
    const page = read({ after: next })
    expect(page.gap).toMatchObject({ reason: 'evicted', kinds: ['taskChanged', 'settingsChanged'] })
    expect(page.gap?.resync.flatMap(({ tools }) => tools)).toEqual(
      expect.arrayContaining(['get_task', 'get_settings', 'get_extension_connection'])
    )
    expect(read({ after: next, kinds: ['taskRemoved'] }).gap).toBeNull()
    expect(read({ after: next, kinds: ['settingsChanged'] }).gap?.kinds).toEqual([
      'settingsChanged'
    ])
    // After the state was read again, the reader goes on without the gap.
    expect(read({ after: page.next }).gap).toBeNull()
  })

  it('keeps an opened link through thousands of task events', () => {
    const { add, read } = open()
    const { next } = read()
    add(link('https://example.test/watch'))
    for (let index = 0; index < 3000; index += 1) {
      add(task(`task-${index}`))
    }
    const page = read({ after: next, kinds: ['deepLink'] })
    expect(page.gap).toBeNull()
    expect(page.events).toHaveLength(1)
    expect(read({ after: next }).gap?.kinds).toEqual(['taskChanged'])
  })

  it('shows a restart as a gap of every asked kind and refuses a broken cursor', () => {
    const old = open('run-one')
    old.add(task('one'))
    const { next } = old.read()
    const fresh = open('run-two')
    fresh.add(task('two'))
    const page = fresh.read({ after: next })
    expect(page.gap).toMatchObject({ reason: 'restarted', kinds: DesktopEventKind.literals })
    // What the new run already recorded is not lost.
    expect(taskIds(page)).toEqual(['two'])
    expect(fresh.read({ after: page.next })).toMatchObject({ events: [], gap: null })
    for (const after of ['nonsense', '.1', 'run-two.', 'run-two.x', 'run-two.99', 'run-two.-1']) {
      expect(() => fresh.read({ after })).toThrow('This is not a cursor')
    }
  })

  it('shows the latest state to a reader who passed an earlier one', () => {
    const { add, read } = open()
    const transcript = (downloadId: string, status: 'running' | 'completed'): DesktopChange => ({
      kind: 'transcriptChanged',
      downloadId,
      status
    })
    add(transcript('one', 'running'), transcript('two', 'running'))
    const { next } = read()
    add(transcript('one', 'completed'))
    expect(read({ after: next })).toMatchObject({
      gap: null,
      events: [{ change: { downloadId: 'one', status: 'completed' } }]
    })
    expect(read().events).toHaveLength(2)
    // Every step of a task stays.
    add(task('one'), task('one'))
    expect(read({ kinds: ['taskChanged'] }).events).toHaveLength(2)
  })

  it('keeps sign-ins and overlong addresses out', () => {
    const { add, read } = open()
    add(link('https://quartz:pebble@example.test/watch?v=1'))
    add(link(`https://example.test/${'a'.repeat(5000)}`))
    const { events } = read()
    expect(JSON.stringify(events)).not.toMatch(/quartz|pebble/)
    expect(events[0].change).toMatchObject({ url: expect.stringContaining('example.test/watch') })
    expect(events[1].change).toMatchObject({ url: null })
  })
})

describe('what the application reports', () => {
  let server: Server
  let address = ''
  let authorization = ''
  const folder = mkdtempSync(join(tmpdir(), 'vidbee-events-'))

  /** One stateless request, as an agent sends it. */
  const call = async (input: DesktopEventsRequest) => {
    const response = await fetch(address, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/event-stream',
        Authorization: authorization,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_desktop_events', arguments: input }
      })
    })
    expect(response.status).toBe(200)
    const { result } = await response.json()
    return result
  }
  const poll = async (input: DesktopEventsRequest = {}) => {
    const result = await call(input)
    expect(result.isError, JSON.stringify(result)).not.toBe(true)
    return S.decodeUnknownSync(DesktopEventPage)(JSON.parse(result.content[0].text).result)
  }
  const changes = (page: DesktopEventPage) => page.events.map(({ change }) => change)

  beforeAll(async () => {
    vi.stubEnv('VIDBEE_MCP_CONFIG', join(folder, 'mcp.json'))
    server = createServer((request, response) => void handleMcpRequest(request, response))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const bound = server.address()
    if (bound === null || typeof bound === 'string') {
      throw new Error('No port')
    }
    publishMcpEndpoint('127.0.0.1', bound.port)
    address = `http://127.0.0.1:${bound.port}/mcp`
    const { mcpServers } = JSON.parse(getMcpStatus(1).httpConfig)
    authorization = mcpServers.vidbee.headers.Authorization
  })
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
    vi.unstubAllEnvs()
    rmSync(folder, { recursive: true, force: true })
  })
  beforeEach(() => {
    host.send.mockReset()
    host.warn.mockReset()
    host.order.length = 0
  })

  it('continues from one cursor over separate requests', async () => {
    const { next } = await poll()
    recordDesktopEvent(task('one'))
    const page = await poll({ after: next })
    expect(changes(page)).toEqual([task('one')])
    recordDesktopEvent(task('two'))
    expect(changes(await poll({ after: page.next }))).toEqual([task('two')])
    // An empty answer stays small.
    const quiet = await poll({ after: (await poll()).next })
    expect(JSON.stringify(quiet).length).toBeLessThan(200)
  })

  it('answers a broken cursor and an unknown kind with a message', async () => {
    const broken = await call({ after: 'nonsense' })
    expect(broken.isError).toBe(true)
    expect(broken.content[0].text).toContain('Call it again without after')
    expect((await call({ limit: 201 })).isError).toBe(true)
  })

  it('drops an event it cannot describe without failing the action or logging its content', async () => {
    const { next } = await poll()
    expect(() => recordDesktopEvent(task('x'.repeat(301)))).not.toThrow()
    expect(host.warn).toHaveBeenCalledOnce()
    expect(JSON.stringify(host.warn.mock.calls)).not.toContain('xxx')
    host.warn.mockImplementation(() => undefined)
    expect((await poll({ after: next })).events).toEqual([])
  })

  it('takes ids and states from the queue and the conversations, never content', async () => {
    const queue: ((event: TaskQueueEvent) => void)[] = []
    const agent: ((event: AgentRunEvent) => void)[] = []
    const ai: (() => void)[] = []
    const listen =
      <Listener>(listeners: Listener[]) =>
      (listener: Listener) => {
        listeners.push(listener)
        return () => void listeners.splice(listeners.indexOf(listener), 1)
      }
    const stop = startDesktopEventLog({
      queue: listen(queue),
      agent: listen(agent),
      aiSettings: listen(ai)
    })
    const { next } = await poll()
    const move = (from: string | null, to: string) => ({
      type: 'transition',
      taskId: 'one',
      from,
      to,
      reason: 'secret reason',
      task: { title: 'secret title' }
    })
    for (const event of [
      move(null, 'queued'),
      move('queued', 'running'),
      move('running', 'processing'),
      move('processing', 'running'),
      move('running', 'failed'),
      { type: 'progress', taskId: 'one' },
      { type: 'task-removed', taskId: 'one' }
    ]) {
      queue[0](event as unknown as TaskQueueEvent)
    }
    for (const type of ['run.started', 'message.delta', 'run.error']) {
      agent[0]({
        type,
        threadId: 'thread',
        runId: 'run',
        payload: { text: 'secret text' }
      } as unknown as AgentRunEvent)
    }
    ai[0]()
    const page = await poll({ after: next })
    expect(JSON.stringify(page)).not.toContain('secret')
    expect(changes(page)).toEqual([
      { kind: 'taskChanged', taskId: 'one', from: null, to: 'queued' },
      { kind: 'taskChanged', taskId: 'one', from: 'queued', to: 'running' },
      { kind: 'taskChanged', taskId: 'one', from: 'running', to: 'failed' },
      { kind: 'taskRemoved', taskId: 'one' },
      { kind: 'agentChanged', threadId: 'thread', runId: 'run', moment: 'run.started' },
      { kind: 'agentChanged', threadId: 'thread', runId: 'run', moment: 'run.error' },
      { kind: 'aiSettingsChanged' }
    ])
    stop()
    expect([queue, agent, ai]).toEqual([[], [], []])
  })

  it('tells open windows and agents when the settings screen resets everything', async () => {
    const { next } = await poll()
    host.send.mockImplementation((channel: string) => host.order.push(channel))
    expect(new SettingsService()).toBeDefined()
    host.handlers['settings.reset']({})
    expect(host.order).toEqual(['reset', 'queue', 'settings:changed'])
    expect(changes(await poll({ after: next }))).toEqual([settings])
  })

  it('sends agents only to tools that exist, and has a row for every kind', () => {
    const names = desktopMcpTools.map(({ definition }) => definition.name)
    const { gap } = open('run-two').read({ after: 'run-one.0' })
    const rows = gap?.resync ?? []
    for (const { kinds, tools, lost } of rows) {
      expect(names, kinds.join()).toEqual(expect.arrayContaining([...tools]))
      expect(tools.length > 0 || lost !== null, kinds.join()).toBe(true)
    }
    expect(rows.flatMap(({ kinds }) => kinds).toSorted()).toEqual(
      DesktopEventKind.literals.toSorted()
    )
  })
})
