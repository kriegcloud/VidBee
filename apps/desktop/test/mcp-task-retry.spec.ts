import { it } from '@effect/vitest'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'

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

import { startFailurePause } from '../src/main/lib/legacy/FailurePause.driver'
import { publicReason } from '../src/main/mcp/public-text'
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

describe('Resuming a group through MCP', () => {
  const check = 'ERROR: ChallengeError: Cloudflare challenge at https://x.com/a?token=hidden-value'
  const member = (id: string, batchId: string, status: string, error?: string, reason?: string) => {
    const { input, ...rest } = task(id, 'video', status)
    return {
      ...rest,
      parentId: null,
      input: { ...input, options: { batchId } },
      statusReason: reason ?? null,
      lastError: error ? { rawMessage: error } : null
    }
  }
  const row = ({ id, input, status, statusReason, lastError }: ReturnType<typeof member>) => ({
    id,
    url,
    batchId: input.options.batchId,
    status: status === 'failed' ? 'error' : 'pending',
    internalStatus: status,
    statusReason,
    error: lastError?.rawMessage,
    createdAt: 1
  })
  const options = { settings: { cookiesPath: 'present' } }
  let stop = () => {}

  const start = (members: ReturnType<typeof member>[]) => {
    const queue = {
      get: (id: string) => members.find((entry) => entry.id === id),
      list: ({ status }: { status?: string }) => ({
        tasks: members.filter((entry) => entry.status === status),
        nextCursor: null
      }),
      on: () => () => {},
      pause: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      retryManual: vi.fn().mockResolvedValue(undefined)
    }
    stop = startFailurePause({ announce: vi.fn(), options: () => options, queue: queue as never })
    mocks.history.mockReturnValue(members.filter(({ status }) => status === 'failed').map(row))
    mocks.active.mockReturnValue(members.filter(({ status }) => status === 'paused').map(row))
    return queue
  }

  beforeEach(() => {
    vi.resetAllMocks()
    mocks.profiles.mockReturnValue([])
    mocks.queue.list.mockReturnValue({ tasks: [], nextCursor: null })
  })
  afterEach(() => stop())

  it('continues what waits and retries what failed for the same cause', async () => {
    const queue = start([
      member('failed', 'one', 'failed', check),
      member('gone', 'one', 'failed', 'ERROR: video unavailable'),
      member('cookies', 'one', 'failed', 'ERROR: login required'),
      member('waits', 'one', 'paused', undefined, 'repeated-failure:browser-check'),
      member('by hand', 'one', 'paused', undefined, 'user'),
      member('elsewhere', 'two', 'paused', undefined, 'repeated-failure:browser-check')
    ])
    const list = await invoke('list_download_groups', { groupId: 'one' })
    expect(list).toMatchObject({
      group: {
        problems: [
          { cause: 'browser-check', failed: 1, waiting: 1 },
          { cause: 'cookies', failed: 1, waiting: 0, error: 'ERROR: login required' }
        ]
      }
    })
    expect(JSON.stringify(list)).toContain('Cloudflare challenge')
    expect(JSON.stringify(list)).not.toContain('hidden-value')

    expect(await invoke('manage_task', { groupId: 'one', action: 'resume' })).toEqual({
      results: [{ cause: 'browser-check', resumed: 2 }]
    })
    expect(queue.resume.mock.calls).toEqual([['waits', options]])
    expect(queue.retryManual.mock.calls).toEqual([['failed', options]])

    expect(
      await invoke('manage_task', { groupId: 'one', action: 'resume', cause: 'cookies' })
    ).toEqual({ results: [{ cause: 'cookies', resumed: 1 }] })
    expect(queue.retryManual).toHaveBeenLastCalledWith('cookies', options)
  })

  it('takes every batch under the header of a mapped profile', async () => {
    mocks.profiles.mockReturnValue([
      { platform: 'x', owner: 'Test', categories: { media: { items: [{ url }] } } }
    ])
    const queue = start([
      member('a', 'one', 'paused', undefined, 'repeated-failure:cookies'),
      member('b', 'two', 'paused', undefined, 'repeated-failure:cookies')
    ])
    expect(
      await invoke('manage_task', { groupId: 'saved-social-profile:x:test', action: 'resume' })
    ).toEqual({ results: [{ cause: 'cookies', resumed: 2 }] })
    expect(queue.resume.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
  })

  it('says what to do when nothing waits, and refuses a cause without its group', async () => {
    start([member('failed', 'one', 'failed', check)])
    const input = { groupId: 'one', action: 'resume' }
    await expect(invoke('manage_task', input)).rejects.toThrow(/Use retry/)
    await expect(invoke('manage_task', { ...input, cause: 'network' })).rejects.toThrow(/problems/)
    for (const refused of [
      { id: 'failed', action: 'resume', cause: 'cookies' },
      { groupId: 'one', action: 'retry', cause: 'cookies' },
      { ids: ['failed'], action: 'resume' }
    ]) {
      await expect(invoke('manage_task', refused)).rejects.toThrow(/only works/)
    }
  })

  it('says why a task waits', async () => {
    has(member('waits', 'one', 'paused', undefined, 'repeated-failure:cookies'))
    expect(await invoke('get_task', { id: 'waits' })).toMatchObject({
      statusReason: 'repeated-failure:cookies'
    })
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

  /** Quotes an argument as the recorded command does. */
  const quoted = (argument: string) =>
    /[\s"'\\]/.test(argument) ? `"${argument.replace(/(["\\])/g, '\\$1')}"` : argument

  it('and the reason of a failure hold no part of a proxy password with a special sign', async () => {
    for (const sign of ["'", '"', '<', '>', '`', '\\', '#', '/', '@', ' ']) {
      for (const scheme of ['http://', 'socks5://', '']) {
        const proxy = `${scheme}me:p${sign}ss1Q@proxy.example:8080`
        const { ytDlpCommand } = await command(
          `yt-dlp --proxy ${quoted(proxy)} -f best https://example.org/watch?v=abc`
        )
        expect(ytDlpCommand, proxy).not.toMatch(/me:|ss1Q/)
        expect(ytDlpCommand, proxy).toContain('proxy.example:8080')
        expect(ytDlpCommand, proxy).toContain('-f best https://example.org/watch?v=abc')
      }
    }
    for (const sign of ["'", '"', '<', '>', '`', '\\', '#', '/', '@']) {
      const reason = publicReason(
        new Error(`ERROR: Cannot connect to http://me:p${sign}ss1Q@proxy.example:8080 (refused)`)
      )
      expect(reason, sign).not.toMatch(/me:|ss1Q/)
      expect(reason, sign).toMatch(/^ERROR: Cannot connect to http:\/\/.*proxy\.example:8080/)
    }
  })

  it('and the reason of a failure hide a proxy whose user name is an e-mail address', async () => {
    // curl_cffi prints this one, which yt-dlp uses to look like a browser.
    const proxy = 'http://ann@corp.example:p"ss1Q@proxy.example:8080'
    const { ytDlpCommand } = await command(`yt-dlp --proxy ${quoted(proxy)} -f best`)
    expect(ytDlpCommand).toBe('yt-dlp --proxy http://proxy.example:8080/ -f best')
    expect(
      publicReason(new Error(`ERROR: curl: (5) Unsupported proxy syntax in '${proxy}': Bad port.`))
    ).toBe(
      "ERROR: curl: (5) Unsupported proxy syntax in 'http://<redacted>@proxy.example:8080/': Bad port."
    )
    // Python prints a text with both kinds of quotes with a backslash in front of the single one.
    expect(
      publicReason(
        new Error(
          `ERROR: TransportError('in socks5h://ann@corp.example:80\\'"ss1Q@127.0.0.1:9: Bad.')`
        )
      )
    ).toBe("ERROR: TransportError('in socks5h://<redacted>@127.0.0.1:9: Bad.')")
  })

  it('holds no sign-in that stands in the same quotes as its option', async () => {
    const { ytDlpCommand } = await command(
      'yt-dlp "--proxy=http://me:p ss1Q@proxy.example:8080" "--password=p ss1Q" "-pp ss1Q" "-u" "p ss1Q" "--add-header=X: p ss1Q" -f best'
    )
    expect(ytDlpCommand).toBe(
      'yt-dlp --proxy=http://proxy.example:8080/ --password: <redacted> -p<redacted> -u <redacted> --add-header=<redacted> -f best'
    )
  })

  it('is no part of the reason of a failure, also with its options in quotes', () => {
    for (const line of [
      'yt-dlp "--proxy=http://me:p ss1Q@proxy.example:8080" -f best',
      `[debug] Command-line config: ['--geo-verification-proxy', 'http://me:p"]ss1Q@proxy.example:1']`
    ]) {
      expect(publicReason(new Error(`${line}\nThe disk is full`))).toBe('The disk is full')
    }
  })

  it('leaves the reason of a failure that names a file or an option with one dash', () => {
    for (const reason of [
      "OSError: [Errno 36] File name too long: '-Live- in Berlin.mp4'",
      'Media playlist "-Best of-" is private',
      "Unrecognized option '-http_proxy'"
    ]) {
      expect(publicReason(new Error(reason))).toBe(reason)
    }
  })

  it('is read in linear time, also with a very long option', async () => {
    const begin = performance.now()
    await command(`yt-dlp ${'--header'.repeat(25_000)}@`)
    expect(performance.now() - begin).toBeLessThan(1000)
  })

  it('is not returned when a quote stays open, and the check takes no time', async () => {
    const begin = performance.now()
    const { ytDlpCommand, ytDlpCommandNote } = await command(`yt-dlp ${'\\"'.repeat(100_000)}`)
    expect(ytDlpCommand).toBeUndefined()
    expect(ytDlpCommandNote).toContain('left out')
    expect(performance.now() - begin).toBeLessThan(1000)
  })

  it('keeps the addresses of pages and a proxy without a sign-in as they are', async () => {
    for (const text of [
      'yt-dlp --proxy host:1080 -f best https://www.tiktok.com/@name/video/1',
      'yt-dlp --proxy "" "https://example.org/a b"',
      'yt-dlp --proxy=socks5://host:1080 https://example.org/watch?v=abc&list=1'
    ]) {
      expect((await command(text)).ytDlpCommand).toBe(text)
    }
    // Nothing tells this file from the end of a password, so the mark stays and says that a part is missing.
    expect((await command('yt-dlp http://nas:8080/talk@1080p.mp4')).ytDlpCommand).toContain(
      'http://<redacted>@1080p.mp4'
    )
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
