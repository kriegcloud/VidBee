import { it } from '@effect/vitest'
import { beforeEach, describe, expect, vi } from 'vitest'

const api = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  itemsList: vi.fn(),
  resolve: vi.fn(),
  add: vi.fn(),
  update: vi.fn()
}))
const downloads = vi.hoisted(() => ({ resolveUrl: vi.fn(), findDuplicateDownload: vi.fn() }))
vi.mock('../src/main/lib/subscriptions-host', () => ({
  getDesktopSubscriptions: () => api,
  removeDesktopSubscription: vi.fn()
}))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: { getAll: () => ({ downloadPath: '/library' }) }
}))
vi.mock('../src/main/download-engine/args-builder', () => ({
  formatYtDlpCommand: vi.fn(),
  sanitizeFilenameTemplate: vi.fn(),
  toSharedSettings: vi.fn()
}))
vi.mock('../src/main/lib/asr-model-task', () => ({ enqueueAsrModelDownload: vi.fn() }))
vi.mock('../src/main/lib/database', () => ({ getDatabaseConnection: vi.fn() }))
vi.mock('../src/main/lib/download-facade', () => ({
  downloadEngine: { resolveUrl: downloads.resolveUrl },
  downloadGroupKey: vi.fn(),
  prepareDownloadTaskInput: vi.fn()
}))
vi.mock('../src/main/lib/history-manager', () => ({ historyManager: {} }))
vi.mock('../src/main/lib/task-queue-host', () => ({
  getDesktopTaskQueue: () => ({ findDuplicateDownload: downloads.findDuplicateDownload })
}))
vi.mock('../src/main/lib/transcript-host', () => ({ startTranscriptionForDownload: vi.fn() }))

import { createAgentTask } from '../src/main/lib/agent-management-host'
import { createMcpSubscriptionTools } from '../src/main/mcp/subscription-tools'

const tools = createMcpSubscriptionTools()
const invoke = (name: string, input: unknown) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, new AbortController().signal)
}
const url = 'https://www.instagram.com/test/'
const sources: Record<string, { platform: string; availableCategories: string[] }> = {
  [url]: {
    platform: 'instagram',
    availableCategories: ['stories', 'posts', 'reels', 'highlights', 'tagged']
  },
  'https://x.com/test': { platform: 'x', availableCategories: ['posts-with-media', 'media'] },
  'https://www.tiktok.com/@test': { platform: 'tiktok', availableCategories: ['posts', 'stories'] },
  'https://www.reddit.com/r/test': { platform: 'reddit', availableCategories: ['posts'] },
  'https://www.reddit.com/user/test': { platform: 'reddit', availableCategories: ['submitted'] },
  'https://example.org/feed': { platform: 'custom', availableCategories: [] }
}
const saved = (sourceUrl: string, categories: string[]) =>
  api.get.mockResolvedValue({
    id: 's',
    sourceUrl,
    feedUrl: sourceUrl,
    platform: sources[sourceUrl].platform,
    categories
  })

describe('Desktop subscription MCP', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.resolve.mockImplementation(({ rawUrl }: { rawUrl: string }) => ({
      sourceUrl: rawUrl,
      feedUrl: rawUrl,
      sourceKind: sources[rawUrl].availableCategories.length ? 'profile' : 'feed',
      profileOwner: 'test',
      ...sources[rawUrl]
    }))
    saved(url, ['posts'])
    api.add.mockImplementation(async (input: object) => ({ id: 's', enabled: false, ...input }))
    api.update.mockImplementation(async (input: object) => input)
  })

  it('saves the followed parts and the check interval of a profile', async () => {
    await invoke('create_subscription', {
      url,
      enabled: false,
      categories: ['posts', 'stories'],
      checkIntervalMs: 3_600_000
    })
    expect(api.add).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ categories: ['posts', 'stories'], checkIntervalMs: 3_600_000 })
    )
    await invoke('update_subscription', { id: 's', categories: ['reels'], checkIntervalMs: null })
    expect(api.update).toHaveBeenLastCalledWith({
      id: 's',
      categories: ['reels'],
      checkIntervalMs: null
    })
    await invoke('update_subscription', { id: 's', enabled: true })
    expect(api.update).toHaveBeenLastCalledWith({ id: 's', enabled: true })
  })

  it('refuses intervals and categories the window refuses', async () => {
    for (const patch of [
      { checkIntervalMs: 1_799_999 },
      { checkIntervalMs: 604_800_001 },
      { categories: ['Posts!'] },
      { categories: new Array(17).fill('posts') }
    ]) {
      await expect(invoke('update_subscription', { id: 's', ...patch })).rejects.toThrow()
      await expect(invoke('create_subscription', { url, ...patch })).rejects.toThrow()
    }
    expect(api.add).not.toHaveBeenCalled()
    expect(api.update).not.toHaveBeenCalled()
  })

  it('follows the parts of the new site when an update moves the subscription', async () => {
    const x = 'https://x.com/test'
    const feed = 'https://example.org/feed'
    const moved = async (input: object) => {
      await invoke('update_subscription', { id: 's', ...input })
      return api.update.mock.lastCall?.[0]
    }
    saved(feed, [])
    expect(await moved({ url, categories: ['posts', 'reels'] })).toMatchObject({
      platform: 'instagram',
      categories: ['posts', 'reels']
    })
    expect(await moved({ url })).toMatchObject({ categories: sources[url].availableCategories })
    saved('https://www.tiktok.com/@test', ['posts'])
    expect(await moved({ url, categories: ['posts', 'reels'] })).toMatchObject({
      categories: ['posts', 'reels']
    })
    saved(url, ['posts'])
    expect(await moved({ url: x, categories: ['media'] })).toMatchObject({
      platform: 'x',
      categories: ['media']
    })
    expect(await moved({ url: x })).toMatchObject({ categories: ['posts-with-media', 'media'] })
    expect(await moved({ url })).not.toHaveProperty('categories')
  })

  it('follows the listing of a Reddit user when a community subscription moves there', async () => {
    const user = 'https://www.reddit.com/user/test'
    saved('https://www.reddit.com/r/test', ['posts'])
    await invoke('update_subscription', { id: 's', url: user })
    expect(api.update.mock.lastCall?.[0]).toMatchObject({ categories: ['submitted'] })
    await expect(
      invoke('update_subscription', { id: 's', url: user, categories: ['posts'] })
    ).rejects.toThrow('Use submitted.')
  })

  it('keeps the sign-in of a feed whose address an agent writes back', async () => {
    const feed = 'https://example.org/feed'
    const signedIn = 'https://alice:s3cret@example.org/feed'
    api.get.mockResolvedValue({ id: 's', sourceUrl: signedIn, feedUrl: signedIn })
    expect(await invoke('update_subscription', { id: 's', url: feed, title: 'New' })).toEqual({
      subscription: { id: 's', title: 'New' },
      tested: false
    })
    saved(feed, [])
    expect(await invoke('update_subscription', { id: 's', url })).toMatchObject({
      subscription: { sourceUrl: url },
      tested: true
    })
  })

  it('names unknown parts and refuses parts of a feed', async () => {
    await expect(
      invoke('update_subscription', { id: 's', categories: ['posts', 'story'] })
    ).rejects.toThrow(/Unknown categories for instagram: story\. Use stories, posts/)
    await expect(invoke('create_subscription', { url, categories: ['media'] })).rejects.toThrow(
      /Unknown categories for instagram: media/
    )
    saved('https://example.org/feed', [])
    await expect(invoke('update_subscription', { id: 's', categories: ['posts'] })).rejects.toThrow(
      /this subscription is a feed/
    )
    expect(api.add).not.toHaveBeenCalled()
    expect(api.update).not.toHaveBeenCalled()
  })
})

describe('Subscription entries', () => {
  it('merges all subscriptions, newest first, and reads one alone', async () => {
    const entry = (id: string, publishedAt: number) => ({ id, publishedAt, title: id })
    api.list.mockResolvedValue({
      items: [
        { id: 's', title: 'First', items: [entry('a', 3), entry('b', 1)] },
        { id: 't', title: 'Second', items: [entry('c', 2)] }
      ]
    })
    expect(await invoke('list_subscription_items', { limit: 2 })).toEqual({
      items: [
        { ...entry('a', 3), subscriptionId: 's', subscriptionTitle: 'First' },
        { ...entry('c', 2), subscriptionId: 't', subscriptionTitle: 'Second' }
      ],
      total: 3,
      nextOffset: 2
    })
    expect(await invoke('list_subscription_items', { offset: 2, limit: 2 })).toMatchObject({
      items: [{ id: 'b', subscriptionId: 's' }],
      nextOffset: null
    })
    expect(api.itemsList).not.toHaveBeenCalled()
    api.itemsList.mockResolvedValue({ items: [entry('a', 3)], total: 26 })
    expect(await invoke('list_subscription_items', { subscriptionId: 's' })).toEqual({
      items: [entry('a', 3)],
      total: 26,
      nextOffset: 25
    })
    expect(api.itemsList).toHaveBeenCalledExactlyOnceWith({
      subscriptionId: 's',
      offset: 0,
      limit: 25
    })
    const last = { subscriptionId: 's', offset: 25 }
    expect(await invoke('list_subscription_items', last)).toMatchObject({ nextOffset: null })
  })
})

describe('Desktop task creation', () => {
  it('finds the task of a post that a short link names', async () => {
    const post = 'https://www.tiktok.com/@test/video/1'
    downloads.resolveUrl.mockResolvedValue(post)
    downloads.findDuplicateDownload.mockImplementation(({ url }: { url: string }) =>
      url === post
        ? { id: 'saved', kind: 'video', input: { url }, status: 'completed', progress: {} }
        : undefined
    )
    await expect(createAgentTask({ url: 'https://vm.tiktok.com/abc/' })).resolves.toMatchObject({
      created: false,
      task: { id: 'saved' }
    })
    expect(downloads.resolveUrl).toHaveBeenCalledWith('https://vm.tiktok.com/abc/')
  })
})
