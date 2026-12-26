import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  queue: { add: vi.fn(), get: vi.fn(), findDuplicateDownload: vi.fn(), stats: vi.fn() },
  engine: {
    getVideoInfo: vi.fn(),
    getActiveDownloads: vi.fn(),
    listSocialProfiles: vi.fn(),
    listOnlyFansProfiles: vi.fn()
  },
  prepare: vi.fn(),
  resolveUrl: vi.fn(),
  history: vi.fn(),
  link: vi.fn()
}))
vi.mock('../src/main/lib/download-facade', () => ({
  downloadEngine: { ...mocks.engine, resolveUrl: mocks.resolveUrl },
  downloadGroupKey: ({ url, singleVideo }: { url: string; singleVideo?: boolean }) =>
    url.includes('x.com') && !singleVideo ? 'social:x' : undefined,
  prepareDownloadTaskInput: mocks.prepare
}))
vi.mock('../src/main/lib/task-queue-host', () => ({ getDesktopTaskQueue: () => mocks.queue }))
vi.mock('../src/main/lib/history-manager', () => ({
  historyManager: { getHistory: mocks.history }
}))
vi.mock('../src/main/lib/download-metadata', () => ({
  hydrateDownloadMetadata: async (value: object) => value
}))
vi.mock('../src/main/lib/agent-capability-host', () => ({ inspectAgentEngine: vi.fn() }))
vi.mock('../src/main/lib/agent-management-host', () => ({
  createAgentTask: vi.fn(),
  getAgentTask: vi.fn(),
  manageAgentTask: vi.fn()
}))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: {
    getAll: () => ({
      oneClickQuality: 'worst',
      oneClickContainer: 'mkv',
      language: 'en',
      subtitleLanguages: 'en'
    })
  }
}))
vi.mock('../src/main/lib/parties/PartyOperations', () => ({
  partyOperations: { LinkMedia: mocks.link }
}))

import { createMcpTaskTools } from '../src/main/mcp/task-tools'
import { PartyFailure } from '../src/shared/Parties.model'

const tools = createMcpTaskTools()
const invoke = (name: string, input: unknown) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, new AbortController().signal)
}
const url = 'https://example.org/watch?v=abc'
const task = (id: string) => ({ id, kind: 'video', input: { url }, lastError: null })

describe('Desktop download MCP', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.resolveUrl.mockImplementation(async (value: string) => value)
    mocks.prepare.mockImplementation(async (_id: string, options: object) => ({ options }))
    mocks.queue.add.mockImplementation(async ({ id }: { id: string }) => ({ id }))
    mocks.queue.get.mockImplementation(task)
    mocks.engine.getActiveDownloads.mockReturnValue([])
    mocks.engine.listSocialProfiles.mockReturnValue([])
    mocks.engine.listOnlyFansProfiles.mockResolvedValue([])
    mocks.history.mockReturnValue([])
    mocks.link.mockReturnValue(Effect.succeed({ linked: 0, waiting: 1 }))
  })

  it('links started and already known downloads to the named parties', async () => {
    const started = (await invoke('download_media', { url, partyIds: ['p', 'q'] })) as {
      task: { id: string }
    }
    expect(started).toMatchObject({ created: true, parties: { linked: 0, waiting: 1 } })
    expect(mocks.link).toHaveBeenLastCalledWith(
      { partyIds: ['p', 'q'], taskIds: [started.task.id], linked: true },
      expect.any(Number)
    )
    expect(mocks.prepare.mock.lastCall?.[1]).not.toHaveProperty('partyIds')

    mocks.queue.add.mockClear()
    mocks.queue.findDuplicateDownload.mockReturnValue(task('known'))
    expect(await invoke('download_media', { url, partyIds: ['p'] })).toMatchObject({
      created: false,
      task: { id: 'known' }
    })
    expect(mocks.link.mock.lastCall?.[0]).toMatchObject({ taskIds: ['known'] })
    expect(mocks.queue.add).not.toHaveBeenCalled()
  })

  it('keeps the admitted download when linking fails and links nothing without parties', async () => {
    mocks.link.mockReturnValue(Effect.fail(new PartyFailure({ code: 'missing' })))
    expect(await invoke('download_media', { url, partyIds: ['gone'] })).toMatchObject({
      created: true,
      task: { id: expect.any(String) },
      parties: { error: expect.stringMatching(/Party missing.*link_party_media/) }
    })
    mocks.queue.findDuplicateDownload.mockReturnValueOnce(task('known'))
    const known = await invoke('download_media', { url, partyIds: ['gone'] })
    expect(known).toMatchObject({
      created: false,
      parties: { error: expect.stringContaining('The download itself is not affected') }
    })
    expect(JSON.stringify(known)).not.toContain('queued')
    mocks.link.mockClear()
    expect(await invoke('download_media', { url })).not.toHaveProperty('parties')
    expect(mocks.link).not.toHaveBeenCalled()
  })

  it('refuses parties for captions before anything is queued', async () => {
    await expect(
      invoke('download_media', { url, type: 'subtitles', partyIds: ['p'] })
    ).rejects.toThrow(/video or audio/)
    expect(mocks.queue.add).not.toHaveBeenCalled()
  })

  it('compares the expanded address of a short link with the queue', async () => {
    const short = 'https://vm.tiktok.com/abc/'
    const full = 'https://www.tiktok.com/@test/video/1'
    mocks.resolveUrl.mockResolvedValue(full)
    await invoke('download_media', { url: short })
    expect(mocks.resolveUrl).toHaveBeenCalledExactlyOnceWith(short)
    expect(mocks.queue.findDuplicateDownload.mock.lastCall?.[0].url).toBe(full)
    expect(mocks.prepare.mock.lastCall?.[1].url).toBe(full)
    await invoke('download_media', { url: short, type: 'subtitles' })
    expect(mocks.queue.findDuplicateDownload.mock.lastCall?.[0].url).toBe(full)
    expect(mocks.queue.add.mock.lastCall?.[0].input.url).toBe(full)
  })

  it('uses the saved container for video only and the queue group of the site', async () => {
    await invoke('download_media', { url: 'https://x.com/test/status/1' })
    expect(mocks.prepare.mock.lastCall?.[1]).toMatchObject({
      type: 'video',
      containerFormat: 'mkv'
    })
    expect(mocks.queue.add.mock.lastCall?.[0].groupKey).toBe('social:x')
    await invoke('download_media', { url, type: 'audio', containerFormat: 'mp4' })
    expect(mocks.prepare.mock.lastCall?.[1].containerFormat).toBeUndefined()
    expect(mocks.queue.add.mock.lastCall?.[0].groupKey).toBeUndefined()
  })

  it('takes one video of a post, and the whole post after it', async () => {
    const post = 'https://x.com/test/status/1'
    mocks.queue.findDuplicateDownload.mockReturnValue(task('single'))
    expect(await invoke('download_media', { url: post })).toMatchObject({ created: true })
    mocks.queue.findDuplicateDownload.mockReturnValue(undefined)
    await invoke('download_media', { url: post, singleVideo: true })
    expect(mocks.prepare.mock.lastCall?.[1]).toMatchObject({ url: post, singleVideo: true })
    expect(mocks.queue.add.mock.lastCall?.[0].groupKey).toBeUndefined()
  })

  it('downloads one listed format as the window does', async () => {
    const formats = [
      { format_id: '137', ext: 'mp4', vcodec: 'avc1', acodec: 'none' },
      { format_id: '18', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a' },
      { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a' }
    ]
    mocks.engine.getVideoInfo.mockResolvedValue({
      title: 'Movie',
      thumbnail: 'https://img.example.org/a.jpg',
      webpage_url: `${url}&full=1`,
      formats
    })
    for (const [input, format, audioFormat, index] of [
      [
        { formatId: '137' },
        '137+bestaudio[ext=m4a]/137+bestaudio/bestvideo+bestaudio/best',
        undefined,
        0
      ],
      [{ formatId: '18' }, '18/bestvideo+bestaudio/best', '', 1],
      [{ formatId: '140', type: 'audio', title: 'Mine' }, '140', undefined, 2]
    ] as const) {
      await invoke('download_media', { url, ...input })
      const options = mocks.prepare.mock.lastCall?.[1]
      expect(options).toMatchObject({
        url: `${url}&full=1`,
        title: 'title' in input ? input.title : 'Movie',
        thumbnail: 'https://img.example.org/a.jpg',
        singleVideo: true,
        selectedFormat: formats[index],
        origin: 'agent',
        format
      })
      expect(options.audioFormat).toBe(audioFormat)
      expect(options).not.toHaveProperty('formatId')
    }
    mocks.queue.add.mockClear()
    for (const input of [
      { formatId: 'gone' },
      { formatId: '140' },
      { formatId: '137', type: 'audio' },
      { formatId: '18', format: 'best' }
    ]) {
      await expect(invoke('download_media', { url, ...input })).rejects.toThrow(/formatId/)
    }
    expect(mocks.queue.add).not.toHaveBeenCalled()
  })

  it('links every download of a batch and reports a failed one alone', async () => {
    mocks.resolveUrl.mockRejectedValueOnce(new Error('No such post'))
    const { results } = (await invoke('download_batch', {
      urls: ['https://vm.tiktok.com/gone/', url],
      options: { partyIds: ['p'] }
    })) as { results: object[] }
    expect(results).toMatchObject([
      { error: 'No such post' },
      { created: true, parties: { waiting: 1 } }
    ])
    expect(mocks.link).toHaveBeenCalledTimes(1)
  })

  it('reads the history of one playlist or batch', async () => {
    const row = { title: 'Test', url, status: 'completed' }
    mocks.history.mockReturnValue([
      { ...row, id: 'a', playlistId: 'list', ytDlpLog: 'log' },
      { ...row, id: 'b', batchId: 'batch' },
      { ...row, id: 'c', playlistId: 'list', status: 'error' }
    ])
    const ids = async (input: object) =>
      ((await invoke('list_download_history', input)) as { items: { id: string }[] }).items.map(
        (item) => item.id
      )
    expect(await ids({ playlistId: 'list' })).toEqual(['a', 'c'])
    expect(await ids({ playlistId: 'list', status: 'error' })).toEqual(['c'])
    expect(await ids({ batchId: 'batch' })).toEqual(['b'])
    expect(await ids({})).toEqual(['a', 'b', 'c'])
    expect(await ids({ groupId: 'batch' })).toEqual(['b'])
    expect(await ids({ groupId: 'list' })).toEqual(['a', 'c'])
  })

  it('filters the history by site and by who started a download', async () => {
    mocks.history.mockReturnValue([
      { id: 'a', url: 'https://youtu.be/abc', origin: 'agent' },
      { id: 'b', url: 'https://www.youtube.com/watch?v=b', origin: 'subscription' },
      { id: 'c', url }
    ])
    for (const [filters, ids] of [
      [{ site: 'youtube' }, ['a', 'b']],
      [{ site: 'example.org' }, ['c']],
      [{ origin: 'manual' }, ['c']],
      [{ origin: 'subscription', site: 'youtube' }, ['b']]
    ] as const) {
      expect(await invoke('list_download_history', filters)).toMatchObject({
        items: ids.map((id) => ({ id })),
        total: ids.length
      })
    }
    await expect(invoke('list_download_history', { origin: 'window' })).rejects.toThrow()
  })

  it('shows the overall progress of the window next to the task counts', async () => {
    mocks.queue.stats.mockReturnValue({ running: 1 })
    expect(await invoke('get_queue_stats', {})).toEqual({ running: 1, progress: null })
    mocks.engine.getActiveDownloads.mockReturnValue([
      { id: 'a', batchId: 'now', status: 'downloading', progress: { percent: 50 } }
    ])
    mocks.history.mockReturnValue([
      { id: 'b', batchId: 'now', status: 'completed' },
      { id: 'c', batchId: 'before', status: 'completed' }
    ])
    expect(await invoke('get_queue_stats', {})).toMatchObject({
      running: 1,
      progress: { active: 1, completed: 1, total: 2, percent: 75 }
    })
  })

  it('groups downloads by profile, batch and playlist and one group by post', async () => {
    const mapped = 'https://x.com/test/status/1'
    mocks.engine.listSocialProfiles.mockReturnValue([
      { platform: 'x', owner: 'Test', categories: { media: { items: [{ url: mapped }] } } }
    ])
    mocks.engine.getActiveDownloads.mockReturnValue([
      { id: 'a', url: mapped, status: 'downloading', createdAt: 9, batchId: 'one' }
    ])
    const gallery = 'https://www.example.org/p/1'
    mocks.history.mockReturnValue([
      { id: 'a', url: mapped, status: 'completed', createdAt: 9, batchId: 'one' },
      {
        id: 'b',
        url: `${gallery}?img=1`,
        status: 'completed',
        createdAt: 5,
        batchId: 'two',
        batchTitle: '@owner'
      },
      { id: 'c', url: 'https://example.org/p/1/', status: 'error', createdAt: 4, batchId: 'two' },
      {
        id: 'd',
        url: 'https://example.org/p/2',
        status: 'cancelled',
        createdAt: 3,
        batchId: 'two'
      },
      { id: 'e', parentId: 'b', url: gallery, status: 'completed', createdAt: 6, batchId: 'two' },
      ...['f', 'g'].map((id) => ({
        id,
        url: `https://youtube.com/watch?v=${id}`,
        status: 'completed',
        createdAt: 2,
        origin: 'agent',
        playlistId: 'list',
        playlistTitle: 'Series',
        playlistSize: 7
      })),
      { id: 'h', url, status: 'completed', createdAt: 10 }
    ])
    const all = await invoke('list_download_groups', {})
    expect(all).toMatchObject({
      items: [
        {
          groupId: 'saved-social-profile:x:test',
          kind: 'profile',
          title: '@Test',
          site: 'twitter',
          total: 1,
          counts: { downloading: 1 }
        },
        {
          groupId: 'two',
          kind: 'batch',
          title: '@owner',
          total: 3,
          counts: { completed: 1, error: 1, cancelled: 1 },
          newestAt: 5
        },
        { groupId: 'list', kind: 'playlist', title: 'Series', size: 7, total: 2 }
      ],
      total: 3,
      nextOffset: null
    })
    expect(all).toHaveProperty(
      'sites',
      expect.arrayContaining([expect.objectContaining({ key: 'youtube', count: 2 })])
    )
    expect(await invoke('list_download_groups', { origin: 'agent' })).toMatchObject({
      items: [{ groupId: 'list' }],
      total: 1
    })
    expect(await invoke('list_download_groups', { groupId: 'two', limit: 1 })).toMatchObject({
      group: { groupId: 'two' },
      items: [{ counts: { completed: 1, error: 1 }, downloads: [{ id: 'b' }, { id: 'c' }] }],
      total: 2,
      nextOffset: 1
    })
    expect(await invoke('list_download_groups', { groupId: 'list' })).toMatchObject({ total: 2 })
    await expect(invoke('list_download_groups', { groupId: 'gone' })).rejects.toThrow(/groupId/)
  })

  it('still groups playlists when the saved profile maps cannot be read', async () => {
    mocks.engine.listSocialProfiles.mockImplementation(() => {
      throw new Error('closed')
    })
    mocks.engine.listOnlyFansProfiles.mockRejectedValue(new Error('closed'))
    mocks.history.mockReturnValue([{ id: 'a', url, status: 'error', playlistId: 'list' }])
    expect(await invoke('list_download_groups', {})).toMatchObject({
      items: [{ groupId: 'list', counts: { error: 1 } }]
    })
  })
})
