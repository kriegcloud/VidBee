import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'
import { fanoutDownloadDeeplink } from '../src/main/lib/DesktopDeepLinkFanout.ts'

test('fanoutDownloadDeeplink sends before publish', () => {
  const trace = []
  const data = { url: 'https://example.test/v', type: 'single' }
  fanoutDownloadDeeplink(
    (payload) => trace.push(['send', payload.url]),
    (payload) => trace.push(['publish', payload.url]),
    data
  )
  assert.deepEqual(trace, [
    ['send', 'https://example.test/v'],
    ['publish', 'https://example.test/v']
  ])
})

test('flush fan-out keeps per-row send then publish', () => {
  const trace = []
  for (const data of [
    { url: 'https://a.test', type: 'single' },
    { url: 'https://b.test', type: 'playlist' }
  ]) {
    fanoutDownloadDeeplink(
      (payload) => trace.push(`send:${payload.url}`),
      (payload) => trace.push(`publish:${payload.url}`),
      data
    )
  }
  assert.deepEqual(trace, [
    'send:https://a.test',
    'publish:https://a.test',
    'send:https://b.test',
    'publish:https://b.test'
  ])
})
