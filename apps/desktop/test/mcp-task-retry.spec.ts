import { it } from '@effect/vitest'
import { beforeEach, describe, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  queue: { get: vi.fn(), retryManual: vi.fn(), list: vi.fn(), getTaskLog: vi.fn() },
  retryDownload: vi.fn(),
  active: vi.fn(),
  history: vi.fn(),
  profiles: vi.fn()
}))
vi.mock('../src/main/lib/download-facade', () => ({
  downloadEngine: {
    retryDownload: mocks.retryDownload,
    getActiveDownloads: mocks.active,
    getPendingStart: vi.fn(),
    listSocialProfiles: mocks.profiles,
    listOnlyFansProfiles: async () => []
  },
  downloadGroupKey: vi.fn(),
  prepareDownloadTaskInput: vi.fn()
}))
vi.mock('../src/main/lib/task-queue-host', () => ({ getDesktopTaskQueue: () => mocks.queue }))
vi.mock('../src/main/lib/history-manager', () => ({
  historyManager: { getHistory: mocks.history }
}))
vi.mock('../src/main/lib/subscriptions-host', () => ({
  getDesktopSubscriptions: vi.fn(),
  removeDesktopSubscription: vi.fn()
}))
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: { getAll: () => ({}) } }))
vi.mock('../src/main/download-engine/args-builder', () => ({
  sanitizeFilenameTemplate: vi.fn(),
  toSharedSettings: vi.fn(),
  formatYtDlpCommand: vi.fn()
}))
vi.mock('../src/main/lib/asr-model-task', () => ({ enqueueAsrModelDownload: vi.fn() }))
vi.mock('../src/main/lib/database', () => ({ getDatabaseConnection: vi.fn() }))
vi.mock('../src/main/lib/transcript-host', () => ({ startTranscriptionForDownload: vi.fn() }))
vi.mock('../src/main/lib/download-metadata', () => ({ hydrateDownloadMetadata: vi.fn() }))
vi.mock('../src/main/lib/agent-capability-host', () => ({ inspectAgentEngine: vi.fn() }))
vi.mock('../src/main/lib/parties/PartyOperations', () => ({ partyOperations: {} }))

import { createMcpTaskTools } from '../src/main/mcp/task-tools'

const tools = createMcpTaskTools()
const invoke = (name: string, input: unknown) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, new AbortController().signal)
}
const url = 'https://x.com/test/media'
const task = (id: string, kind: string, status: string, options = {}) => ({
  id,
  kind,
  status,
  input: { url, options },
  progress: { percent: 0 },
  output: null,
  lastError: null
})
const has = (...tasks: ReturnType<typeof task>[]) =>
  mocks.queue.get.mockImplementation((id: string) => tasks.find((entry) => entry.id === id))

describe('Retry through MCP', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.retryDownload.mockResolvedValue(true)
    mocks.active.mockReturnValue([])
    mocks.profiles.mockReturnValue([])
    mocks.queue.list.mockReturnValue({ tasks: [], nextCursor: null })
  })

  // The function of the window takes over the present cookies, proxy and TikTok sign-in.
  it('retries downloads with the function of the window and other tasks in the queue', async () => {
    has(task('v', 'video', 'failed'), task('t', 'transcription', 'failed'))
    expect(await invoke('manage_task', { id: 'v', action: 'retry' })).toMatchObject({
      task: { id: 'v' }
    })
    expect(mocks.retryDownload).toHaveBeenCalledExactlyOnceWith('v')
    expect(mocks.queue.retryManual).not.toHaveBeenCalled()
    await invoke('manage_task', { id: 't', action: 'retry' })
    expect(mocks.queue.retryManual).toHaveBeenCalledExactlyOnceWith('t')
    expect(mocks.retryDownload).toHaveBeenCalledTimes(1)
  })

  it('updates a finished collection in a new task and still refuses other finished tasks', async () => {
    has(
      task('old', 'social-media', 'completed'),
      task('new', 'social-media', 'queued'),
      task('v', 'video', 'completed')
    )
    mocks.active.mockReturnValueOnce([{ id: 'other', url }]).mockReturnValue([
      { id: 'other', url },
      { id: 'new', url }
    ])
    expect(await invoke('manage_task', { id: 'old', action: 'retry' })).toMatchObject({
      task: { id: 'new', status: 'queued' },
      updateOf: 'old'
    })
    await expect(invoke('manage_task', { id: 'v', action: 'retry' })).rejects.toThrow(/failed/)
    expect(mocks.retryDownload).toHaveBeenCalledExactlyOnceWith('old')
  })

  it('reports a retry that the queue did not take', async () => {
    has(task('v', 'video', 'failed'))
    mocks.retryDownload.mockResolvedValue(false)
    await expect(invoke('manage_task', { id: 'v', action: 'retry' })).rejects.toThrow(/get_task/)
  })

  it('retries several tasks with a result for each', async () => {
    has(task('a', 'video', 'failed'), task('b', 'video', 'running'))
    expect(await invoke('manage_task', { ids: ['a', 'b', 'gone'], action: 'retry' })).toMatchObject(
      {
        results: [
          { id: 'a', task: { id: 'a' } },
          { id: 'b', error: expect.stringMatching(/failed or cancelled/) },
          { id: 'gone', error: expect.stringMatching(/not found/) }
        ],
        remaining: 0
      }
    )
  })

  it('retries the failed downloads of a group and says what is left', async () => {
    const rows = Array.from({ length: 101 }, (_, index) => ({
      id: `f${index}`,
      url,
      status: 'error',
      playlistId: 'list'
    }))
    mocks.history.mockReturnValue([
      { id: 'done', url, status: 'completed', playlistId: 'list' },
      { id: 'stopped', url, status: 'cancelled', playlistId: 'list' },
      { id: 'elsewhere', url, status: 'error', playlistId: 'other' },
      ...rows
    ])
    mocks.queue.get.mockImplementation((id: string) => task(id, 'video', 'failed'))
    const result = await invoke('manage_task', { groupId: 'list', action: 'retry' })
    expect(result).toHaveProperty('results.length', 100)
    expect(result).toHaveProperty('remaining', 1)
    expect(mocks.retryDownload.mock.calls.map(([id]) => id)).toEqual(
      rows.slice(0, 100).map((row) => row.id)
    )
  })

  it('retries the failed posts of a mapped profile, which the window shows as one group', async () => {
    mocks.profiles.mockReturnValue([
      { platform: 'x', owner: 'Test', categories: { media: { items: [{ url }] } } }
    ])
    mocks.history.mockReturnValue([
      { id: 'a', url, status: 'error', batchId: 'one' },
      { id: 'b', url: 'https://x.com/else/1', status: 'error', batchId: 'two' }
    ])
    has(task('a', 'video', 'failed'))
    expect(
      await invoke('manage_task', { groupId: 'saved-social-profile:x:test', action: 'retry' })
    ).toMatchObject({ results: [{ id: 'a' }], remaining: 0 })
  })

  it('accepts several tasks for a retry only and needs exactly one target', async () => {
    for (const input of [
      { ids: ['a'], action: 'cancel' },
      { groupId: 'list', action: 'remove' },
      { action: 'retry' },
      { id: 'a', ids: ['b'], action: 'retry' }
    ]) {
      await expect(invoke('manage_task', input)).rejects.toThrow()
    }
    expect(mocks.retryDownload).not.toHaveBeenCalled()
  })
})

describe('The yt-dlp command of a task', () => {
  const command = async (ytDlpCommand?: string) => {
    has(task('v', 'video', 'failed', { ytDlpCommand }))
    return (await invoke('get_task', { id: 'v' })) as {
      ytDlpCommand?: string
      ytDlpCommandNote?: string
    }
  }

  it('is returned without any sign-in', async () => {
    const secret = 'hidden-value'
    const { ytDlpCommand } = await command(
      [
        'yt-dlp --add-header "Authorization: Bearer hidden-value"',
        '--add-header "X-Custom: say \\"hidden-value\\" twice"',
        `--add-header=Referer:${secret} --username ${secret} -p ${secret} -u${secret} --video-password="${secret}"`,
        `--proxy http://user:${secret}@proxy.example:8080 --extractor-args "youtube:po_token=${secret}"`,
        `--cookies "/home/test/My cookies.txt" -f best https://example.org/watch?v=abc&token=${secret}`
      ].join(' ')
    )
    expect(ytDlpCommand).not.toContain(secret)
    expect(ytDlpCommand).toContain('-f best')
    expect(ytDlpCommand).toContain('proxy.example:8080')
    expect(ytDlpCommand).toContain('https://example.org/watch?v=abc')
  })

  it('is left out with a reason when its quotes cannot be read', async () => {
    const result = await command('yt-dlp --password "hidden value --format best')
    expect(result.ytDlpCommand).toBeUndefined()
    expect(result.ytDlpCommandNote).toMatch(/sign-in/)
  })

  it('says when Desktop saved none', async () => {
    const result = await command()
    expect(result.ytDlpCommand).toBeUndefined()
    expect(result.ytDlpCommandNote).toMatch(/not recorded/)
  })
})
