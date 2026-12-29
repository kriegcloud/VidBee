import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { assert, it } from '@effect/vitest'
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
