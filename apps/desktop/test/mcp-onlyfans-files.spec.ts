import { it } from '@effect/vitest'
import type { OnlyFansRecoveryRequest } from '@vidbee/downloader-core/onlyfans-profile'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { makeOnlyFansRecovery } from '../src/main/lib/legacy/OnlyFansRecovery.driver'

type Host = Parameters<typeof makeOnlyFansRecovery>[0]
type Item = ReturnType<Host['items']>[number]
type FileState = Awaited<ReturnType<Host['verify']>>[number]['state']

const url = 'https://onlyfans.com/example'
const app = vi.hoisted(() => ({ recovery: vi.fn(), command: vi.fn() }))
vi.mock('../src/main/lib/legacy/OnlyFansRecovery.entry', () => ({ onlyFansRecovery: app.recovery }))
vi.mock('../src/main/lib/download-facade', () => ({
  downloadEngine: { onlyFansProfileCommand: app.command }
}))

import { createMcpOnlyFansTools } from '../src/main/mcp/onlyfans-tools'

const tools = createMcpOnlyFansTools()
const invoke = (name: string, input: unknown, signal = new AbortController().signal) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, signal)
}
/** Let the timers of a call run until it answers. */
const settled = async (call: Promise<unknown>) => {
  const outcome = call.then(
    (value) => ({ value }),
    (error: unknown) => ({ error })
  )
  await vi.advanceTimersByTimeAsync(20_000)
  const result = await outcome
  if ('error' in result) {
    throw result.error
  }
  return result.value
}
const read = (input: object = {}) => settled(invoke('get_onlyfans_files', { url, ...input }))
const manage = (input: object) => settled(invoke('manage_onlyfans_files', { url, ...input }))

/** The real engine of the window over a map and files that a test can change. */
function setUp(states: readonly FileState[], checkMs = 0) {
  const files = [...states]
  const items = files.map(
    (state, index): Item => ({
      id: `${index + 1}`,
      postId: '12',
      category: 'videos',
      state: 'available',
      downloaded: state !== 'never'
    })
  )
  const stateOf = (id: string) => files[Number(id) - 1]
  const queue = (id: string) => {
    files[Number(id) - 1] = 'active'
  }
  const host = {
    items: () => items,
    lastResponseAt: vi.fn((): number | undefined => undefined),
    mapping: vi.fn(() => false),
    closing: () => false,
    directory: () => '/default',
    verify: vi.fn(async (_url: string, selected: readonly Item[]) => {
      await new Promise((resolve) => setTimeout(resolve, checkMs))
      return selected.map(({ id }) => ({ id, state: stateOf(id), path: `/library/${id}.mp4` }))
    }),
    restore: vi.fn(async (_url: string, id: string) => {
      queue(id)
      return true
    }),
    enqueue: vi.fn(async ({ itemIds }: { itemIds: string[] }) => {
      itemIds.forEach(queue)
      return { count: itemIds.length }
    }),
    started: vi.fn()
  }
  const engine = makeOnlyFansRecovery(host)
  const map = { state: 'complete', items }
  app.recovery.mockImplementation((input: OnlyFansRecoveryRequest) =>
    Effect.sync(() => engine.command(input))
  )
  app.command.mockImplementation(async () => map)
  return { files, items, map, host, engine }
}

describe('OnlyFans files over MCP', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits for the file check, then pages the items with their state on disk', async () => {
    const { items, host } = setUp(['present', 'missing', 'never', 'missing', 'unavailable'], 600)
    items[2].state = 'locked'
    expect(await read({ url: `${url}/media`, limit: 2 })).toEqual({
      url,
      map: 'complete',
      checking: false,
      requests: [],
      counts: { present: 1, missing: 2, never: 1, active: 0, unverified: 0, unavailable: 1 },
      total: 5,
      nextOffset: 2,
      items: [
        {
          id: '1',
          file: 'present',
          path: '/library/1.mp4',
          postId: '12',
          category: 'videos',
          access: 'available'
        },
        expect.objectContaining({ id: '2', file: 'missing' })
      ]
    })
    expect(await read({ file: 'missing', offset: 1 })).toMatchObject({
      total: 2,
      nextOffset: null,
      items: [{ id: '4' }]
    })
    expect(await read({ file: 'never' })).toMatchObject({ items: [{ id: '3', access: 'locked' }] })
    expect(host.verify).toHaveBeenCalledTimes(1)
    await read({ recheck: true })
    expect(host.verify).toHaveBeenCalledTimes(2)
  })

  it('says that a long check still runs instead of showing no files', async () => {
    setUp(['present'], 14_000)
    expect(await read()).toEqual({ url, map: 'complete', checking: true, requests: [] })
    expect(await read()).toMatchObject({ checking: false, total: 1 })
    expect(await manage({ action: 'restore', all: true })).toEqual({
      map: 'complete',
      remaining: 0,
      requests: []
    })
    setUp(['missing'], 60_000)
    await expect(manage({ action: 'restore', all: true })).rejects.toThrow(/still being checked/)
  })

  it('answers although downloads change all the time, and never with a check from before', async () => {
    const { files, host, engine } = setUp(['present', 'never'], 2000)
    const changes = setInterval(() => engine.invalidate(url), 500)
    expect(await read()).toMatchObject({ checking: false, counts: { present: 1, never: 1 } })
    clearInterval(changes)
    // Somebody asks, does not wait for the result, and comes back after a download has finished.
    engine.command({ url, action: 'verify' })
    await vi.advanceTimersByTimeAsync(3000)
    files[1] = 'present'
    engine.invalidate(url)
    expect(await read()).toMatchObject({ checking: false, counts: { present: 2, never: 0 } })
    const checks = host.verify.mock.calls.length
    expect(await read()).toMatchObject({ checking: false, counts: { present: 2 } })
    expect(host.verify).toHaveBeenCalledTimes(checks)
  })

  it('restores chosen files and explains what it skipped', async () => {
    const { host } = setUp(['missing', 'present', 'never', 'missing'])
    host.restore.mockImplementationOnce(async () => {
      throw new Error('offline')
    })
    const result = await manage({
      action: 'restore',
      itemIds: ['1', '2', '4', '99'],
      customDownloadPath: '/chosen'
    })
    const request = {
      id: expect.any(String),
      action: 'restore',
      phase: 'done',
      total: 4,
      queued: 1,
      skipped: 2,
      failed: 1
    }
    expect(result).toEqual({ requests: [request] })
    expect(host.restore.mock.calls).toEqual([
      [url, '1', '/chosen'],
      [url, '4', '/chosen']
    ])
    const [{ id: requestId }] = (result as { requests: { id: string }[] }).requests
    expect(await read({ requestId, limit: 2 })).toEqual({
      url,
      request,
      total: 3,
      nextOffset: 2,
      items: [
        { id: '1', outcome: 'failed', reason: 'failed' },
        { id: '2', outcome: 'skipped', reason: 'present' }
      ]
    })
    expect(await read({ requestId, offset: 2 })).toMatchObject({
      items: [{ id: '99', outcome: 'skipped', reason: 'access' }]
    })
    // Only a download that was missing from the queue can have a notice on Home.
    expect(host.started).not.toHaveBeenCalled()
  })

  it('takes every accessible item of the matching state with all', async () => {
    const { items, host } = setUp(['never', 'missing', 'never', 'never', 'missing'])
    items[3].state = 'locked'
    items[4].state = 'locked'
    expect(await manage({ action: 'download', all: true })).toMatchObject({
      map: 'complete',
      remaining: 0,
      requests: [{ action: 'download', phase: 'done', total: 2, queued: 2 }]
    })
    expect(host.enqueue.mock.calls.flatMap(([{ itemIds }]) => itemIds)).toEqual(['1', '3'])
    expect(host.started).toHaveBeenCalledExactlyOnceWith(url)
    expect(await manage({ action: 'restore', all: true })).toMatchObject({
      requests: [{ action: 'restore', total: 1, queued: 1 }]
    })
    expect(host.restore).toHaveBeenCalledExactlyOnceWith(url, '2', '/default')
    expect(await manage({ action: 'download', all: true })).toMatchObject({ requests: [] })
  })

  it('takes what is mapped so far and at most one selection, and the rest with the next call', async () => {
    const { host, map } = setUp(Array.from({ length: 10_002 }, () => 'never' as const))
    map.state = 'mapping'
    host.mapping.mockReturnValue(true)
    host.lastResponseAt.mockReturnValue(1_766_700_000_000)
    expect(await read({ limit: 1 })).toMatchObject({
      map: 'mapping',
      lastResponseAt: 1_766_700_000_000,
      counts: { never: 10_002 }
    })
    const all = { action: 'download', all: true }
    const waiting = { phase: 'waiting', skipped: 0 }
    expect(await manage(all)).toMatchObject({
      map: 'mapping',
      remaining: 2,
      requests: [{ ...waiting, total: 10_000 }]
    })
    expect(await manage(all)).toMatchObject({ remaining: 0, requests: [{ ...waiting, total: 2 }] })
    expect(await manage(all)).toEqual({ map: 'mapping', remaining: 0, requests: [] })
  })

  it('keeps a selection waiting while a map uses the browser, and cancels it only then', async () => {
    const { host } = setUp(['missing', 'missing'])
    host.mapping.mockReturnValue(true)
    const waiting = (await manage({ action: 'restore', itemIds: ['1'] })) as {
      requests: { id: string }[]
    }
    expect(waiting).toMatchObject({ requests: [{ phase: 'waiting', queued: 0 }] })
    const requestId = waiting.requests[0].id
    // The window reads the same selections.
    expect(await read()).toMatchObject({ requests: [{ id: requestId, phase: 'waiting' }] })
    expect(await manage({ action: 'cancel', requestId })).toMatchObject({
      cancelled: true,
      requests: [{ id: requestId, phase: 'cancelled' }]
    })
    host.mapping.mockReturnValue(false)
    const done = (await manage({ action: 'restore', itemIds: ['2'] })) as typeof waiting
    expect(await manage({ action: 'cancel', requestId: done.requests[0].id })).toMatchObject({
      cancelled: false,
      requests: [{ phase: 'done', queued: 1 }]
    })
    expect(host.restore).toHaveBeenCalledExactlyOnceWith(url, '2', '/default')
    await expect(manage({ action: 'cancel', requestId: 'gone' })).rejects.toThrow(/No such request/)
    await expect(read({ requestId: 'gone' })).rejects.toThrow(/No such request/)
  })

  it('refuses unclear calls before it changes anything', async () => {
    const { host } = setUp(['missing'])
    app.recovery.mockClear()
    for (const input of [
      { action: 'restore' },
      { action: 'restore', itemIds: ['1'], all: true },
      { action: 'restore', itemIds: ['1'], requestId: 'one' },
      { action: 'download', itemIds: [] },
      { action: 'download', itemIds: ['a'] },
      { action: 'download', itemIds: ['1'], customDownloadPath: 'relative' },
      { action: 'cancel' },
      { action: 'cancel', requestId: 'one', all: true },
      { action: 'restore', itemIds: ['1'], url: 'https://fansly.com/example' }
    ]) {
      await expect(manage(input)).rejects.toThrow()
    }
    await expect(read({ file: 'missing', requestId: 'one' })).rejects.toThrow(/not both/)
    await expect(read({ url: 'https://example.com/x' })).rejects.toThrow(/OnlyFans profile/)
    expect(app.recovery).not.toHaveBeenCalled()
    expect(host.verify).not.toHaveBeenCalled()
  })

  it('stops waiting when the caller goes away, and leaves the selection in the queue', async () => {
    const { host } = setUp(['missing'])
    host.mapping.mockReturnValue(true)
    const caller = new AbortController()
    const call = invoke(
      'manage_onlyfans_files',
      { url, action: 'restore', itemIds: ['1'] },
      caller.signal
    )
    const refused = expect(call).rejects.toThrow(/abort/i)
    await vi.advanceTimersByTimeAsync(300)
    caller.abort()
    await vi.advanceTimersByTimeAsync(300)
    await refused
    host.mapping.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(600)
    expect(host.restore).toHaveBeenCalledTimes(1)
  })
})
