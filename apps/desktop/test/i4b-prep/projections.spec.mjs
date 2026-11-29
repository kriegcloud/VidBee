// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { it } from '@effect/vitest'
import { createStore } from 'jotai'
import { vi } from 'vitest'
import { connection, deferred } from './fixtures.mjs'
import { bindProjections } from './projections-binding.mjs'

const shell = vi.hoisted(() => {
  const shell = { request: vi.fn(), t: vi.fn() }
  window.electron = {
    ipcRenderer: {
      invoke: (channel, url) => {
        if (channel !== 'download.getVideoInfoWithCommand') {
          throw new Error(channel)
        }
        return shell.request(url)
      }
    }
  }
  return shell
})

vi.mock('i18next', () => ({ default: { t: shell.t } }))

const observe = (store, video) => [
  store.get(video.currentVideoInfoAtom),
  store.get(video.currentVideoInfoSourceUrlAtom),
  store.get(video.videoInfoLoadingAtom),
  store.get(video.videoInfoErrorAtom),
  store.get(video.videoInfoCommandAtom)
]

it('projects only current video identity, source and command and invalidates clear', async () => {
  const { sides } = bindProjections(shell.request, shell.t)
  const info = {
    title: 'Clip',
    formats: [{ format_id: '18', vcodec: 'h264', extra: { n: Number.NaN, weak: undefined } }]
  }
  const trace = []
  for (const { video } of sides) {
    const store = createStore()
    const before = deferred()
    const after = deferred()
    shell.request
      .mockImplementationOnce(() => before.promise)
      .mockImplementationOnce(() => after.promise)
    const older = store.set(video.fetchVideoInfoAtom, 'https://example.test/old')
    const newer = store.set(video.fetchVideoInfoAtom, 'https://example.test/new')
    assert.deepEqual(observe(store, video), [null, null, true, null, null])
    after.resolve({ info, ytDlpCommand: 'yt-dlp new' })
    await newer
    assert.equal(store.get(video.currentVideoInfoAtom), info)
    trace.push(observe(store, video))
    before.resolve({ info: { ...info, title: 'Stale' }, ytDlpCommand: 'yt-dlp stale' })
    await older
    assert.deepEqual(observe(store, video), [
      info,
      'https://example.test/new',
      false,
      null,
      'yt-dlp new'
    ])
    const held = deferred()
    shell.request.mockReturnValueOnce(held.promise)
    const pending = store.set(video.fetchVideoInfoAtom, 'https://example.test/clear')
    store.set(video.clearVideoInfoAtom)
    held.reject(new Error('stale failure'))
    await pending
    assert.deepEqual(observe(store, video), [null, null, false, null, null])

    const cleared = deferred()
    shell.request.mockReturnValueOnce(cleared.promise)
    const clearedRequest = store.set(video.fetchVideoInfoAtom, 'https://example.test/cleared')
    store.set(video.clearVideoInfoAtom)
    cleared.resolve({ info, ytDlpCommand: 'yt-dlp cleared' })
    await clearedRequest
    assert.deepEqual(observe(store, video), [null, null, false, null, null])
  }
  assert.deepEqual(trace[0], trace[1])
})

it('leaves a newer request loading without reading a superseded reply', async () => {
  const { sides } = bindProjections(shell.request, shell.t)
  for (const { video } of sides) {
    const store = createStore()
    const olderReply = deferred()
    const newerReply = deferred()
    const fields = []
    shell.t.mockClear()
    shell.request
      .mockClear()
      .mockReturnValueOnce(olderReply.promise)
      .mockReturnValueOnce(newerReply.promise)

    const older = store.set(video.fetchVideoInfoAtom, 'https://example.test/old')
    const newer = store.set(video.fetchVideoInfoAtom, 'https://example.test/current')
    assert.deepEqual(shell.request.mock.calls, [
      ['https://example.test/old'],
      ['https://example.test/current']
    ])
    olderReply.resolve({
      get ytDlpCommand() {
        fields.push('command')
        return 'yt-dlp old'
      },
      get info() {
        fields.push('info')
        return null
      },
      get error() {
        fields.push('error')
        return ''
      }
    })
    await older
    assert.deepEqual(fields, [], 'superseded reply fields must remain unread')
    assert.deepEqual(shell.t.mock.calls, [])
    assert.deepEqual(observe(store, video), [null, null, true, null, null])

    const info = { formats: [{ format_id: '18', vcodec: 'h264' }] }
    newerReply.resolve({ info, ytDlpCommand: 'yt-dlp current' })
    await newer
    assert.deepEqual(observe(store, video), [
      info,
      'https://example.test/current',
      false,
      null,
      'yt-dlp current'
    ])
  }
})

it('retains an absent command and resolves the localized fallback only on demand', async () => {
  const { sides } = bindProjections(shell.request, shell.t)
  for (const { video } of sides) {
    const store = createStore()
    shell.t.mockClear().mockImplementation((key) => `translated:${key}`)
    shell.request.mockResolvedValueOnce({ info: false, error: 'reported' })
    await store.set(video.fetchVideoInfoAtom, 'https://example.test/reported')
    assert.deepEqual(observe(store, video), [null, null, false, 'reported', undefined])
    assert.deepEqual(shell.t.mock.calls, [])
    shell.request.mockResolvedValueOnce({ info: { formats: [] }, error: '' })
    await store.set(video.fetchVideoInfoAtom, 'https://example.test/empty')
    assert.deepEqual(observe(store, video), [
      null,
      null,
      false,
      'translated:errors.fetchInfoFailed',
      undefined
    ])
    assert.deepEqual(shell.t.mock.calls, [['errors.fetchInfoFailed']])
    shell.request.mockResolvedValueOnce({
      ytDlpCommand: 'yt-dlp failed',
      get info() {
        throw new Error('metadata read failed')
      }
    })
    await store.set(video.fetchVideoInfoAtom, 'https://example.test/metadata-error')
    assert.deepEqual(observe(store, video), [
      null,
      null,
      false,
      'metadata read failed',
      'yt-dlp failed'
    ])
    assert.deepEqual(shell.t.mock.calls, [['errors.fetchInfoFailed']])
    shell.request.mockRejectedValueOnce('raw rejection')
    await store.set(video.fetchVideoInfoAtom, 'https://example.test/rejected')
    assert.deepEqual(observe(store, video), [null, null, false, 'Failed to fetch video info', null])
  }
})

it('projects cookie request, one-shot guard and connection without dropping fields', () => {
  const { sides, cookies } = bindProjections(shell.request, shell.t)
  const status = connection('chrome', { activeSourceId: 'primary', lastSeenAt: 42 })
  const request = { downloadId: 'x', failureKind: 'needed' }
  for (const { prompt } of sides) {
    const store = createStore()
    const snapshot = () => {
      const request = store.get(prompt.cookieSetupRequestAtom)
      return [
        request === null ? null : { ...request },
        store.get(prompt.cookieSetupAutoPromptedAtom)
      ]
    }
    assert.deepEqual(snapshot(), [null, false])
    store.set(prompt.cookieSetupAutoPromptedAtom, true)
    store.set(prompt.cookieSetupRequestAtom, request)
    assert.deepEqual(snapshot(), [request, true])
    store.set(prompt.cookieSetupRequestAtom, null)
    assert.deepEqual(snapshot(), [null, true])
  }
  const [, { prompt }] = sides
  assert.ok(prompt.extensionConnectionAtom, 'selected cookie connection atom is required')
  const store = createStore()
  assert.deepEqual(store.get(prompt.extensionConnectionAtom), {
    connected: false,
    sites: [],
    sources: []
  })
  store.set(prompt.extensionConnectionAtom, status)
  assert.equal(store.get(prompt.extensionConnectionAtom), status)
  assert.equal(cookies.readConnection(), status)
  cookies.registry.dispose()
})
