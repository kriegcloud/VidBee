import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { assert, it } from '@effect/vitest'
import {
  downloadFailureReport,
  failureSnapshot,
  groupedFailureReport,
  groupFailures,
  snapshotFromRead,
  stableSource
} from '@vidbee/ui/lib/feedback-diagnostics'
import { liveLibrary, liveMiddleware } from './live.mjs'

const clip = join(import.meta.dirname, 'clips', 'sample-0.webm')
const item = {
  id: 'item',
  title: 'Test clip',
  filePath: clip,
  type: 'video',
  status: 'completed',
  downloadedAt: 123,
  url: 'https://example.invalid/clip?private=1',
  ytDlpCommand: 'private',
  cookieSources: ['private']
}

it('projects only library media and preserves the same item across history and party reads', async () => {
  const library = liveLibrary('http://ui.localhost', async (name, args) => {
    if (name === 'list_download_history') {
      assert.deepEqual(args, { offset: 100, limit: 100 })
      return { items: [item, { ...item, filePath: '/x/document.html' }], nextOffset: null }
    }
    assert.equal(name, 'list_party_library')
    assert.deepEqual(args, { partyId: 'a', search: 'bird' })
    return { rows: [{ path: clip }] }
  })
  const { items } = await library.read('history', { offset: 100 })
  assert.notInclude(JSON.stringify(items), 'private')
  assert.notInclude(JSON.stringify(items), clip)
  assert.notProperty(items[1], 'filePath')
  const page = await library.read('Parties.Library', { partyId: 'a', search: 'bird' })
  assert.equal(page.rows[0].path, items[0].filePath)
  assert.match(items[0].filePath, /^http:\/\/ui\.localhost\/__vidbeep_live\/[\da-f-]+\.webm$/)
})

it('reads the party folder summary without issuing media URLs for directories', async () => {
  const folders = { partyId: 'a', general: '/downloads', directory: '/downloads/a', accounts: [] }
  const library = liveLibrary('http://ui.localhost', async (name, args) => {
    assert.equal(name, 'get_party_folders')
    assert.deepEqual(args, { partyId: 'a' })
    return folders
  })
  assert.deepEqual(await library.read('Parties.Folders', { partyId: 'a' }), folders)
  assert.equal(library.paths.size, 0)
})

it('rejects writes and unrelated origins before calling Desktop and serves only issued media', async () => {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const calls = []
    server.on(
      'request',
      liveMiddleware(origin, async (name) => {
        calls.push(name)
        return { items: [item], nextOffset: null }
      })
    )
    const headers = {
      'Sec-Fetch-Site': 'same-origin',
      Origin: origin,
      'Content-Type': 'application/json'
    }
    const post = (tag, source = origin) =>
      fetch(`${origin}/__vidbeep_live/read`, {
        method: 'POST',
        headers: { ...headers, Origin: source },
        body: JSON.stringify({ tag, args: { offset: 0 } })
      })
    for (const tag of [
      'Parties.Create',
      'Parties.SetFolder',
      'set_party_folder',
      'Parties.Refresh',
      'save_edited_image_copy',
      'Files.SaveImageCopy',
      'constructor'
    ]) {
      assert.equal((await post(tag)).status, 403)
    }
    assert.equal((await post('history', 'http://other.invalid')).status, 403)
    assert.isEmpty(calls)
    const result = await post('history')
    assert.equal(result.headers.get('cache-control'), 'no-store')
    const { items } = await result.json()
    assert.deepEqual(calls, ['list_download_history'])
    const url = items[0].filePath
    assert.equal((await fetch(`${origin}/__vidbeep_live/unknown.png`, { headers })).status, 404)
    const media = await fetch(url, { headers: { ...headers, Range: 'bytes=0-3' } })
    assert.equal(media.status, 206)
    assert.equal(Buffer.from(await media.arrayBuffer()).toString('hex'), '1a45dfa3')
    assert.equal((await fetch(url, { headers: { ...headers, Range: 'bytes=9-1' } })).status, 416)
  } finally {
    server.close()
  }
})

it('projects only read-only queue, feed and activity fields and ignores arbitrary arguments', async () => {
  const calls = []
  const privateRow = {
    ...item,
    sourceUrl: item.url,
    feedUrl: item.url,
    downloadDirectory: '/private'
  }
  const library = liveLibrary('http://ui.localhost', async (name, args) => {
    calls.push(name)
    assert.notProperty(args, 'command')
    if (name === 'get_desktop_events') {
      return { next: 'a', events: [{ change: { kind: 'taskChanged', title: 'private' } }] }
    }
    return { items: [privateRow], subscriptions: [privateRow], nextOffset: null }
  })
  for (const tag of [
    'active',
    'subscriptions',
    'entries',
    'changes',
    'conversations',
    'transcripts'
  ]) {
    const result = await library.read(tag, { offset: 0, command: 'remove' })
    assert.notInclude(JSON.stringify(result), 'private')
    assert.notInclude(JSON.stringify(result), clip)
  }
  assert.deepEqual(calls, [
    'list_active_downloads',
    'list_subscriptions',
    'list_subscription_items',
    'get_desktop_events',
    'list_agent_threads',
    'list_transcripts'
  ])
})

it('retains a browser failure without disclosing private links, commands or credentials', async () => {
  const message = 'page.goto: Target page, context or browser has been closed'
  const library = liveLibrary('http://ui.localhost', async () => ({
    items: [
      {
        ...item,
        status: 'error',
        taskKind: 'social-media',
        attempt: 3,
        errorCategory: 'auth-required',
        error: `${message}\nhttps://example.invalid/private\nCookie: private`
      }
    ],
    nextOffset: null
  }))
  const { items } = await library.read('history', { offset: 0 })
  assert.notInclude(JSON.stringify(items), 'private')
  const report = downloadFailureReport(items[0], '')
  assert.include(report, message)
  assert.include(report, 'stage: browser navigation')
  assert.include(report, 'attempt: 3')
  assert.include(report, 'category: auth-required')
  assert.include(report, 'taskId: item')
  assert.include(report, 'kind: social-media')
  assert.include(report, 'site: example.invalid')
  assert.include(report, 'No downloader output recorded')
})

it('removes local paths on mounted drives and temporary files from shared diagnostics', () => {
  const snapshot = failureSnapshot(
    { ...item, status: 'error', error: 'open "/run/media/user/private drive/clip.mp4"' },
    [
      'target=/tmp/private.jpg',
      'file:///mnt/private.mp4',
      'D:\\Videos\\private file.mp4',
      '\\\\server\\share\\private.mp4',
      'last line'
    ].join('\n'),
    'available'
  )
  assert.notInclude(JSON.stringify(snapshot), 'private')
  assert.notInclude(groupedFailureReport([snapshot]), 'private')
  assert.include(snapshot.report, 'last line')
})

it('keeps the redacted tail of long logs and the task classification', () => {
  const report = downloadFailureReport(
    { ...item, status: 'error', errorCategory: 'auth-required', attempt: 3 },
    `${'x'.repeat(9000)}\nAuthorization: private\nlast line`
  )
  assert.include(report, 'category: auth-required')
  assert.include(report, 'attempt: 3')
  assert.include(report, 'last line')
  assert.notInclude(report, 'private')
  assert.isBelow(report.length, 8500)
})

it('groups matching browser failures, preserves distinct causes and excludes completed items', () => {
  const error = 'page.goto: Target page, context or browser has been closed'
  const rows = [
    {
      ...item,
      status: 'error',
      error,
      id: 'onlyfans_creator.name_123_abc',
      errorCategory: 'auth-required'
    },
    { ...item, status: 'error', error, id: 'second' },
    { ...item, status: 'error', error: 'page.goto: Timeout 45000ms exceeded', id: 'third' },
    item
  ]
  assert.deepEqual(
    groupFailures(rows).map((group) => group.length),
    [2, 1]
  )
  const snapshots = rows
    .slice(0, 3)
    .map((row) => failureSnapshot(row, 'Authorization: private', 'available'))
  const report = groupedFailureReport(snapshots)
  assert.include(report, 'Groups: 2')
  assert.include(report, 'browser-closed (2)')
  assert.include(report, 'navigation-timeout (1)')
  assert.notInclude(report, 'private')
  assert.equal(snapshots[0].data.details.mediaId, '123')
  assert.equal(snapshots[0].data.details.category, 'auth-required')
  assert.equal(snapshots[0].data.details.detectedFailure, 'browser-closed')
})

it('offers stable item pages only and never copies signed transfer links', () => {
  assert.equal(stableSource('https://onlyfans.com/123/creator'), 'https://onlyfans.com/123/creator')
  for (const value of [
    'https://onlyfans.com',
    'https://example.test/post?Signature=private',
    'https://a:b@example.test/post',
    'https://cdn.example.test/clip.mp4',
    'file:///private'
  ]) {
    assert.isUndefined(stableSource(value))
  }
})

it('rejects stale details and keeps the timeline when the handoff is capped', () => {
  const row = { ...item, status: 'error', attempt: 2, error: 'second failure' }
  const stale = snapshotFromRead(
    row,
    { failed: false, item: { attempt: 1, error: 'first failure', ytDlpLog: 'old output' } },
    false
  )
  assert.equal(stale.data.logState, 'read-failed')
  assert.include(stale.report, 'second failure')
  assert.notInclude(stale.report, 'first failure')
  assert.notInclude(stale.report, 'old output')
  const log = `[capture] stage=navigate\n${'x'.repeat(8500)}\nCookie: private`
  const current = snapshotFromRead(
    row,
    { failed: false, item: { attempt: 2, ytDlpLog: log } },
    false
  )
  assert.isTrue(current.data.truncated)
  assert.lengthOf(current.data.output, 8000)
  assert.include(current.report, 'stage=navigate')
  assert.isAbove(current.fullOutput.length, 8500)
  assert.notInclude(JSON.stringify(current), 'private')
})

it('prefers typed capture evidence to the old queue category and exposes mapping identifiers', () => {
  const log = [
    '[capture] op=mapping t=1 media=42 post=51 saved=available',
    '[capture] op=result code=media-not-mapped category=not-found retryable=false'
  ].join('\n')
  const snapshot = failureSnapshot(
    { ...item, status: 'error', errorCategory: 'not-found' },
    log,
    'available'
  )
  assert.equal(snapshot.data.details.postId, '51')
  assert.equal(snapshot.data.details.mediaId, '42')
  assert.equal(snapshot.data.details.detectedFailure, 'media-not-mapped')
  assert.include(groupedFailureReport([snapshot]), 'media-not-mapped (1)')
})
