// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'

const main = vi.hoisted(() => ({ connection: vi.fn(), jobs: vi.fn(), queue: vi.fn() }))
vi.mock('../src/renderer/src/lib/ipc', () => ({
  ipcServices: {
    browserCookies: { getExtensionConnection: main.connection },
    download: { cancelMappingJob: vi.fn(), listMappingJobs: main.jobs }
  }
}))
vi.mock('../src/renderer/src/runtime/PartyClient.entry', () => ({
  partyClient: async () => ({ 'Parties.MapQueue': main.queue })
}))
vi.mock('../src/renderer/src/i18n', () => ({ default: { t: (key) => key } }))

const job = { id: 'a', state: 'running', category: 'posts' }
const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))
let hidden = false
let unmount

const show = (isShown) => {
  hidden = !isShown
  document.dispatchEvent(new Event('visibilitychange'))
}

const render = async (useValue) => {
  const seen = []
  const Probe = () => {
    seen.push(useValue())
    return null
  }
  const root = createRoot(document.createElement('div'))
  unmount = () => act(() => root.unmount())
  await act(() => root.render(createElement(Probe)))
  await wait(0)
  return seen
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  vi.useFakeTimers()
  vi.resetModules()
  main.jobs.mockReset().mockResolvedValue([])
  main.connection.mockReset().mockResolvedValue({ connected: false, sites: [], sources: [] })
  main.queue.mockReset().mockResolvedValue({ autoDownload: true, queue: null })
})

afterEach(() => {
  unmount()
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'hidden')
})

it('reads the job list every 5 s while it is empty and every 1.5 s while it is not', async () => {
  const { refreshMappingJobs, useMappingJobs } = await import(
    '../src/renderer/src/hooks/use-mapping-jobs'
  )
  const seen = await render(useMappingJobs)
  expect(main.jobs).toHaveBeenCalledTimes(1)
  await wait(4999)
  expect(main.jobs).toHaveBeenCalledTimes(1)
  await wait(1)
  expect(main.jobs).toHaveBeenCalledTimes(2)

  // The window reads at once after it queued a job itself, and then follows it closely.
  main.jobs.mockResolvedValue([job])
  await act(refreshMappingJobs)
  expect(seen.at(-1)).toEqual([job])
  main.jobs.mockClear()
  await wait(3000)
  expect(main.jobs).toHaveBeenCalledTimes(2)
  await unmount()
  await wait(20_000)
  expect(main.jobs).toHaveBeenCalledTimes(2)
})

it.each([
  ['job list', 'use-mapping-jobs', 'useMappingJobs', main.jobs],
  ['extension', 'use-extension-connected', 'useExtensionConnected', main.connection],
  [
    'extension settings',
    'use-extension-cookie-connection',
    'useExtensionCookieConnection',
    main.connection
  ]
])(
  'stops the %s poll while the window is hidden and reads once on return',
  async (_name, file, hook, read) => {
    main.jobs.mockResolvedValue([job])
    const module = await import(`../src/renderer/src/hooks/${file}.ts`)
    await render(() => module[hook]())
    show(false)
    read.mockClear()
    await wait(60_000)
    expect(read).not.toHaveBeenCalled()
    show(true)
    await wait(0)
    expect(read).toHaveBeenCalledTimes(1)
    await wait(2000)
    expect(read).toHaveBeenCalledTimes(2)
  }
)

it('does not render the caller for a new contact of a connected extension', async () => {
  let lastSeenAt = 0
  main.connection.mockImplementation(async () => {
    lastSeenAt += 1
    return { connected: true, lastSeenAt, sites: [], sources: [] }
  })
  const { useExtensionConnected } = await import(
    '../src/renderer/src/hooks/use-extension-connected'
  )
  const seen = await render(useExtensionConnected)
  await wait(20_000)
  expect(lastSeenAt).toBeGreaterThan(9)
  expect(seen.filter(Boolean).length).toBeLessThanOrEqual(2)
  main.connection.mockResolvedValue({ connected: false, sites: [], sources: [] })
  await wait(2000)
  expect(seen.at(-1)).toBe(false)
})

it('rests the idle map queue poll while hidden, but follows a run to its end', async () => {
  const { useProfileMapQueue } = await import('../src/renderer/src/lib/map-queue-client')
  const seen = await render(useProfileMapQueue)
  show(false)
  main.queue.mockClear()
  await wait(60_000)
  expect(main.queue).not.toHaveBeenCalled()

  const queue = { partyId: null, phase: 'mapping', url: 'https://example.test/a' }
  main.queue.mockResolvedValue({ autoDownload: true, queue })
  show(true)
  await wait(0)
  expect(main.queue).toHaveBeenCalledTimes(1)
  expect(seen.at(-1)).toEqual(queue)
  show(false)
  main.queue.mockClear()
  await wait(3000)
  expect(main.queue).toHaveBeenCalledTimes(3)
  main.queue.mockResolvedValue({ autoDownload: true, queue: { ...queue, phase: 'finished' } })
  await wait(1000)
  main.queue.mockClear()
  await wait(60_000)
  expect(main.queue).not.toHaveBeenCalled()
})
